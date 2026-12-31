import type { EjectComponentTemplatesHandlerOptions } from '@emulsify-cli/handlers';

import { multiselect } from '@clack/prompts';
import { randomUUID } from 'crypto';
import { constants as fsConstants, promises as fs } from 'fs';
import { basename, dirname, join } from 'path';

import CliError from '../lib/CliError.js';
import {
  EMULSIFY_PROJECT_CONFIG_FILE,
  EMULSIFY_PROJECT_TEMPLATES_FOLDER,
} from '../lib/constants.js';
import log from '../lib/log.js';
import { markSessionMayHaveChanges, note } from '../lib/session.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import pathExists from '../util/fs/pathExists.js';
import safeResolveWithin from '../util/fs/safeResolveWithin.js';
import {
  COMPONENT_TYPES,
  getTwigStoryFormat,
  normalizeComponentType,
  type ComponentType,
  type TwigStoryFormat,
} from '../util/project/componentTypes.js';
import { buildEjectableComponentTemplates } from '../util/project/componentTemplates/index.js';
import { requireInteractiveTerminal, runPrompt } from '../util/prompt/index.js';

export const MISSING_TEMPLATE_TYPE_ERROR =
  'Component template selection is required in non-interactive mode. Pass the [type] positional argument (twig, twig-sdc, react, or web-component), or pass --all.';
export const CONFLICTING_TEMPLATE_TYPE_ERROR =
  'Pass either the [type] positional argument or --all, not both.';

const TYPE_OPTIONS: {
  value: ComponentType;
  label: string;
  hint: string;
}[] = [
  {
    value: 'twig',
    label: 'Twig',
    hint: 'Twig markup, SCSS, YAML data, and a Storybook story',
  },
  {
    value: 'twig-sdc',
    label: 'Twig SDC',
    hint: 'Drupal Single Directory Component templates',
  },
  {
    value: 'react',
    label: 'React',
    hint: 'React JSX, SCSS, and a standard Storybook story',
  },
  {
    value: 'web-component',
    label: 'Web Component',
    hint: 'Custom element, SCSS, and an Emulsify Core story',
  },
];

export type ComponentTemplateEjectionPlanItem = {
  type: ComponentType;
  logicalName: string;
  destination: string;
  contents: string;
};

type InspectedPlanItem = ComponentTemplateEjectionPlanItem & {
  exists: boolean;
};

type TransactionPlanItem = InspectedPlanItem & {
  temporaryPath: string;
  backupPath: string;
  hasBackup: boolean;
  installed: boolean;
};

/** Resolve every ejection target within the project's template directory. */
export function buildComponentTemplateEjectionPlan(
  projectRoot: string,
  types: readonly ComponentType[],
  storyFormat: TwigStoryFormat = 'legacy',
): ComponentTemplateEjectionPlanItem[] {
  const templatesRoot = safeResolveWithin(
    projectRoot,
    EMULSIFY_PROJECT_TEMPLATES_FOLDER,
    'Component templates directory',
  );

  return types.flatMap((type) => {
    // Validate the user-controlled path segment before asking for its artifact
    // inventory. Each write destination is guarded again below.
    safeResolveWithin(templatesRoot, type, 'Component template type directory');

    return buildEjectableComponentTemplates(type, storyFormat).map(
      ({ logicalName, contents }) => ({
        type,
        logicalName,
        destination: safeResolveWithin(
          templatesRoot,
          [type, logicalName],
          'Component template destination',
        ),
        contents,
      }),
    );
  });
}

function normalizeRequestedType(type: string): ComponentType {
  try {
    return normalizeComponentType(type);
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error));
  }
}

function canonicalizeSelectedTypes(
  selectedTypes: readonly ComponentType[],
): ComponentType[] {
  const selected = new Set(selectedTypes);
  return COMPONENT_TYPES.filter((type) => selected.has(type));
}

async function inspectPlan(
  plan: ComponentTemplateEjectionPlanItem[],
): Promise<InspectedPlanItem[]> {
  return Promise.all(
    plan.map(async (item) => ({
      ...item,
      exists: await pathExists(item.destination),
    })),
  );
}

function getDryRunAction(exists: boolean, force: boolean): string {
  if (!exists) return 'would create';
  if (force) return 'would replace';
  return 'conflict; a real run requires --force';
}

function noteDryRun(
  types: ComponentType[],
  plan: InspectedPlanItem[],
  force: boolean,
): void {
  const destinations = plan
    .map(
      ({ destination, exists }) =>
        `  - ${destination} (${getDryRunAction(exists, force)})`,
    )
    .join('\n');

  note(
    [
      `Types: ${types.join(', ')}`,
      'Template files:',
      destinations,
      'No files were written or replaced.',
    ].join('\n'),
    'Dry run: component eject-templates',
  );
}

