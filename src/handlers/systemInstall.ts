import type { InstallSystemHandlerOptions } from '@emulsify-cli/handlers';
import type { GitCloneOptions } from '@emulsify-cli/git';
import type {
  EmulsifySystem,
  EmulsifyVariant,
  Platform,
} from '@emulsify-cli/config';
import type { EmulsifySystemReference } from '@emulsify-cli/internal';

import { dirname, join } from 'path';
import { existsSync } from 'fs';
import {
  confirm,
  groupMultiselect,
  multiselect,
  select,
  text,
} from '@clack/prompts';
import {
  EMULSIFY_PROJECT_CONFIG_FILE,
  EMULSIFY_SYSTEM_CONFIG_FILE,
  EMULSIFY_PROJECT_HOOK_FOLDER,
  EMULSIFY_PROJECT_HOOK_SYSTEM_INSTALL,
} from '../lib/constants.js';
import log from '../lib/log.js';
import CliError from '../lib/CliError.js';
import { markSessionMayHaveChanges, note } from '../lib/session.js';
import getAvailableSystems from '../util/system/getAvailableSystems.js';
import getGitRepoNameFromUrl from '../util/getGitRepoNameFromUrl.js';
import cloneIntoCache from '../util/cache/cloneIntoCache.js';
import getCachedItemCheckout from '../util/cache/getCachedItemCheckout.js';
import getRepositoryLatestTag from '../util/getRepositoryLatestTag.js';
import checkSystemRequirements from '../util/project/checkSystemRequirements.js';
import {
  applyComponentNpmInstall,
  confirmComponentNpmInstall,
  formatAddedNpmPackages,
  getComponentNpmInstallReview,
  prepareComponentNpmInstall,
  prepareComponentNpmWrite,
} from '../util/project/installComponentNpmDependencies.js';
import { logComponentIdRewrites } from '../util/project/rewriteComponentIds.js';
import { confirmDiscardFiles, logInstallReport } from './installReport.js';
import {
  getGeneralInstallAssets,
  getInstallRepositoryRoot,
  getInstallItemOwners,
  planCachedInstall,
} from '../util/project/planCachedInstall.js';
import {
  readInstallLock,
  runInstallTransaction,
} from '../util/project/installTransaction.js';
import { hasInterruptedSystemInstall } from '../util/project/installGuard.js';
import planProjectConfigWrite from '../util/project/planProjectConfigWrite.js';
import normalizeRepositoryUrl from '../util/cache/normalizeRepositoryUrl.js';
import getJsonFromCachedFile from '../util/cache/getJsonFromCachedFile.js';
import getEmulsifyConfig from '../util/project/getEmulsifyConfig.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import executeScript from '../util/fs/executeScript.js';
import validateSystemConfig from '../util/system/validateSystemConfig.js';
import {
  getVariantPlatformExpressions,
  isPlatform,
  parsePlatformExpression,
  rankPlatformVariants,
  selectCompatiblePlatformVariant,
  selectExactPlatformVariant,
} from '../util/platform/platformCompatibility.js';
import { runPrompt } from '../util/prompt/index.js';
import buildSystemInstallPlan, {
  selectSystemComponents,
  type SystemInstallPlan,
} from '../util/system/buildSystemInstallPlan.js';

import {
  getColorwayAssets,
  getDesignInstallAssets,
  getVariantColorways,
  selectVariantDesign,
} from '../util/system/variantDesign.js';
import {
  getExtraAssets,
  getExtraGroups,
  getExtraSetup,
  selectExtras,
  type ExtraItem,
} from '../util/system/variantExtras.js';

const MISSING_SYSTEM_SOURCE_ERROR =
  'No component system source was provided. Pass a built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.';
const INVALID_SYSTEM_SOURCE_ERROR =
  'Unable to resolve the requested component system source. Pass a valid built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.';
const CANCELLED_SUMMARY = 'System install cancelled.';
const DECLINED_SUMMARY =
  'System install cancelled. No project files were changed.';

type BuiltInSourceChoice = {
  kind: 'built-in';
  reference: EmulsifySystemReference;
};

type CustomSourceChoice = {
  kind: 'custom';
};

type CancelSourceChoice = {
  kind: 'cancel';
};

type SystemSourceChoice =
  BuiltInSourceChoice | CustomSourceChoice | CancelSourceChoice;

function formatWizardStep(step: number, total?: number): string {
  return total ? `Step ${step} of ${total}` : `Step ${step}`;
}

