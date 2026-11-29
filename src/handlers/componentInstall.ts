import { pathExists } from 'fs-extra';
import { dirname, join, relative } from 'path';
import { confirm, select } from '@clack/prompts';
import log from '../lib/log.js';
import { markSessionMayHaveChanges, note } from '../lib/session.js';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../lib/constants.js';
import CliError from '../lib/CliError.js';
import type { InstallComponentHandlerOptions } from '@emulsify-cli/handlers';
import installComponentFromCache, {
  getComponentDestination,
} from '../util/project/installComponentFromCache.js';
import buildComponentDependencyList from '../util/project/buildComponentDependencyList.js';
import {
  applyComponentNpmInstall,
  confirmComponentNpmInstall,
  formatAddedNpmPackages,
  formatComponentNpmInstall,
  prepareComponentNpmInstall,
} from '../util/project/installComponentNpmDependencies.js';
import rewriteComponentIds, {
  logComponentIdRewrites,
} from '../util/project/rewriteComponentIds.js';
import getCachedItemPath from '../util/cache/getCachedItemPath.js';
import catchLater from '../util/catchLater.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import { requireInteractiveTerminal, runPrompt } from '../util/prompt/index.js';
import {
  withEmulsifySystem,
  type EmulsifySystemContext,
} from './hofs/withEmulsifySystem.js';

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
  rewriteFiles: string[];
};

function getDryRunInstallAction(exists: boolean, force: boolean): string {
  if (!exists) {
    return 'copy component';
  }

  if (force) {
    return 'replace existing destination';
  }

  return 'prompt before replacing or skipping';
}

async function buildComponentInstallPlan(
  { emulsifyConfig, systemConf, variantConf }: EmulsifySystemContext,
  componentNames: string[],
  rootComponentName: string | undefined,
  force: boolean,
  projectConfigPath: string | void,
): Promise<ComponentInstallPlanItem[]> {
  if (!projectConfigPath) {
    throw new CliError(
      'Unable to find an Emulsify project to preview component installation into.',
    );
  }

  const plan: ComponentInstallPlanItem[] = [];
  for (const componentName of componentNames) {
    const destination = getComponentDestination(
      variantConf,
      componentName,
      projectConfigPath,
    );
    const exists = await pathExists(destination);
    // Components use the same relative path in the system and project.
    const source = getCachedItemPath({
      bucket: 'systems',
      itemPath: [
        systemConf.name,
        relative(dirname(projectConfigPath), destination),
      ],
      repository: emulsifyConfig.system.repository,
      checkout: emulsifyConfig.system.checkout,
    });
    const { files } = await rewriteComponentIds(
      source,
      systemConf.name,
      emulsifyConfig.project.machineName,
      { dryRun: true },
    );

    plan.push({
      name: componentName,
      isDependency: Boolean(
        rootComponentName && componentName !== rootComponentName,
      ),
      destination,
      exists,
      action: getDryRunInstallAction(exists, force),
      rewriteFiles: files.map((file) =>
        join(destination, relative(source, file)),
      ),
    });
  }

  return plan;
}

function logComponentInstallDryRun(
  targetLabel: string,
  dependencies: string[],
  plan: ComponentInstallPlanItem[],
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
        ...(item.rewriteFiles.length
          ? [
              '    Component ID rewrites:',
              ...item.rewriteFiles.map((file) => `      - ${file}`),
            ]
          : []),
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
  const { systemConf, variantConf } = context;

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
  const plan: {
    componentName: string;
    isDependency: boolean;
    force: boolean;
  }[] = [];
  for (const componentName of componentNames) {
    const isDependency = !installAll && componentName !== rootComponentName;
    let currentForce = installAll || Boolean(force);
    const destination =
      !dryRun && !installAll && projectConfigPath
        ? getComponentDestination(variantConf, componentName, projectConfigPath)
        : undefined;

    if (destination && (await pathExists(destination)) && !currentForce) {
      const dependencyNote = isDependency
        ? ` (required by "${rootComponentName}")`
        : '';
      const overwriteMessage = `The component "${componentName}"${dependencyNote} already exists.`;
      currentForce = await runPrompt<boolean>({
        prompt: () =>
          confirm({
            message: `${overwriteMessage} Would you like to replace it?`,
            initialValue: false,
          }),
        nonInteractive: {
          error: `${overwriteMessage} Pass --force to replace existing components in non-interactive mode.`,
        },
      });
      if (!currentForce) {
        log('info', `Skipping installation of component "${componentName}".`);
        continue;
      }
    }

    plan.push({ componentName, isDependency, force: currentForce });
  }

  const selectedComponents = installAll
    ? variantConf.components
    : plan.map(({ componentName }) =>
        variantConf.components.find(({ name }) => name === componentName)!,
      );
  const npmPlan = await prepareComponentNpmInstall(
    systemConf.name,
    selectedComponents,
    projectConfigPath,
    Boolean(dryRun || skipNpm),
  );

  if (dryRun) {
    const dependencies = installAll
      ? []
      : componentNames.filter((dependency) => dependency !== rootComponentName);
    const preview = await buildComponentInstallPlan(
      context,
      componentNames,
      rootComponentName,
      Boolean(installAll || force),
      projectConfigPath,
    );
    logComponentInstallDryRun(
      rootComponentName ?? 'all components',
      dependencies,
      preview,
      formatComponentNpmInstall(npmPlan, skipNpm ? 'skip' : 'preview'),
    );
    return 'Dry run complete';
  }

  if (plan.length === 0) return 'No components were installed';

  const acceptedNpm = await confirmComponentNpmInstall(
    npmPlan,
    skipNpm,
    yes,
    plan.some(({ componentName }) => componentName === rootComponentName)
      ? `The ${JSON.stringify(rootComponentName)} component`
      : 'This component install',
  );

  // All decisions are final before the first copy can remove a destination.
  markSessionMayHaveChanges();
  const components = plan.map(
    ({ componentName, isDependency, force }) =>
      [
        componentName,
        isDependency,
        catchLater(
          installComponentFromCache(
            systemConf,
            variantConf,
            componentName,
            force,
          ),
        ),
      ] as const,
  );

  const installedDeps: string[] = [];
  const failedDeps: string[] = [];
  const failureMessages: string[] = [];
  let rewritten = 0;

  for (const [cname, isDependency, promise] of components) {
    try {
      rewritten += await promise;
      if (isDependency) {
        installedDeps.push(cname);
      } else {
        log(
          'success',
          `Success! The ${cname} component has been added to your project.`,
        );
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      failureMessages.push(`Unable to install ${cname}: ${msg}`);
      if (isDependency) {
        failedDeps.push(cname);
      }
    }
  }

  logComponentIdRewrites(rewritten);

  if (installedDeps.length > 0) {
    const depList = installedDeps.map((d) => `  → ${d}`).join('\n');
    note(depList, 'Also installed');
  }

  if (failedDeps.length > 0) {
    const failList = failedDeps.map((d) => `  → ${d}`).join('\n');
    log(
      'warn',
      `The following dependencies could not be installed:\n${failList}`,
    );
  }

  if (failureMessages.length > 0) {
    throw new CliError(failureMessages.join('\n'));
  }

  const added = await applyComponentNpmInstall(npmPlan, acceptedNpm);
  const summary = `Installed ${plan.length} component${plan.length === 1 ? '' : 's'}`;
  return added ? `${summary} · ${formatAddedNpmPackages(added)}` : summary;
}
