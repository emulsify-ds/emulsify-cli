import { lstat, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import CliError from '../lib/CliError.js';
import log from '../lib/log.js';
import { runInstallTransaction } from '../util/project/installTransaction.js';
import { skinModuleOwnerPrefix } from '../util/project/planCachedInstall.js';
import { getSkinAssets, getSkinChain } from '../util/system/variantDesign.js';
import {
  guardDesignConfig,
  installDesignAssets,
  loadDesignContext,
  readDesignDirectory,
  removeDesignAssets,
  type DesignInstallOptions,
} from './designInstall.js';

async function loadSkinContext(action: string) {
  const context = await loadDesignContext(action);
  const { skins } = context.variantConf;
  if (!skins) throw new CliError('This system variant does not declare skins.');
  return { ...context, skins };
}

async function findLocalSkins({
  transaction: { projectRoot },
  skins,
}: Awaited<ReturnType<typeof loadSkinContext>>) {
  const folders = new Map<string, Set<string>>();
  for (const { destinationPath } of skins.items) {
    const folder = dirname(destinationPath);
    if (!folders.has(folder)) {
      const entries = await readDesignDirectory(projectRoot, folder);
      folders.set(
        folder,
        new Set(
          entries
            .filter(
              (entry) => entry.isDirectory() && !entry.name.startsWith('.'),
            )
            .map(({ name }) => name),
        ),
      );
    }
  }

  const present = new Set<string>();
  const names = new Set(skins.items.map(({ name }) => name));
  for (const { name, destinationPath } of skins.items) {
    const entries = folders.get(dirname(destinationPath))!;
    if (entries.delete(basename(destinationPath))) present.add(name);
  }
  const local = [...folders].flatMap(([folder, entries]) =>
    [...entries]
      .filter(
        (name) =>
          name !== 'none' && !names.has(name) && /^[^\s,]+$/u.test(name),
      )
      .map((name) => ({ name, folder })),
  );
  return { present, local };
}

export async function skinList(): Promise<void> {
  const context = await loadSkinContext('list skins');
  const { present, local } = await findLocalSkins(context);
  const active = context.emulsifyConfig.system.skin ?? context.skins.default;
  log('info', `Active skin: ${active}`);
  for (const { name, label, description } of context.skins.items) {
    const installed = context.installedOwners.has(`skin:${name}`);
    let status = 'available';
    if (present.has(name)) status = installed ? 'installed' : 'project-managed';
    else if (installed) status = 'missing';
    log(
      'info',
      `${name} (${status}${name === active ? ', active' : ''}) · ${label} — ${description}`,
    );
  }
  for (const name of [...new Set(local.map(({ name }) => name))].sort()) {
    log(
      'info',
      `${name} (project-managed${name === active ? ', active' : ''})`,
    );
  }
}

export async function skinUse(name: string): Promise<string> {
  const context = await loadSkinContext('choose a skin');
  const { present, local } = await findLocalSkins(context);
  if (
    name !== 'none' &&
    !present.has(name) &&
    !local.some((skin) => skin.name === name)
  ) {
    throw new CliError(
      `Skin "${name}" is not installed. Run "emulsify skin list" to see the available skins.`,
    );
  }

  const { emulsifyConfig } = context;
  if (emulsifyConfig.system.skin !== name) {
    const contents =
      JSON.stringify(
        {
          ...emulsifyConfig,
          system: { ...emulsifyConfig.system, skin: name },
        },
        null,
        2,
      ) + '\n';
    await runInstallTransaction({
      ...context.transaction,
      items: [],
      projectWrites: guardDesignConfig(context, contents),
    });
  }
  log(
    'info',
    'Restart your development build and Storybook to use this setting.',
  );
  return `Active skin: ${name}`;
}

export async function skinAdd(
  name: string,
  options: DesignInstallOptions = {},
): Promise<string> {
  const context = await loadSkinContext('add a skin');
  if (name === 'none')
    throw new CliError(
      'Pass a skin name to install. Run "emulsify skin use none" to turn off skins.',
    );
  const chain = getSkinChain(context.skins, name);
  const applied = await installDesignAssets(
    context,
    chain.flatMap(getSkinAssets),
    chain.map(({ name }) => `skin:${name}`),
    options,
    chain,
  );
  if (!applied) return 'Skin install cancelled. No project files were changed.';
  return `Installed skins: ${chain.map(({ name }) => name).join(', ')}.`;
}

export async function skinRemove(name: string): Promise<string> {
  const context = await loadSkinContext('remove a skin');
  const item = context.skins.items.find((skin) => skin.name === name);
  const owner = `skin:${name}`;
  const active = context.emulsifyConfig.system.skin ?? context.skins.default;
  if (!item || !context.installedOwners.has(owner)) {
    throw new CliError(
      `Skin "${name}" is not installed by this system. Project-managed skins are kept.`,
    );
  }
  if (name === active) {
    throw new CliError(
      `Cannot remove active skin "${name}". Select another skin with "emulsify skin use" first.`,
    );
  }
  const { present, local } = await findLocalSkins(context);
  const dependents = context.skins.items.filter(
    (skin) =>
      skin.name !== name &&
      (context.installedOwners.has(`skin:${skin.name}`) ||
        present.has(skin.name)) &&
      getSkinChain(context.skins, skin.name).some(
        (parent) => parent.name === name,
      ),
  );

  const dependentNames = new Set(dependents.map((skin) => skin.name));
  const localAssets: string[] = [];
  for (const skin of local) {
    const metadata = await readLocalSkinMetadata(
      join(context.transaction.projectRoot, skin.folder, skin.name),
    );
    const parent = metadata?.extends;
    if (parent === name || (parent && dependentNames.has(parent))) {
      dependentNames.add(skin.name);
    }
    if (metadata) localAssets.push(...metadata.assets);
  }
  if (dependentNames.size > 0) {
    throw new CliError(
      `Cannot remove skin "${name}". Installed skins extend it: ${[...dependentNames].join(', ')}.`,
    );
  }

  const otherSkinPaths = context.skins.items
    .filter(
      (skin) =>
        skin.name !== name &&
        (context.installedOwners.has(`skin:${skin.name}`) ||
          present.has(skin.name)),
    )
    .flatMap(getSkinAssets)
    .map(({ destinationPath }) => destinationPath);
  const ownedPaths = getSkinAssets(item).map(
    ({ destinationPath }) => destinationPath,
  );
  const moduleOwnerPrefix = skinModuleOwnerPrefix(name);
  const lockFiles = context.transaction.expectedLock?.files ?? {};
  const moduleOwners = new Set(
    [
      ...context.installedOwners,
      ...Object.values(lockFiles).flatMap(({ owners }) => owners),
    ].filter((owner) => owner.startsWith(moduleOwnerPrefix)),
  );
  await removeDesignAssets(context, [owner, ...moduleOwners], ownedPaths, [
    ...otherSkinPaths,
    ...localAssets,
  ]);
  return `Removed skin "${name}".`;
}

async function readLocalSkinMetadata(skinDirectory: string) {
  // Core's skin packages can declare a parent and assets without a system entry.
  const metadata = join(skinDirectory, 'skin.json');
  try {
    if (!(await lstat(metadata)).isFile()) return;
    const skin: unknown = JSON.parse(await readFile(metadata, 'utf8'));
    if (!skin || typeof skin !== 'object') return;
    return {
      extends:
        'extends' in skin && typeof skin.extends === 'string'
          ? skin.extends
          : undefined,
      assets:
        'assets' in skin && Array.isArray(skin.assets)
          ? skin.assets.filter(
              (asset: unknown): asset is string =>
                typeof asset === 'string' && asset.trim().length > 0,
            )
          : [],
    };
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    )
      return;
    throw error;
  }
}
