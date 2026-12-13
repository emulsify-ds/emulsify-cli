import { basename, dirname, normalize } from 'node:path';
import CliError from '../lib/CliError.js';
import log from '../lib/log.js';
import {
  getThemeAssets,
  selectThemeItems,
} from '../util/system/variantDesign.js';
import {
  installDesignAssets,
  loadDesignContext,
  readDesignDirectory,
  removeDesignAssets,
  type DesignInstallOptions,
} from './designInstall.js';

const sharedOwner = 'theme-shared';

async function loadThemeContext(action: string) {
  const context = await loadDesignContext(action);
  const { themes } = context.variantConf;
  if (!themes)
    throw new CliError('This system variant does not declare themes.');
  return { ...context, themes };
}

async function findLocalThemes({
  transaction: { projectRoot },
  themes,
}: Awaited<ReturnType<typeof loadThemeContext>>) {
  const names = new Set(themes.items.map(({ name }) => name));
  const knownPaths = new Set(
    [...themes.files, ...themes.items.flatMap(({ files }) => files)].map(
      ({ destinationPath }) => normalize(destinationPath),
    ),
  );
  const layouts = new Map<string, Set<string>>();
  for (const { name, files } of themes.items) {
    for (const { destinationPath } of files) {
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

export async function themeList(): Promise<void> {
  const context = await loadThemeContext('list themes');
  for (const { name, label, description } of context.themes.items) {
    const status = context.installedOwners.has(`theme:${name}`)
      ? 'installed'
      : 'available';
    log('info', `${name} (${status}) · ${label} — ${description}`);
  }
  for (const name of await findLocalThemes(context))
    log('info', `${name} (project-managed)`);
}

export async function themeAdd(
  names: string[],
  options: DesignInstallOptions = {},
): Promise<string> {
  if (names.length === 0)
    throw new CliError('Pass the names of the themes to install.');
  const context = await loadThemeContext('add themes');
  const selected = selectThemeItems(context.themes, names);
  const applied = await installDesignAssets(
    context,
    getThemeAssets(context.themes, selected),
    [sharedOwner, ...selected.map(({ name }) => `theme:${name}`)],
    options,
  );
  if (!applied)
    return 'Theme install cancelled. No project files were changed.';
  log('info', context.themes.rebuild);
  return `Installed themes: ${selected.map(({ name }) => name).join(', ')}.`;
}

export async function themeRemove(
  names: string[],
  { all = false }: { all?: boolean } = {},
): Promise<string> {
  if (all && names.length)
    throw new CliError('Pass theme names or --all, not both.');
  if (!all && names.length === 0)
    throw new CliError('Pass the names of the themes to remove or use --all.');

  const context = await loadThemeContext('remove themes');
  const selected = all
    ? context.themes.items.filter(({ name }) =>
        context.installedOwners.has(`theme:${name}`),
      )
    : selectThemeItems(context.themes, names);
  if (selected.length === 0) return 'No system themes are installed.';
  const uninstallOwners = selected.map(({ name }) => `theme:${name}`);
  for (const { name } of selected) {
    if (!context.installedOwners.has(`theme:${name}`)) {
      throw new CliError(
        `Theme "${name}" is not installed by this system. Project-managed themes are kept.`,
      );
    }
  }

  const destinations = selected.flatMap(({ files }) =>
    files.map(({ destinationPath }) => destinationPath),
  );
  const themesRemain = [...context.installedOwners].some(
    (owner) => owner.startsWith('theme:') && !uninstallOwners.includes(owner),
  );
  if (!themesRemain) {
    uninstallOwners.push(sharedOwner);
    destinations.push(
      ...context.themes.files.map(({ destinationPath }) => destinationPath),
    );
  }
  await removeDesignAssets(context, uninstallOwners, destinations);
  log('info', context.themes.rebuild);
  return `Removed themes: ${selected.map(({ name }) => name).join(', ')}.`;
}
