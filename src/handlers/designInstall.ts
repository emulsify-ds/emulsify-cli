import { readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../lib/constants.js';
import normalizeRepositoryUrl from '../util/cache/normalizeRepositoryUrl.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import safeResolveWithin from '../util/fs/safeResolveWithin.js';
import {
  readInstallLock,
  runInstallTransaction,
} from '../util/project/installTransaction.js';
import {
  getInstallRepositoryRoot,
  planCachedInstall,
} from '../util/project/planCachedInstall.js';
import { logComponentIdRewrites } from '../util/project/rewriteComponentIds.js';
import {
  getColorwayAssets,
  getVariantColorways,
  type DesignAsset,
  type SkinItem,
} from '../util/system/variantDesign.js';
import { withEmulsifySystem } from './hofs/withEmulsifySystem.js';
import { confirmDiscardFiles, logInstallReport } from './installReport.js';

export type DesignInstallOptions = {
  discardChanges?: boolean;
  yes?: boolean;
};

export async function loadDesignContext(action: string) {
  const configPath = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  const configContents = configPath ? await readFile(configPath, 'utf8') : '';
  const context = await withEmulsifySystem(action);
  const { repository, checkout } = context.emulsifyConfig.system;
  const projectRoot = dirname(configPath!);
  const repositoryRoot = getInstallRepositoryRoot(
    context.systemName,
    repository,
    checkout,
  );
  const lock = await readInstallLock(projectRoot);
  const installedOwners = new Set(
    lock &&
      normalizeRepositoryUrl(lock.repository) ===
        normalizeRepositoryUrl(repository)
      ? lock.installedOwners
      : [],
  );
  return {
    ...context,
    configPath: configPath!,
    configContents,
    installedOwners,
    transaction: {
      projectRoot,
      repositoryRoot,
      repository,
      checkout,
      machineName: context.emulsifyConfig.project.machineName,
      systemName: context.systemConf.name,
      expectedLock: lock ?? null,
    },
  };
}

export type DesignContext = Awaited<ReturnType<typeof loadDesignContext>>;

export async function readDesignDirectory(projectRoot: string, folder: string) {
  const directory = safeResolveWithin(projectRoot, folder, 'Design directory', {
    allowRoot: true,
  });
  try {
    const realDirectory = await realpath(directory);
    safeResolveWithin(
      await realpath(projectRoot),
      realDirectory,
      'Design directory',
      { allowRoot: true },
    );
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function guardDesignConfig(
  context: DesignContext,
  contents = context.configContents,
) {
  return [
    {
      path: context.configPath,
      contents,
      expectedContents: context.configContents,
    },
  ];
}

export async function installDesignAssets(
  context: DesignContext,
  assets: DesignAsset[],
  installOwners: string[],
  { discardChanges, yes }: DesignInstallOptions,
  skins?: SkinItem[],
): Promise<boolean> {
  const { repositoryRoot } = context.transaction;
  const colorways = getVariantColorways(context.variantConf);
  const report = await runInstallTransaction({
    ...context.transaction,
    items: planCachedInstall(
      repositoryRoot,
      context.configPath,
      context.variantConf,
      [],
      assets,
      skins && { skins, moduleOwners: [...context.installedOwners] },
    ),
    installOwners,
    ...(installOwners.includes('colorway-shared') && colorways
      ? { colorwayMigration: getColorwayAssets(colorways, colorways.items) }
      : {}),
    discardChanges,
    confirmDiscard: (files) => confirmDiscardFiles(files, yes),
    projectWrites: guardDesignConfig(context),
  });
  if (report.cancelled) return false;

  logComponentIdRewrites(report.rewritten);
  logInstallReport(report.files);
  return true;
}

export async function removeDesignAssets(
  context: DesignContext,
  uninstallOwners: string[],
  destinations: string[],
  retainedDestinations: string[] = [],
) {
  const { projectRoot } = context.transaction;
  const preservePaths = retainedDestinations.flatMap((path) => {
    if (isAbsolute(path)) return [];
    try {
      return [safeResolveWithin(projectRoot, path, 'Shared skin asset')];
    } catch {
      // A local package may refer to a path the CLI does not manage.
      return [];
    }
  });
  const report = await runInstallTransaction({
    ...context.transaction,
    items: [],
    uninstallOwners,
    refuseChanged: true,
    preservePaths,
    protectUntrackedAt: destinations.map((path) =>
      safeResolveWithin(projectRoot, path, 'Design destination'),
    ),
    projectWrites: guardDesignConfig(context),
  });
  logInstallReport(report.files);
}
