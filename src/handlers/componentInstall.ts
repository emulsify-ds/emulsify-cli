import { dirname, resolve } from 'path';
import { confirm, select } from '@clack/prompts';
import log from '../lib/log.js';
import { markSessionMayHaveChanges, note } from '../lib/session.js';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../lib/constants.js';
import CliError from '../lib/CliError.js';
import type { InstallComponentHandlerOptions } from '@emulsify-cli/handlers';
import normalizeRepositoryUrl from '../util/cache/normalizeRepositoryUrl.js';
import buildComponentDependencyList from '../util/project/buildComponentDependencyList.js';
import {
  applyComponentNpmInstall,
  confirmComponentNpmInstall,
  formatAddedNpmPackages,
  formatComponentNpmInstall,
  prepareComponentNpmInstall,
  prepareComponentNpmWrite,
} from '../util/project/installComponentNpmDependencies.js';
import { logComponentIdRewrites } from '../util/project/rewriteComponentIds.js';
import { confirmDiscardFiles, logInstallReport } from './installReport.js';
import {
  getComponentDestination,
  getInstallRepositoryRoot,
  planCachedInstall,
} from '../util/project/planCachedInstall.js';
import {
  readInstallLock,
  runInstallTransaction,
} from '../util/project/installTransaction.js';
import planProjectConfigWrite from '../util/project/planProjectConfigWrite.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import pathExists from '../util/fs/pathExists.js';
import { requireInteractiveTerminal, runPrompt } from '../util/prompt/index.js';
import { withEmulsifySystem } from './hofs/withEmulsifySystem.js';

const INSTALL_ALL_COMPONENTS = Symbol('install all components');
const MISSING_COMPONENT_INSTALL_TARGET_ERROR =
  'Please specify a component to install, or pass --all to install all available components.';
type ComponentInstallSelection = string | typeof INSTALL_ALL_COMPONENTS;

type ComponentInstallPlanItem = {
  name: string;
  isDependency: boolean;
  destination: string;
  exists: boolean;
  action: string;
};

function getDryRunInstallAction(exists: boolean, force: boolean): string {
  if (!exists) {
    return 'copy component';
  }

  if (force) {
    return 'merge into the existing destination';
  }

  return 'prompt before merging or skipping';
}

function logComponentInstallDryRun(
  targetLabel: string,
  dependencies: string[],
  plan: ComponentInstallPlanItem[],
  rewriteFiles: string[],
  npmPackages: string,
): void {
  const dependencyList =
    dependencies.length > 0
      ? dependencies.map((dependency) => `  - ${dependency}`).join('\n')
      : '  - none';
  const plannedInstalls = plan
    .map((item) =>
      [
        `  - ${item.name}${item.isDependency ? ` (dependency of "${targetLabel}")` : ''}`,
        `    Destination: ${item.destination}`,
        `    Destination exists: ${item.exists ? 'yes' : 'no'}`,
        `    Real run would: ${item.action}`,
      ].join('\n'),
    )
    .join('\n');

  log(
    'info',
    [
      `Dry run: component install "${targetLabel}"`,
      'Dependencies:',
      dependencyList,
      'Planned component installs:',
      plannedInstalls,
      ...(rewriteFiles.length
        ? [
            'Component ID rewrites:',
            ...rewriteFiles.map((file) => `      - ${file}`),
          ]
        : []),
      'npm packages:',
      npmPackages,
      'No files were copied, removed, or overwritten.',
    ].join('\n'),
  );
}

/**
 * Handler for the `component install` command.
 *
 * @returns summary shown on the closing line of the session.
 *
 * @throws {CliError} if a component name is missing and all components were not requested.
 * @throws {CliError} if the current project does not have a usable system and variant configuration.
 * @throws {CliError} if the requested component cannot be found.
 * @throws {CliError} if any requested component or dependency fails to install.
 */