function showWizardStep(step: number, total?: number): void {
  log('info', formatWizardStep(step, total));
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatSystemLabel(name: string): string {
  return name
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function formatPlatformLabel(expression: string): string {
  const platforms = parsePlatformExpression(expression).map((platform) => {
    if (platform === 'none') {
      return 'Platform-neutral';
    }
    if (platform === 'drupal') {
      return 'Drupal';
    }
    return 'WordPress';
  });

  if (platforms.length <= 1) {
    return platforms[0] || expression;
  }

  return `${platforms.slice(0, -1).join(', ')} and ${platforms.at(-1)}`;
}

function formatRepositorySource(repository: string): string {
  try {
    const url = new URL(repository);
    if (url.protocol === 'file:') {
      return decodeURIComponent(url.pathname).replace(/\.git\/?$/, '');
    }
    if (url.host) {
      return `${url.host}${url.pathname}`.replace(/\.git\/?$/, '');
    }
  } catch {
    // Local paths and SCP-style Git URLs are formatted below.
  }

  const scpStyle = repository.match(/^(?:[^@\s]+@)?([^:]+):(.+)$/);
  if (scpStyle) {
    return `${scpStyle[1]}/${scpStyle[2]}`.replace(/\.git\/?$/, '');
  }

  return repository.replace(/\.git\/?$/, '');
}

function validateRepositoryInput(
  repository: string | undefined,
): string | undefined {
  try {
    return getGitRepoNameFromUrl((repository || '').trim())
      ? undefined
      : 'Enter a Git repository with a recognizable name.';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Helper function that uses InstallSystemHandlerOptions input to determine what
 * system should be installed, if any.
 *
 * @param options InstallSystemHandlerOptions object.
 *
 * @returns GitCloneOptions or void, if no valid system could be found using the input.
 *
 * @throws {CliError} if custom repository options are incomplete or invalid.
 */
export async function getSystemRepoInfo(
  name: string | void,
  { repository, checkout }: InstallSystemHandlerOptions,
): Promise<(GitCloneOptions & { name: string }) | void> {
  if (repository && !checkout) {
    throw new CliError(
      'The --repository option requires --checkout when installing a custom system.',
    );
  }

  if (checkout && !repository) {
    throw new CliError(
      'The --checkout option requires --repository when installing a custom system.',
    );
  }

  // If a repository and checkout were specified, use that to return system information.
  if (repository && checkout) {
    try {
      const repoName = getGitRepoNameFromUrl(repository);
      if (repoName) {
        return {
          name: repoName,
          repository,
          checkout,
        };
      }
    } catch (error: unknown) {
      if (error instanceof Error) {
        throw new CliError(error.message);
      } else {
        throw error;
      }
    }
  }

  // If a name was provided, attempt to find an out-of-the-box system with
  // the name, and use it to return system information.
  if (name) {
    const system = (await getAvailableSystems()).find((s) => s.name === name);
    if (system) {
      return {
        name,
        repository: system.repository,
        checkout: system.checkout,
      };
    }
  }
}

async function promptForSystemInstallChoice(): Promise<
  BuiltInSourceChoice | CustomSourceChoice | void
> {
  const selectedSource = await runPrompt<SystemSourceChoice>({
    prompt: async () => {
      const availableSystems = await getAvailableSystems();
      showWizardStep(1);
      return select<SystemSourceChoice>({
        message: 'Which system?',
        options: [
          ...availableSystems.map((reference) => ({
            value: { kind: 'built-in', reference } as BuiltInSourceChoice,
            label: reference.label,
            hint: reference.description,
          })),
          {
            value: { kind: 'custom' } as CustomSourceChoice,
            label: 'Bring your own',
            hint: 'Install from a git repository you control.',
          },
          {
            value: { kind: 'cancel' } as CancelSourceChoice,
            label: 'Cancel',
            hint: 'Leave this project unchanged.',
          },
        ],
      });
    },
    nonInteractive: { error: MISSING_SYSTEM_SOURCE_ERROR },
  });

  if (selectedSource.kind === 'cancel') {
    return;
  }

  return selectedSource;
}

async function promptForCustomRepository(
  step: number,
  total?: number,
): Promise<string> {
  return runPrompt<string>({
    prompt: () => {
      showWizardStep(step, total);
      return text({
        message: 'Repository URL or local path',
        validate: validateRepositoryInput,
      });
    },
    nonInteractive: {
      error:
        'A custom repository is required in non-interactive mode. Pass --repository <repository>.',
    },
  });
}

async function promptForCustomCheckout(
  step: number,
  total?: number,
): Promise<string> {
  return runPrompt<string>({
    prompt: () => {
      showWizardStep(step, total);
      return text({
        message: 'Checkout (branch, tag, or commit)',
        validate: (value) =>
          (value || '').trim().length > 0
            ? undefined
            : 'Enter a branch, tag, or commit.',
      });
    },
    nonInteractive: {
      error:
        'A custom checkout is required in non-interactive mode. Pass --checkout <branch, tag, or commit>.',
    },
  });
}

function getVariantSelectionErrorMessage(
  systemConf: EmulsifySystem,
  projectPlatform: Platform,
  requestedVariant: string | void,
): string {
  const availableVariants = getVariantPlatformExpressions(systemConf.variants);
  const availableComponentSets = availableVariants.length
    ? availableVariants
        .map(
          (expression) => `${formatPlatformLabel(expression)} (${expression})`,
        )
        .join(', ')
    : 'none';

  if (requestedVariant) {
    return `The ${formatSystemLabel(systemConf.name)} system has no component set matching --variant "${requestedVariant}". Available component sets: ${availableComponentSets}.`;
  }

  return `The ${formatSystemLabel(systemConf.name)} system has no component set that works with this ${formatPlatformLabel(projectPlatform)} project. Available component sets: ${availableComponentSets}. Pass --variant <platform-expression> to choose one explicitly.`;
}

function getVariantPromptErrorMessage(systemConf: EmulsifySystem): string {
  const availableComponentSets = getVariantPlatformExpressions(
    systemConf.variants,
  )
    .map((expression) => `${formatPlatformLabel(expression)} (${expression})`)
    .join(', ');

  return `A component set choice is required in non-interactive mode. Pass --variant <platform-expression>. Available component sets: ${availableComponentSets || 'none'}.`;
}

async function promptForVariantChoice(
  variants: EmulsifyVariant[],
  projectPlatform: Platform,
  systemName: string,
  nonInteractiveError: string,
  wizardStep?: { step: number; total?: number },
): Promise<EmulsifyVariant> {
  const rankedVariants = rankPlatformVariants(variants, projectPlatform);
  const recommendation = selectCompatiblePlatformVariant(
    variants,
    projectPlatform,
  );
  const recommendedVariants = new Set(
    recommendation.status === 'selected'
      ? [recommendation.variant]
      : recommendation.status === 'ambiguous'
        ? recommendation.variants
        : [],
  );
  const defaultChoice = rankedVariants.find(({ variant }) =>
    recommendedVariants.has(variant),
  )?.index;

  const selectedIndex = await runPrompt<number>({
    prompt: () => {
      if (wizardStep) {
        showWizardStep(wizardStep.step, wizardStep.total);
      }
      return select({
        message: wizardStep
          ? 'Which component set?'
          : `Which ${formatSystemLabel(systemName)} component set should be used?`,
        options: rankedVariants.map(({ variant, index }) => {
          const componentCount = variant.components.length;
          const requiredCount = variant.components.filter(
            ({ required }) => required === true,
          ).length;
          const counts = `${pluralize(componentCount, 'component')}, ${pluralize(requiredCount, 'required component')}`;
          const recommended = recommendedVariants.has(variant)
            ? 'Recommended · '
            : '';

          return {
            value: index,
            label: `${formatPlatformLabel(variant.platform)} (${variant.platform})`,
            hint: `${recommended}${counts}`,
          };
        }),
        initialValue: defaultChoice,
      });
    },
    nonInteractive: { error: nonInteractiveError },
  });
  return variants[selectedIndex];
}

async function resolveSystemVariant(
  systemConf: EmulsifySystem,
  projectPlatform: Platform,
  requestedVariant: string | void,
) {
  if (requestedVariant) {
    const selection = selectExactPlatformVariant(
      systemConf.variants,
      requestedVariant,
    );
    if (selection.status === 'selected') {
      return selection.variant;
    }

    if (selection.status === 'ambiguous') {
      throw new CliError(
        `The ${formatSystemLabel(systemConf.name)} system defines more than one component set for --variant "${requestedVariant}". Ask the system maintainer to give each component set a unique platform expression.`,
      );
    }

    throw new CliError(
      getVariantSelectionErrorMessage(
        systemConf,
        projectPlatform,
        requestedVariant,
      ),
    );
  }

  const selection = selectCompatiblePlatformVariant(
    systemConf.variants,
    projectPlatform,
  );
  if (selection.status === 'selected') {
    return selection.variant;
  }

  if (selection.status === 'ambiguous') {
    const compatibleComponentSets = selection.variants
      .map(({ platform }) => `${formatPlatformLabel(platform)} (${platform})`)
      .join(', ');
    return await promptForVariantChoice(
      selection.variants,
      projectPlatform,
      systemConf.name,
      `More than one ${formatSystemLabel(systemConf.name)} component set works equally well with this ${formatPlatformLabel(projectPlatform)} project: ${compatibleComponentSets}. Run this command in an interactive terminal, or pass --variant <platform-expression>.`,
    );
  }

  throw new CliError(
    getVariantSelectionErrorMessage(systemConf, projectPlatform, undefined),
  );
}

async function promptForInstallScope(
  variant: EmulsifyVariant,
  step: number,
  total: number,
): Promise<boolean> {
  const requiredComponentCount = variant.components.filter(
    ({ required }) => required === true,
  ).length;

  return runPrompt<boolean>({
    prompt: () => {
      showWizardStep(step, total);
      return select({
        message: 'How much do you want to install?',
        options: [
          {
            value: false,
            label: 'Essentials only',
            hint: pluralize(requiredComponentCount, 'required component'),
          },
          {
            value: true,
            label: 'Everything',
            hint: pluralize(variant.components.length, 'component'),
          },
        ],
        initialValue: false,
      });
    },
    nonInteractive: {
      error:
        'Install scope is required in non-interactive mode. Pass --all to install every component, or provide a system name to install required components only.',
    },
  });
}

type DesignOptions = Pick<
  InstallSystemHandlerOptions,
  'skin' | 'colorways' | 'extras'
>;

function designPromptCount(
  variant: EmulsifyVariant,
  { skin, colorways, extras }: DesignOptions,
): number {
  return (
    Number(skin === undefined && Boolean(variant.skins)) +
    Number(
      colorways === undefined &&
        Boolean(getVariantColorways(variant)?.items.length),
    ) +
    Number(extras === undefined && Boolean(variant.extras?.items.length))
  );
}

async function promptForInstallDesign(
  variant: EmulsifyVariant,
  options: DesignOptions,
  nextStep: () => void,
) {
  // Validate explicit flags before opening the additional prompts.
  let { skin, colorways } = options;
  selectVariantDesign(variant, options);
  if (skin === undefined && variant.skins) {
    const { items, default: defaultSkin } = variant.skins;
    skin = await runPrompt<string>({
      prompt: () => {
        nextStep();
        return select({
          message: 'Which skin?',
          options: [
            ...items.map(({ name, label, description }) => ({
              value: name,
              label,
              hint: description,
            })),
            {
              value: 'none',
              label: 'None',
              hint: 'Install the structure without a skin.',
            },
          ],
          initialValue: defaultSkin,
        });
      },
      nonInteractive: {
        error: 'Pass --skin <name|none> in non-interactive mode.',
      },
    });
  }
  const available = getVariantColorways(variant);
  if (colorways === undefined && available?.items.length) {
    const { items } = available;
    const selected = await runPrompt<string[]>({
      prompt: () => {
        nextStep();
        return multiselect({
          message: 'Which colorways?',
          options: items.map(({ name, label, description }) => ({
            value: name,
            label,
            hint: description,
          })),
          initialValues: items.map(({ name }) => name),
          required: false,
        });
      },
      nonInteractive: {
        error: 'Pass --colorways <all|none|names> in non-interactive mode.',
      },
    });
    colorways = selected.join(',') || 'none';
  }
  return selectVariantDesign(variant, { skin, colorways });
}

async function promptForExtras(
  extras: NonNullable<EmulsifyVariant['extras']>,
  initial: ExtraItem[],
  nextStep: () => void,
): Promise<ExtraItem[]> {
  const groups = new Map<
    string,
    { value: string; label: string; hint: string }[]
  >();
  for (const { label, items } of getExtraGroups(extras)) {
    groups.set(label, [
      ...(groups.get(label) ?? []),
      ...items.map((item) => ({
        value: item.name,
        label: item.label,
        hint: item.description,
      })),
    ]);
  }
  const selected = await runPrompt<string[]>({
    prompt: () => {
      nextStep();
      return groupMultiselect({
        message: 'Which extras?',
        options: Object.fromEntries(groups),
        initialValues: initial.map(({ name }) => name),
        required: false,
      });
    },
    nonInteractive: {
      error: 'Pass --extras <all|none|names> in non-interactive mode.',
    },
  });
  const selectedNames = new Set(selected);
  return extras.items.filter(({ name }) => selectedNames.has(name));
}

function formatDestinationList(destinations: string[]): string {
  return destinations.length > 0 ? destinations.join(', ') : 'none';
}

function formatDirectoryDestinations(destinations: string[]): string {
  return formatDestinationList(
    destinations.map((destination) =>
      destination === '.' || destination.endsWith('/')
        ? destination
        : `${destination}/`,
    ),
  );
}

export function formatSystemInstallReview(
  systemLabel: string,
  repository: string,
  checkout: string | void,
  variant: EmulsifyVariant,
  plan: SystemInstallPlan,
  installAll: boolean,
  npmPackages: string[] = [],
  design?: ReturnType<typeof selectVariantDesign>,
  extras: ExtraItem[] = [],
): string {
  const continuationIndent = '                 ';
  const installRows = [
    `${pluralize(plan.components.length, 'component')}  →  ${formatDirectoryDestinations(plan.componentParentDestinations)}`,
  ];

  if (plan.directoryAssetCount > 0) {
    installRows.push(
      `${pluralize(plan.directoryAssetCount, 'asset folder')}  →  ${formatDestinationList(plan.directoryAssetDestinations)}`,
    );
  }

  if (plan.fileAssetCount > 0) {
    installRows.push(
      `${pluralize(plan.fileAssetCount, 'asset file')}  →  ${formatDestinationList(plan.fileAssetDestinations)}`,
    );
  }

  return [
    `  System         ${systemLabel}${checkout ? `  ·  ${checkout}` : ''}`,
    `  Source         ${formatRepositorySource(repository)}`,
    `  Component set  ${formatPlatformLabel(variant.platform)}`,
    `  Scope          ${installAll ? 'Everything' : 'Essentials only'}`,
    ...(variant.skins && design
      ? [
          `  Skin           ${design.skins.at(-1)?.label ?? 'None'}${
            design.skins.length > 1
              ? ` (extends ${design.skins
                  .slice(0, -1)
                  .map(({ label }) => label)
                  .reverse()
                  .join(', ')})`
              : ''
          }`,
        ]
      : []),
    ...(getVariantColorways(variant) && design
      ? [
          `  Colorways      ${design.colorways.map(({ label }) => label).join(', ') || 'None'}`,
        ]
      : []),
    ...(variant.extras
      ? [
          `  Extras         ${extras.map(({ label }) => label).join(', ') || 'None'}`,
        ]
      : []),
    `  Will install   ${installRows[0]}`,
    ...installRows.slice(1).map((row) => `${continuationIndent}${row}`),
    `  npm packages   ${npmPackages.join(`\n${continuationIndent}`) || 'none'}`,
  ].join('\n');
}

async function promptForInstallConfirmation(
  review: string,
  step: number,
  total: number,
  accept: boolean,
): Promise<boolean> {
  showWizardStep(step, total);
  note(review, 'Review');

  return runPrompt<boolean>({
    prompt: () =>
      confirm({
        message: 'Install now?',
        initialValue: true,
      }),
    nonInteractive: {
      error:
        'Installation confirmation is required in non-interactive mode. Pass --yes to accept the reviewed installation.',
    },
    accept: {
      when: accept,
      value: true,
    },
  });
}

/**
 * Handler for the `system install` command.
 *
 * @param name optional string containing the name of the system that should be installed.
 * @param options InstallSystemHandlerOptions object containing configuration for the installation.
 * @param options.repository optional string containing a git URL to a repository containing the system that should be installed.
 * @param options.checkout optional string containing the commit/branch/tag of the system that should be used.
 *
 * @returns string summarizing the outcome for the session's closing line.
 *
 * @throws {CliError} if the project cannot install the requested system.
 */
export default async function systemInstall(
  name: string | void,
  options: InstallSystemHandlerOptions,
): Promise<string> {
  if (options.colorways !== undefined && options.themes !== undefined) {
    throw new CliError(
      '--colorways and its legacy alias --themes cannot be used together. Use --colorways.',
    );
  }
  const designOptions = {
    skin: options.skin,
    colorways: options.colorways ?? options.themes,
    extras: options.extras,
  };

  // Attempt to load emulsify config. If none is found, this is not an Emulsify project.
  const projectConfig = await getEmulsifyConfig();
  if (!projectConfig) {
    throw new CliError(
      'No Emulsify project detected. You must run this command within an existing Emulsify project. For more information about creating Emulsify projects, run "emulsify init --help"',
    );
  }

  const alreadyConfigured =
    'This Emulsify project already has a component system configured. Run "emulsify component list" to see what is available. To choose a different system, run "emulsify system detach" first.';
  if (projectConfig.system) {
    const path = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
    if (!path || !(await hasInterruptedSystemInstall(dirname(path)))) {
      throw new CliError(alreadyConfigured);
    }
  }

  const guidedInstall = !name && !options.repository && !options.checkout;
  let wizardStep = 1;
  let wizardTotalSteps = 0;
  let systemLabel: string | undefined;
  let repo: (GitCloneOptions & { name: string }) | void;

  if (guidedInstall) {
    const source = await promptForSystemInstallChoice();
    if (!source) {
      return CANCELLED_SUMMARY;
    }

    if (source.kind === 'built-in') {
      const { reference } = source;
      systemLabel = reference.label;
      repo = {
        name: reference.name,
        repository: reference.repository,
        checkout: reference.checkout,
      };
      wizardTotalSteps = 2 + (options.variant ? 0 : 1) + (options.all ? 0 : 1);
    } else {
      wizardTotalSteps = 4 + (options.variant ? 0 : 1) + (options.all ? 0 : 1);
      const repository = (await promptForCustomRepository(++wizardStep)).trim();
      const checkout = (await promptForCustomCheckout(++wizardStep)).trim();
      repo = await getSystemRepoInfo(undefined, {
        ...options,
        repository,
        checkout,
      });
    }
  } else {
    repo = await getSystemRepoInfo(name, options);
  }

  if (!repo) {
    throw new CliError(INVALID_SYSTEM_SOURCE_ERROR);
  }

  if (guidedInstall) {
    log(
      'info',
      `Loading ${systemLabel || 'the component system'} from ${formatRepositorySource(repo.repository)}. This may take a moment…`,
    );
  }

  // Attempt to get latest tag if no branch was supplied.
  if (repo.checkout === undefined) {
    repo.checkout = await getRepositoryLatestTag(repo.repository);
  }

  if (
    projectConfig.system &&
    (normalizeRepositoryUrl(repo.repository) !==
      projectConfig.system.repository ||
      repo.checkout !== projectConfig.system.checkout)
  ) {
    throw new CliError(alreadyConfigured);
  }

  // Clone the system into the cache.
  await cloneIntoCache('systems', [repo.name], { refresh: true })({
    repository: repo.repository,
    checkout: repo.checkout,
  });

  // Load the system configuration file.
  const systemConf: EmulsifySystem | void = await getJsonFromCachedFile({
    bucket: 'systems',
    itemPath: [repo.name],
    repository: repo.repository,
    checkout: repo.checkout,
    fileName: EMULSIFY_SYSTEM_CONFIG_FILE,
  });

  // If there is no configuration file within the system, error.
  if (!systemConf) {
    throw new CliError(
      `The system you attempted to install (${repo.name}) is invalid, as it does not contain a valid configuration file.`,
    );
  }

  // Validate the system configuration file.
  try {
    const validation = await validateSystemConfig(systemConf);
    if (!validation.valid) {
      throw validation.errors;
    }
  } catch (e) {
    if (e instanceof CliError) throw e;

    // We're logging to the console here instead of our normal logging mechanism
    // in order to have more readable output from the AJV validation.
    console.error('System configuration errors:', e);
    throw new CliError(
      `The system install failed due to the validation errors reported above. Please fix the errors in the "${systemConf.name}" configuration and try again.`,
    );
  }

  if (systemConf.name !== repo.name) {
    throw new CliError(
      `The repository was cached as "${repo.name}", but system.emulsify.json declares the system name "${systemConf.name}". These names must match so files can be installed safely. Rename the repository or update the system name, then retry.`,
    );
  }

  if (!repo.checkout) {
    repo.checkout = await getCachedItemCheckout({
      bucket: 'systems',
      itemPath: [repo.name],
      repository: repo.repository,
      checkout: repo.checkout,
    });
  }
  if (!repo.checkout) {
    throw new CliError(
      'Unable to determine which system checkout was loaded. Retry with --checkout <branch, tag, or commit>.',
    );
  }

  systemLabel ||= formatSystemLabel(systemConf.name);

  const projectPlatform = projectConfig.project.platform;
  if (!isPlatform(projectPlatform)) {
    throw new CliError(
      'This project does not declare a supported platform. Set project.platform in project.emulsify.json to none, drupal, or wordpress before installing a component system.',
    );
  }

  const projectConfigPath = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  if (!projectConfigPath) {
    throw new CliError(
      'Unable to find the Emulsify project configuration for the installation.',
    );
  }
  const projectRoot = dirname(projectConfigPath);
  await checkSystemRequirements(projectRoot, systemConf);

  // @TODO: clone variants into their own cache bucket if a reference is provided.
  let variantConf: EmulsifyVariant;
  if (guidedInstall && !options.variant) {
    const compatibility = selectCompatiblePlatformVariant(
      systemConf.variants,
      projectPlatform,
    );
    if (compatibility.status === 'none') {
      throw new CliError(
        getVariantSelectionErrorMessage(systemConf, projectPlatform, undefined),
      );
    }

    const possibleTotals = new Set(
      (systemConf.variants ?? []).map(
        (candidate) =>
          wizardTotalSteps + designPromptCount(candidate, designOptions),
      ),
    );
    variantConf = await promptForVariantChoice(
      systemConf.variants || [],
      projectPlatform,
      systemConf.name,
      getVariantPromptErrorMessage(systemConf),
      {
        step: ++wizardStep,
        total: possibleTotals.size === 1 ? [...possibleTotals][0] : undefined,
      },
    );
  } else {
    variantConf = await resolveSystemVariant(
      systemConf,
      projectPlatform,
      options.variant,
    );
  }

  const repository = normalizeRepositoryUrl(repo.repository);
  const lock = await readInstallLock(projectRoot);
  const previous =
    lock && normalizeRepositoryUrl(lock.repository) === repository
      ? lock
      : undefined;
  let extras = selectExtras(variantConf.extras, options.extras, previous);
  wizardTotalSteps += designPromptCount(variantConf, designOptions);
  const installAll =
    guidedInstall && !options.all
      ? await promptForInstallScope(variantConf, ++wizardStep, wizardTotalSteps)
      : options.all === true;
  const design = guidedInstall
    ? await promptForInstallDesign(variantConf, designOptions, () =>
        showWizardStep(++wizardStep, wizardTotalSteps),
      )
    : selectVariantDesign(variantConf, designOptions);
  if (
    guidedInstall &&
    options.extras === undefined &&
    variantConf.extras?.items.length
  ) {
    extras = await promptForExtras(variantConf.extras, extras, () =>
      showWizardStep(++wizardStep, wizardTotalSteps),
    );
  }
  const designAssets = getDesignInstallAssets(variantConf, design);
  const componentsToInstall = selectSystemComponents(
    variantConf,
    installAll,
    extras.flatMap(({ dependency }) => dependency ?? []),
  );
  const skipNpm = options.skipNpm === true;
  const npmPlan = await prepareComponentNpmInstall(
    systemConf.name,
    componentsToInstall,
    projectConfigPath,
    skipNpm,
  );

  let acceptedNpm = !skipNpm;
  if (guidedInstall) {
    const plan = buildSystemInstallPlan(
      systemConf,
      variantConf,
      installAll,
      projectConfigPath,
      designAssets,
      componentsToInstall,
    );
    const confirmed = await promptForInstallConfirmation(
      formatSystemInstallReview(
        systemLabel,
        repo.repository,
        repo.checkout,
        variantConf,
        plan,
        installAll,
        getComponentNpmInstallReview(npmPlan, skipNpm)?.lines,
        design,
        extras,
      ),
      ++wizardStep,
      wizardTotalSteps,
      options.yes === true,
    );
    if (!confirmed) {
      return DECLINED_SUMMARY;
    }
  } else {
    acceptedNpm = await confirmComponentNpmInstall(
      npmPlan,
      skipNpm,
      options.yes === true,
      `The ${JSON.stringify(systemConf.name)} system`,
    );
  }

  let added = 0;
  try {
    const repositoryRoot = getInstallRepositoryRoot(
      systemConf.name,
      repository,
      repo.checkout,
    );
    const projectWrites = [
      await planProjectConfigWrite(projectConfigPath, projectConfig, {
        system: {
          repository,
          checkout: repo.checkout,
          ...(design.skin === undefined ? {} : { skin: design.skin }),
        },
        variant: {
          platform: variantConf.platform,
          structureImplementations: variantConf.structureImplementations,
        },
      }),
    ];
    const npmWrite = prepareComponentNpmWrite(npmPlan, acceptedNpm);
    if (npmWrite) projectWrites.push(npmWrite);
    const currentOwnerNames = new Set(
      variantConf.components.map(({ name }) => `component:${name}`),
    );
    // Keep optional components still offered by this variant when reinstalling
    // essentials. Reconcile retired components and previously installed assets.
    const retiredOwners = previous
      ? [
          ...new Set([
            ...previous.installedOwners,
            ...Object.values(previous.files).flatMap(({ owners }) => owners),
          ]),
        ].filter((owner) => !currentOwnerNames.has(owner))
      : [];
    const items = planCachedInstall(
      repositoryRoot,
      projectConfigPath,
      variantConf,
      componentsToInstall.map(({ name }) => name),
      [
        ...getGeneralInstallAssets(variantConf),
        ...designAssets,
        ...getExtraAssets(extras),
      ],
      {
        skins: design.skins,
        moduleOwners: previous?.installedOwners.filter((owner) =>
          currentOwnerNames.has(owner),
        ),
      },
    );

    markSessionMayHaveChanges();
    const colorways = getVariantColorways(variantConf);
    const installOwners = [
      ...design.skins.map(({ name }) => `skin:${name}`),
      ...design.colorways.map(({ name }) => `colorway:${name}`),
    ];
    const selectedOwners = new Set([
      ...installOwners,
      ...items.flatMap(getInstallItemOwners),
    ]);
    const uninstallOwners = retiredOwners.filter(
      (owner) => !selectedOwners.has(owner),
    );
    const report = await runInstallTransaction({
      systemInstall: true,
      projectRoot,
      repositoryRoot,
      repository,
      checkout: repo.checkout,
      systemName: systemConf.name,
      machineName: projectConfig.project.machineName,
      items,
      ...(variantConf.extras && {
        extraAssets: getExtraAssets(variantConf.extras.items),
      }),
      colorwayMigration: getColorwayAssets(colorways, colorways?.items ?? []),
      installOwners,
      uninstallOwners,
      expectedLock: lock ?? null,
      discardChanges: options.discardChanges,
      confirmDiscard: (files, signal) =>
        confirmDiscardFiles(files, options.yes, signal),
      projectWrites,
    });
    if (report.cancelled) return DECLINED_SUMMARY;
    logInstallReport(report.files);
    logComponentIdRewrites(report.rewritten);
    if (
      colorways &&
      (design.colorways.length > 0 ||
        report.files.some(
          ({ migration }) =>
            migration && !migration.kind && !migration.collision,
        ) ||
        uninstallOwners.some(
          (owner) =>
            owner.startsWith('colorway:') || owner === 'colorway-shared',
        ))
    ) {
      log('info', colorways.rebuild);
    }
    added = await applyComponentNpmInstall(npmPlan, acceptedNpm);

    // The existing project hook runs after the system files are installed.
    const hookPath = join(
      projectRoot,
      EMULSIFY_PROJECT_HOOK_FOLDER,
      EMULSIFY_PROJECT_HOOK_SYSTEM_INSTALL,
    );
    if (existsSync(hookPath)) {
      await executeScript(hookPath);
    }
    if (variantConf.extras) {
      for (const setup of getExtraSetup(variantConf.extras, extras))
        log('info', setup);
    }
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(
      `Unable to install system assets and/or required components: ${String(e)}`,
    );
  }

  // Name the component set that was installed: a system can offer several, and
  // which one landed is the thing a person needs to know afterwards.
  let summary = `${systemLabel} installed  ·  ${variantConf.platform} component set`;
  if (added) summary += `  ·  ${formatAddedNpmPackages(added)}`;
  if (
    !guidedInstall &&
    options.extras === undefined &&
    !extras.length &&
    variantConf.extras?.items.length
  ) {
    const groups = getExtraGroups(variantConf.extras)
      .map(({ label, items }) => `${label} (${items.length})`)
      .join(', ');
    summary += `\nOptional extras: ${groups}. Run "emulsify extra list".`;
  }
  return summary;
}
