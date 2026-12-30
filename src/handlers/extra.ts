import { lstat } from 'node:fs/promises';
import CliError from '../lib/CliError.js';
import log from '../lib/log.js';
import { markSessionMayHaveChanges, note } from '../lib/session.js';
import {
  applyComponentNpmInstall,
  confirmComponentNpmInstall,
  prepareComponentNpmInstall,
  prepareComponentNpmWrite,
} from '../util/project/installComponentNpmDependencies.js';
import { getComponentDestination } from '../util/project/planCachedInstall.js';
import { resolveComponents } from '../util/system/buildSystemInstallPlan.js';
import {
  getExtraAssets,
  getExtraGroups,
  getExtraSetup,
  selectExtras,
  type ExtraItem,
} from '../util/system/variantExtras.js';
import {
  installDesignAssets,
  loadDesignContext,
  removeDesignAssets,
  type DesignContext,
  type DesignInstallOptions,
} from './designInstall.js';

async function loadExtraContext(action: string) {
  const context = await loadDesignContext(action);
  const { extras } = context.variantConf;
  if (!extras)
    throw new CliError('This system variant does not declare extras.');
  return {
    ...context,
    extras,
    transaction: {
      ...context.transaction,
      adoptExtraAssets: getExtraAssets(extras.items),
    },
  };
}

export async function extraList(): Promise<void> {
  const { extras, systemLock } = await loadExtraContext('list extras');
  const installed = new Set(selectExtras(extras, undefined, systemLock));
  for (const { name, label, items } of getExtraGroups(extras)) {
    log('info', `${label} (${name})`);
    for (const item of items) {
      const status = installed.has(item) ? 'installed' : 'available';
      log(
        'info',
        `  ${item.name} (${status}) · ${item.label} — ${item.description}`,
      );
    }
  }
}

async function missingComponents(
  { variantConf, installedOwners, configPath }: DesignContext,
  selected: ExtraItem[],
) {
  const dependencies = resolveComponents(
    variantConf,
    selected.flatMap(({ dependency }) => dependency ?? []),
  );
  const missing = [];
  for (const component of dependencies) {
    if (installedOwners.has(`component:${component.name}`)) {
      const folder = getComponentDestination(
        variantConf,
        component.name,
        configPath,
      );
      try {
        if ((await lstat(folder)).isDirectory()) continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    missing.push(component);
  }
  return missing;
}

export async function extraAdd(
  names: string[],
  {
    skipNpm = false,
    yes = false,
    discardChanges,
  }: DesignInstallOptions & { skipNpm?: boolean } = {},
): Promise<string> {
  if (!names.length)
    throw new CliError('Pass extra or group names to install.');
  const context = await loadExtraContext('add extras');
  const selected = selectExtras(context.extras, names);
  if (!selected.length) return 'The selected groups have no extras.';
  const missing = await missingComponents(context, selected);
  const components = missing.map(({ name }) => name);
  const plan = await prepareComponentNpmInstall(
    context.systemConf.name,
    missing,
    context.configPath,
    skipNpm,
  );
  const accepted = await confirmComponentNpmInstall(
    plan,
    skipNpm,
    yes,
    'The selected extras',
  );
  const applied = await installDesignAssets(
    context,
    getExtraAssets(selected),
    selected.map(({ name }) => `extra:${name}`),
    {
      components,
      npmWrite: prepareComponentNpmWrite(plan, accepted),
      discardChanges,
      yes,
    },
  );
  if (!applied)
    return 'Extra install cancelled. No project files were changed.';

  markSessionMayHaveChanges();
  await applyComponentNpmInstall(plan, accepted);
  if (components.length) note(components.join('\n'), 'Also installed');
  for (const setup of getExtraSetup(context.extras, selected))
    log('info', setup);
  return `Installed extras: ${selected.map(({ name }) => name).join(', ')}. Restart Storybook to see the changes.`;
}

export async function extraRemove(
  names: string[],
  { all = false }: { all?: boolean } = {},
): Promise<string> {
  if (all && names.length)
    throw new CliError('Pass extra or group names or --all, not both.');
  if (!all && !names.length)
    throw new CliError('Pass extra or group names to remove or use --all.');

  const context = await loadExtraContext('remove extras');
  const { extras, systemLock } = context;
  const requested = all ? extras.items : selectExtras(extras, names);
  const installed = new Set(selectExtras(extras, undefined, systemLock));
  for (const item of requested) {
    if (names.includes(item.name) && !installed.has(item)) {
      throw new CliError(
        `Extra "${item.name}" is not installed. Run "emulsify extra list" to see installed extras.`,
      );
    }
  }
  const selected = requested.filter((item) => installed.has(item));
  if (!selected.length) return 'No matching extras are installed.';

  await removeDesignAssets(
    context,
    selected.map(({ name }) => `extra:${name}`),
    getExtraAssets(selected).map(({ destinationPath }) => destinationPath),
  );
  return `Removed extras: ${selected.map(({ name }) => name).join(', ')}. Kept all components.`;
}