function formatConflictError(conflicts: InspectedPlanItem[]): string {
  const paths = conflicts
    .map(({ destination }) => `  - ${destination}`)
    .join('\n');

  return [
    'Refusing to overwrite existing component template files:',
    paths,
    'Pass --force to replace the conflicting templates. No files were written.',
  ].join('\n');
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAlreadyExistsError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'EEXIST'
  );
}

function isMissingError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'ENOENT'
  );
}

function isUnsupportedHardLinkError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error.code === 'EPERM' ||
      error.code === 'ENOTSUP' ||
      error.code === 'EOPNOTSUPP')
  );
}

function getTransactionPath(
  destination: string,
  kind: 'temporary' | 'backup',
): string {
  return join(
    dirname(destination),
    `.${basename(destination)}.emulsify-${kind}-${randomUUID()}`,
  );
}

function buildTransactionPlan(
  plan: InspectedPlanItem[],
): TransactionPlanItem[] {
  return plan.map((item) => ({
    ...item,
    temporaryPath: getTransactionPath(item.destination, 'temporary'),
    backupPath: getTransactionPath(item.destination, 'backup'),
    hasBackup: false,
    installed: false,
  }));
}

async function removePaths(paths: readonly string[]): Promise<string[]> {
  const failures: string[] = [];

  for (const path of paths) {
    try {
      await fs.rm(path, { force: true });
    } catch (error) {
      failures.push(`  - ${path}: ${getErrorMessage(error)}`);
    }
  }

  return failures;
}

function appendCleanupFailures(message: string, failures: string[]): string {
  if (failures.length === 0) return message;

  return [
    message,
    'Temporary transaction files could not be removed:',
    ...failures,
  ].join('\n');
}

async function stageTransaction(plan: TransactionPlanItem[]): Promise<void> {
  for (const item of plan) {
    try {
      await fs.mkdir(dirname(item.destination), { recursive: true });
      await fs.writeFile(item.temporaryPath, item.contents, {
        encoding: 'utf-8',
        flag: 'wx',
        flush: true,
      });
    } catch (error) {
      const cleanupFailures = await removePaths(
        plan.map(({ temporaryPath }) => temporaryPath),
      );
      throw new CliError(
        appendCleanupFailures(
          `Unable to stage component template "${item.destination}": ${getErrorMessage(error)}. No destination files were changed.`,
          cleanupFailures,
        ),
      );
    }
  }
}

async function installTransactionItem(
  item: TransactionPlanItem,
  force: boolean,
): Promise<void> {
  if (!force) {
    // link() publishes the fully-written staged file atomically and refuses an
    // existing destination, preserving the post-preflight EEXIST backstop.
    try {
      await fs.link(item.temporaryPath, item.destination);
    } catch (error) {
      if (!isUnsupportedHardLinkError(error)) throw error;

      // Filesystems without hard links cannot publish the staged inode. An
      // exclusive open proves this transaction created the destination before
      // rollback is allowed to remove a partial write.
      const destinationHandle = await fs.open(item.destination, 'wx');
      item.installed = true;
      try {
        await fs.writeFile(destinationHandle, item.contents, {
          encoding: 'utf-8',
          flush: true,
        });
      } finally {
        await destinationHandle.close();
      }
    }
    item.installed = true;
    return;
  }

  try {
    // A hard-linked backup retains the old contents without creating a window
    // where the destination is absent before the atomic replacement rename.
    await fs.link(item.destination, item.backupPath);
    item.hasBackup = true;
  } catch (error) {
    if (!isMissingError(error)) {
      if (!isUnsupportedHardLinkError(error)) throw error;

      try {
        // Copy to the private restore point before replacing the destination.
        // A partial copy leaves hasBackup false and is removed by cleanup.
        await fs.copyFile(
          item.destination,
          item.backupPath,
          fsConstants.COPYFILE_EXCL,
        );
        item.hasBackup = true;
      } catch (copyError) {
        if (!isMissingError(copyError)) throw copyError;
      }
    }
  }

  await fs.rename(item.temporaryPath, item.destination);
  item.installed = true;
}

async function rollbackTransaction(
  plan: TransactionPlanItem[],
): Promise<string[]> {
  const failures: string[] = [];

  for (const item of [...plan].reverse()) {
    if (item.hasBackup) {
      try {
        await fs.rename(item.backupPath, item.destination);
        item.hasBackup = false;
        item.installed = false;
      } catch (error) {
        failures.push(
          `  - Could not restore "${item.destination}"; its previous contents remain at "${item.backupPath}": ${getErrorMessage(error)}`,
        );
      }
    } else if (item.installed) {
      try {
        await fs.rm(item.destination, { force: true });
        item.installed = false;
      } catch (error) {
        failures.push(
          `  - Could not remove newly installed "${item.destination}": ${getErrorMessage(error)}`,
        );
      }
    }
  }

  return failures;
}

