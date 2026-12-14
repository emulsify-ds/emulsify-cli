import { basename, dirname, normalize } from 'node:path';
import CliError from '../lib/CliError.js';
import log from '../lib/log.js';
import {
  getColorwayAssets,
  getVariantColorways,
  selectColorways,
  type ColorwayItem,
} from '../util/system/variantDesign.js';
import {
  installDesignAssets,
  loadDesignContext,
  readDesignDirectory,
  removeDesignAssets,
  type DesignInstallOptions,
} from './designInstall.js';

const sharedOwner = 'colorway-shared';

function colorwayDestinations(files: ColorwayItem['files']): string[] {
  return files.flatMap(({ destinationPath, legacyDestinationPath }) =>
    legacyDestinationPath
      ? [destinationPath, legacyDestinationPath]
      : [destinationPath],
  );
}

async function loadColorwayContext(action: string) {
  const context = await loadDesignContext(action);
  const colorways = getVariantColorways(context.variantConf);
  if (!colorways)
    throw new CliError('This system variant does not declare colorways.');
  return { ...context, colorways };
}

async function findLocalColorways({
  transaction: { projectRoot },
  colorways,
}: Awaited<ReturnType<typeof loadColorwayContext>>) {
  const names = new Set(colorways.items.map(({ name }) => name));
  const knownPaths = new Set(
    colorwayDestinations([
      ...colorways.files,
      ...colorways.items.flatMap(({ files }) => files),
    ]).map((path) => normalize(path)),
  );
  const layouts = new Map<string, Set<string>>();
  for (const { name, files } of colorways.items) {
    for (const destinationPath of colorwayDestinations(files)) {
      const filename = basename(destinationPath);
      let folder = dirname(destinationPath);
      let suffix: string;
      if (filename.startsWith(`${name}.`)) {
        suffix = filename.slice(name.length);
      } else if (basename(folder) === name) {
        folder = dirname(folder);
        suffix = '';
      } else {
        continue;
      }
      folder = normalize(folder);
      if (!layouts.has(folder)) layouts.set(folder, new Set());
      layouts.get(folder)!.add(suffix);
    }
  }

  const local = new Set<string>();
  for (const [folder, suffixes] of layouts) {
    for (const entry of await readDesignDirectory(projectRoot, folder)) {
      if (entry.name.startsWith('.')) continue;
      for (const suffix of suffixes) {
        const name =
          suffix === ''
            ? entry.isDirectory() && entry.name
            : entry.isFile() &&
              entry.name.endsWith(suffix) &&
              !knownPaths.has(normalize(`${folder}/${entry.name}`)) &&
              entry.name.slice(0, -suffix.length);
        if (name && !names.has(name)) local.add(name);
      }
    }
  }
  return [...local].sort();
}

export async function colorwayList(): Promise<void> {
  const context = await loadColorwayContext('list colorways');
  for (const { name, label, description } of context.colorways.items) {
    const status = context.installedOwners.has(`colorway:${name}`)
      ? 'installed'
      : 'available';
    log('info', `${name} (${status}) · ${label} — ${description}`);
  }
  for (const name of await findLocalColorways(context))
    log('info', `${name} (project-managed)`);
}

export async function colorwayAdd(
  names: string[],
  options: DesignInstallOptions = {},
): Promise<string> {
  if (names.length === 0)
    throw new CliError('Pass the names of the colorways to install.');
  const context = await loadColorwayContext('add colorways');
  const selected = selectColorways(context.colorways, names);
  const applied = await installDesignAssets(
    context,
    getColorwayAssets(context.colorways, selected),
    [sharedOwner, ...selected.map(({ name }) => `colorway:${name}`)],
    options,
  );
  if (!applied)
    return 'Colorway install cancelled. No project files were changed.';
  log('info', context.colorways.rebuild);
  return `Installed colorways: ${selected.map(({ name }) => name).join(', ')}.`;
}

export async function colorwayRemove(
  names: string[],
  { all = false }: { all?: boolean } = {},
): Promise<string> {
  if (all && names.length)
    throw new CliError('Pass colorway names or --all, not both.');
  if (!all && names.length === 0)
    throw new CliError(
      'Pass the names of the colorways to remove or use --all.',
    );

  const context = await loadColorwayContext('remove colorways');
  const selected = all
    ? context.colorways.items.filter(({ name }) =>
        context.installedOwners.has(`colorway:${name}`),
      )
    : selectColorways(context.colorways, names);
  if (selected.length === 0) return 'No system colorways are installed.';
  const uninstallOwners = selected.map(({ name }) => `colorway:${name}`);
  for (const { name } of selected) {
    if (!context.installedOwners.has(`colorway:${name}`)) {
      throw new CliError(
        `Colorway "${name}" is not installed by this system. Project-managed colorways are kept.`,
      );
    }
  }

  const destinations = selected.flatMap(({ files }) =>
    colorwayDestinations(files),
  );
  const colorwaysRemain = [...context.installedOwners].some(
    (owner) =>
      owner.startsWith('colorway:') && !uninstallOwners.includes(owner),
  );
  if (!colorwaysRemain) {
    uninstallOwners.push(sharedOwner);
    destinations.push(...colorwayDestinations(context.colorways.files));
  }
  await removeDesignAssets(context, uninstallOwners, destinations);
  log('info', context.colorways.rebuild);
  return `Removed colorways: ${selected.map(({ name }) => name).join(', ')}.`;
}