export default async function componentInstall(
  name: string | void,
  {
    force,
    discardChanges,
    all,
    dryRun,
    refresh,
    skipNpm = false,
    yes = false,
  }: InstallComponentHandlerOptions,
): Promise<string> {
  let selectedName = name;
  let installAll = all === true;
  const needsSelection = !selectedName?.trim() && !installAll;

  // Preserve the fail-fast non-interactive path before loading or refreshing
  // the cached system. Interactive sessions need that system to build choices.
  if (needsSelection) {
    if (dryRun) throw new CliError(MISSING_COMPONENT_INSTALL_TARGET_ERROR);
    requireInteractiveTerminal(MISSING_COMPONENT_INSTALL_TARGET_ERROR);
  }

  // Load the configured system and variant before resolving component installs.
  const context = await withEmulsifySystem('install components', { refresh });
  const { emulsifyConfig, systemName, systemConf, variantConf } = context;

  if (needsSelection) {
    const selection = await runPrompt<ComponentInstallSelection>({
      prompt: () =>
        select<ComponentInstallSelection>({
          message: 'Choose a component to install',
          options: [
            // The structure reads as a hint so the list stays scannable when a
            // system offers many components.
            ...variantConf.components.map((component) => ({
              value: component.name,
              label: component.name,
              hint: component.structure,
            })),
            {
              value: INSTALL_ALL_COMPONENTS,
              label: 'Install all available components',
            },
          ],
        }),
      nonInteractive: { error: MISSING_COMPONENT_INSTALL_TARGET_ERROR },
    });

    if (selection === INSTALL_ALL_COMPONENTS) {
      installAll = true;
    } else {
      selectedName = selection;
    }
  }

  const rootComponentName = installAll ? undefined : selectedName || '';
  const componentNames = installAll
    ? variantConf.components.map(({ name }) => name)
    : buildComponentDependencyList(variantConf.components, rootComponentName!);
  if (!installAll && componentNames.length === 0) {
    throw new CliError(
      `Cannot find the definition for component "${rootComponentName}".\n\nRun "emulsify component list" to see the full list.`,
    );
  }

  const projectConfigPath = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  if (!projectConfigPath) {
    throw new CliError(
      'Unable to find the Emulsify project to install components into.',
    );
  }
  const projectRoot = dirname(projectConfigPath);
  const skipDestinationPrompt = Boolean(installAll || force || discardChanges);
  const plan: ComponentInstallPlanItem[] = [];
  for (const componentName of componentNames) {
    const isDependency = !installAll && componentName !== rootComponentName;
    const destination = getComponentDestination(
      variantConf,
      componentName,
      projectConfigPath,
    );
    const exists = await pathExists(destination);

    if (exists && !skipDestinationPrompt && !dryRun) {
      const dependencyNote = isDependency
        ? ` (required by "${rootComponentName}")`
        : '';
      const overwriteMessage = `The component "${componentName}"${dependencyNote} already exists.`;
      const proceed = await runPrompt<boolean>({
        prompt: () =>
          confirm({
            message: `${overwriteMessage} Would you like to reinstall it and keep project changes?`,
            initialValue: false,
          }),
        nonInteractive: {
          error: `${overwriteMessage} Pass --force to reinstall it in non-interactive mode.`,
        },
      });
      if (!proceed) {
        log('info', `Skipping installation of component "${componentName}".`);
        continue;
      }
    }

    plan.push({
      name: componentName,
      isDependency,
      destination,
      exists,
      action: getDryRunInstallAction(exists, skipDestinationPrompt),
    });
  }

  const selectedComponents = installAll
    ? variantConf.components
    : plan.map((item) =>
        variantConf.components.find(({ name }) => name === item.name)!,
      );
  const npmPlan = await prepareComponentNpmInstall(
    systemConf.name,
    selectedComponents,
    projectConfigPath,
    Boolean(dryRun || skipNpm),
  );

  if (plan.length === 0) return 'No components were installed';

  const acceptedNpm =
    !dryRun &&
    (await confirmComponentNpmInstall(
      npmPlan,
      skipNpm,
      yes,
      plan.some(({ name }) => name === rootComponentName)
        ? `The ${JSON.stringify(rootComponentName)} component`
        : 'This component install',
    ));
  const { repository, checkout } = emulsifyConfig.system;
  const repositoryRoot = getInstallRepositoryRoot(
    systemName,
    repository,
    checkout,
  );
  const skins = variantConf.skins?.moduleDirectory
    ? variantConf.skins
    : undefined;
  const lock = skins ? await readInstallLock(projectRoot) : undefined;
  const installedOwners = new Set(
    lock &&
      normalizeRepositoryUrl(lock.repository) ===
        normalizeRepositoryUrl(repository)
      ? lock.installedOwners
      : [],
  );
  const items = planCachedInstall(
    repositoryRoot,
    projectConfigPath,
    variantConf,
    plan.map(({ name }) => name),
    [],
    skins && {
      skins: skins.items.filter(({ name }) =>
        installedOwners.has(`skin:${name}`),
      ),
    },
  );
  const projectWrites = dryRun
    ? []
    : [await planProjectConfigWrite(projectConfigPath, emulsifyConfig)];
  const npmWrite = prepareComponentNpmWrite(npmPlan, acceptedNpm);
  if (npmWrite) projectWrites.push(npmWrite);
  if (!dryRun) markSessionMayHaveChanges();
  const report = await runInstallTransaction({
    projectRoot,
    repositoryRoot,
    repository,
    checkout,
    systemName: systemConf.name,
    machineName: emulsifyConfig.project.machineName,
    items,
    ...(skins ? { expectedLock: lock ?? null } : {}),
    dryRun,
    discardChanges,
    confirmDiscard: (files, signal) => confirmDiscardFiles(files, yes, signal),
    projectWrites,
  });
  if (report.cancelled)
    return 'Component install cancelled. No project files were changed.';

  if (dryRun) {
    logComponentInstallDryRun(
      rootComponentName ?? 'all components',
      plan.filter(({ isDependency }) => isDependency).map(({ name }) => name),
      plan,
      (report.rewriteFiles ?? []).map((file) => resolve(projectRoot, file)),
      formatComponentNpmInstall(npmPlan, skipNpm ? 'skip' : 'preview'),
    );
    logInstallReport(report.files, { dryRun: true });
    return 'Dry run complete';
  }

  logInstallReport(report.files);
  logComponentIdRewrites(report.rewritten);
  const installedDeps = plan.filter(({ isDependency }) => isDependency);
  if (installedDeps.length > 0) {
    note(
      installedDeps.map(({ name }) => `  → ${name}`).join('\n'),
      'Also installed',
    );
  }

  const added = await applyComponentNpmInstall(npmPlan, acceptedNpm);
  const summary = `Installed ${plan.length} component${plan.length === 1 ? '' : 's'}`;
  return added ? `${summary} · ${formatAddedNpmPackages(added)}` : summary;
}