function formatInstallError(
  item: TransactionPlanItem,
  error: unknown,
  force: boolean,
  rollbackFailures: string[],
  cleanupFailures: string[],
): string {
  const failure =
    !force && isAlreadyExistsError(error)
      ? `Component template "${item.destination}" appeared after the overwrite check and was not replaced. Pass --force to replace existing templates.`
      : `Unable to install component template "${item.destination}": ${getErrorMessage(error)}.`;
  const rollback =
    rollbackFailures.length === 0
      ? 'All destination changes were rolled back.'
      : ['Rollback was incomplete:', ...rollbackFailures].join('\n');

  return appendCleanupFailures([failure, rollback].join('\n'), cleanupFailures);
}

async function executeTransaction(
  plan: InspectedPlanItem[],
  force: boolean,
): Promise<void> {
  const transactionPlan = buildTransactionPlan(plan);
  markSessionMayHaveChanges();
  await stageTransaction(transactionPlan);

  for (const item of transactionPlan) {
    try {
      await installTransactionItem(item, force);
    } catch (error) {
      const rollbackFailures = await rollbackTransaction(transactionPlan);
      // Preserve any backup whose restoration failed: it is the only remaining
      // copy of the user's prior override and its path is reported above.
      const cleanupFailures = await removePaths(
        transactionPlan.flatMap(({ temporaryPath, backupPath, hasBackup }) =>
          hasBackup ? [temporaryPath] : [temporaryPath, backupPath],
        ),
      );
      throw new CliError(
        formatInstallError(
          item,
          error,
          force,
          rollbackFailures,
          cleanupFailures,
        ),
      );
    }
  }

  const cleanupFailures = await removePaths(
    transactionPlan.flatMap(({ temporaryPath, backupPath, hasBackup }) =>
      hasBackup ? [temporaryPath, backupPath] : [temporaryPath],
    ),
  );
  if (cleanupFailures.length > 0) {
    throw new CliError(
      [
        'Component templates were installed, but transaction cleanup was incomplete:',
        ...cleanupFailures,
      ].join('\n'),
    );
  }
}

/**
 * Handler for `emulsify component eject-templates [type]`.
 *
 * @returns summary shown on the closing line of the session.
 */
export default async function componentEjectTemplates(
  type: string | void,
  {
    all = false,
    force = false,
    dryRun = false,
  }: EjectComponentTemplatesHandlerOptions = {},
): Promise<string> {
  const requestedType = type?.trim();

  if (requestedType && all) {
    throw new CliError(CONFLICTING_TEMPLATE_TYPE_ERROR);
  }

  // CI must name the target before project lookup or any other work.
  if (!requestedType && !all) {
    requireInteractiveTerminal(MISSING_TEMPLATE_TYPE_ERROR);
  }

  const projectConfigPath = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  if (!projectConfigPath) {
    throw new CliError(
      'No Emulsify project detected. Run this command within an existing Emulsify project.',
    );
  }
  const projectRoot = dirname(projectConfigPath);

  let selectedTypes: readonly ComponentType[];
  if (all) {
    selectedTypes = COMPONENT_TYPES;
  } else if (requestedType) {
    selectedTypes = [normalizeRequestedType(requestedType)];
  } else {
    selectedTypes = await runPrompt<ComponentType[]>({
      prompt: () =>
        multiselect<ComponentType>({
          message: 'Which component template types should be ejected?',
          options: TYPE_OPTIONS,
          required: false,
        }),
      nonInteractive: { error: MISSING_TEMPLATE_TYPE_ERROR },
    });
  }
  const canonicalTypes = canonicalizeSelectedTypes(selectedTypes);
  if (canonicalTypes.length === 0) {
    throw new CliError('Select at least one component type.');
  }

  const storyFormat = await getTwigStoryFormat(projectRoot, canonicalTypes);
  const inspectedPlan = await inspectPlan(
    buildComponentTemplateEjectionPlan(
      projectRoot,
      canonicalTypes,
      storyFormat,
    ),
  );
  const conflicts = inspectedPlan.filter(({ exists }) => exists);

  if (dryRun) {
    noteDryRun(canonicalTypes, inspectedPlan, force);
    return 'Dry run complete';
  }

  if (conflicts.length > 0 && !force) {
    throw new CliError(formatConflictError(conflicts));
  }

  await executeTransaction(inspectedPlan, force);

  const paths = inspectedPlan
    .map(({ destination }) => `  - ${destination}`)
    .join('\n');
  note(paths, 'Ejected');
  log(
    'info',
    'Edit these files to customize component create. Delete an override to restore its built-in template.',
  );

  return `Ejected ${inspectedPlan.length} built-in component templates`;
}
