import type {
  EmulsifyProjectConfiguration,
  EmulsifyVariant,
} from '@emulsify-cli/config';
import type { CreateComponentHandlerOptions } from '@emulsify-cli/handlers';

import { confirm, select, text } from '@clack/prompts';
import { promises as fs } from 'fs';
import { dirname, join } from 'path';

import CliError from '../../lib/CliError.js';
import log from '../../lib/log.js';
import { markSessionMayHaveChanges, note } from '../../lib/session.js';
import findFileInCurrentPath from '../fs/findFileInCurrentPath.js';
import pathExists from '../fs/pathExists.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../../lib/constants.js';
import deriveComponentNames from '../deriveComponentNames.js';
import {
  assertValidCustomElementTagName,
  deriveCustomElementTagName,
} from '../deriveCustomElementTagName.js';
import {
  isInteractiveTerminal,
  runPrompt,
  type PromptResult,
} from '../prompt/index.js';
import {
  componentTypeFromLegacyFormat,
  getAvailableComponentTypes,
  getComponentFormatLabel,
  getTwigStoryFormat,
  getCompatibleFormatToken,
  MISSING_COMPONENT_DIRECTORY_ERROR,
  MISSING_COMPONENT_TYPE_ERROR,
  normalizeComponentType,
  projectDeclaresEmulsifyCore,
  type ComponentType,
} from './componentTypes.js';
import resolveComponentTemplate from './resolveComponentTemplate.js';
import type { ComponentTemplateVars } from './renderTemplate.js';
import {
  buildComponentArtifacts,
  type ComponentArtifact,
} from './componentTemplates/index.js';

const TYPE_LABELS: Record<ComponentType, string> = {
  twig: 'Twig',
  'twig-sdc': 'Twig SDC',
  react: 'React',
  'web-component': 'Web Component',
};

function resolveProvidedComponentType(
  options: CreateComponentHandlerOptions,
): ComponentType | undefined {
  if (options.type) {
    const type = normalizeComponentType(options.type);
    if (options.format) {
      log(
        'warn',
        `The --format option is deprecated and was ignored because --type ${type} was also provided.`,
      );
    }
    return type;
  }

  if (!options.format) return undefined;

  const type = componentTypeFromLegacyFormat(options.format);
  log('warn', `The --format option is deprecated; use --type ${type} instead.`);
  return type;
}

async function promptForComponentType(
  projectRoot: string,
  platform: EmulsifyProjectConfiguration['project']['platform'],
): Promise<PromptResult<ComponentType>> {
  const hasEmulsifyCore = await projectDeclaresEmulsifyCore(projectRoot);
  const availableTypes = getAvailableComponentTypes(platform, hasEmulsifyCore);

  if (platform !== 'drupal') {
    log(
      'info',
      'Twig SDC is available only for Drupal projects, so it is not shown.',
    );
  }
  if (!hasEmulsifyCore) {
    log(
      'info',
      "React and Web Component are not shown because @emulsify/core is not declared in this project's package.json. Pass --type explicitly to scaffold either one anyway.",
    );
  }

  if (availableTypes.length === 1) {
    log('info', 'Using Twig, the only detected compatible component type.');
    return 'twig';
  }

  const descriptions: Record<ComponentType, string> = {
    twig: 'Twig template with YAML data and a Storybook story',
    'twig-sdc': 'Drupal Single Directory Component built with Twig',
    react: "React component using Storybook's standard React support",
    'web-component': 'Custom element rendered by @emulsify/core',
  };

  return select<ComponentType>({
    message: 'Choose the component type',
    options: availableTypes.map((type) => ({
      value: type,
      label: TYPE_LABELS[type],
      hint: descriptions[type],
    })),
  });
}

function validateCustomElementTagName(
  value: string | undefined,
): string | undefined {
  try {
    assertValidCustomElementTagName((value ?? '').trim());
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

async function writeComponentFiles(
  directory: string,
  artifacts: ComponentArtifact[],
): Promise<void> {
  for (const { destinationName, contents } of artifacts) {
    await fs.writeFile(join(directory, destinationName), contents);
  }
}

async function cleanUpComponentDirectory(directory: string): Promise<void> {
  try {
    await fs.rm(directory, { recursive: true, force: true });
  } catch (error) {
    log(
      'warn',
      `Unable to clean up component directory "${directory}": ${String(error)}`,
    );
  }
}

async function replaceComponentDirectory(
  destination: string,
  artifacts: ComponentArtifact[],
): Promise<void> {
  const transaction = await fs.mkdtemp(
    join(dirname(destination), '.emulsify-component-'),
  );
  const staged = join(transaction, 'staged');
  const backup = join(transaction, 'original');
  let keepBackup = false;

  try {
    await fs.mkdir(staged);
    await writeComponentFiles(staged, artifacts);
    await fs.rename(destination, backup);

    try {
      await fs.rename(staged, destination);
    } catch (error) {
      try {
        await fs.rename(backup, destination);
      } catch (restoreError) {
        keepBackup = true;
        throw new CliError(
          `Unable to replace component "${destination}": ${String(error)}. Restore the original component from "${backup}". Automatic restoration failed: ${String(restoreError)}.`,
        );
      }
      throw error;
    }
  } finally {
    if (!keepBackup) await cleanUpComponentDirectory(transaction);
  }
}

/**
 * Generates a specified component within the current Emulsify project.
 *
 * @param variant EmulsifyVariant object containing information about the component, where it lives, and how it should be created.
 * @param projectConfig current Emulsify project configuration.
 * @param componentName string name of the component that should be created.
 * @param options commander options object.
 * @param options.directory string name of the directory where the component should be created.
 * @param options.type canonical component type to generate.
 * @param options.tagName explicit custom element tag name for a Web Component.
 * @param options.format deprecated component format alias. "default" maps to "twig" and "sdc" maps to "twig-sdc".
 * @param options.force whether to replace existing components without prompting.
 * @param options.yes compatibility alias for options.force.
 * @param options.dryRun whether to preview generated files without changing the project.
 * @returns summary of what happened, suitable for the closing line of the session. Distinguishes a created component from a declined overwrite and from a dry run.
 * @throws {Error} if the component name is invalid, the current path is not within an Emulsify project, the requested structure is invalid, or required non-interactive options are missing.
 */
export default async function generateComponent(
  variant: EmulsifyVariant,
  projectConfig: EmulsifyProjectConfiguration,
  componentName: string,
  options: CreateComponentHandlerOptions = {},
): Promise<string> {
  const { filename, className, camelName, pascalName, snakeName, humanName } =
    deriveComponentNames(componentName);
  const providedType = resolveProvidedComponentType(options);
  const force = options.force === true || options.yes === true;
  let directory = options.directory || '';

  // Gather information about the current Emulsify project. If none exists,
  // throw an error.
  const path = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  if (!path) {
    throw new Error(
      'Unable to find an Emulsify project to create the component into.',
    );
  }
  const projectRoot = dirname(path);

  // Prompts are only used for interactive TTY sessions; CI must provide flags so
  // the command never waits for input it cannot receive.
  const type = providedType
    ? providedType
    : await runPrompt<ComponentType>({
        prompt: () =>
          promptForComponentType(projectRoot, projectConfig.project.platform),
        nonInteractive: { error: MISSING_COMPONENT_TYPE_ERROR },
      });

  if (options.tagName !== undefined && type !== 'web-component') {
    throw new Error(
      'The --tag-name option can only be used with --type web-component.',
    );
  }

  if (
    providedType &&
    (type === 'react' || type === 'web-component') &&
    !(await projectDeclaresEmulsifyCore(projectRoot))
  ) {
    log(
      'warn',
      `@emulsify/core was not detected in this project's package.json. The generated ${type} component may require installing @emulsify/core before its Storybook story can run.`,
    );
  }

  let tagName = '';
  if (type === 'web-component') {
    if (options.tagName !== undefined) {
      tagName = options.tagName.trim();
    } else {
      const derivedTagName = deriveCustomElementTagName(
        filename,
        projectConfig.project.machineName,
      );
      tagName = (
        await runPrompt<string>({
          prompt: () =>
            text({
              message: 'Custom element tag name',
              placeholder: derivedTagName,
              defaultValue: derivedTagName,
              validate: validateCustomElementTagName,
            }),
          nonInteractive: { value: derivedTagName },
        })
      ).trim();
    }
    try {
      assertValidCustomElementTagName(tagName);
    } catch (error) {
      if (options.tagName === undefined && !isInteractiveTerminal()) {
        throw new SyntaxError(
          `${(error as Error).message} Pass --tag-name <tag-name> to provide a valid custom element name.`,
        );
      }
      throw error;
    }
  }

  // Choose the component's parent structure within the given variant configuration.
  if (!directory) {
    directory = await runPrompt<string>({
      prompt: () =>
        select({
          message: 'Choose a directory for the new component',
          options: variant.structureImplementations.map((structure) => ({
            value: structure.name,
            label: structure.name,
          })),
        }),
      nonInteractive: {
        error: MISSING_COMPONENT_DIRECTORY_ERROR,
      },
    });
  }

  // Find the component's parent structure within the given variant configuration. If the
  // component's parent structure does not exist, throw an error.
  const structure = variant.structureImplementations.find(
    ({ name }) => name === directory,
  );
  if (!structure) {
    throw new Error(
      `The structure (${directory}) specified within the component ${componentName} is invalid.`,
    );
  }

  const directoryTitle = `${directory.charAt(0).toUpperCase()}${directory.slice(1)}`;
  const formatLabel = getComponentFormatLabel(type);

  // Calculate the parent path based on the path to the Emulsify project and the component's structure.
  const parentPath = safeResolveWithin(
    projectRoot,
    structure.directory,
    'Component structure directory',
    { allowRoot: true },
  );
  const parentExists = await pathExists(parentPath);

  // Calculate the destination path (always kebab-case folder name).
  const destination = safeResolveWithin(
    projectRoot,
    [structure.directory, filename],
    'Component destination',
  );

  // If the component already exists within the project,
  // ask the user if they want to replace it.
  const componentExists = await pathExists(destination);
  const templateVars: ComponentTemplateVars = {
    filename,
    className,
    camelName,
    pascalName,
    snakeName,
    humanName,
    directory,
    directoryTitle,
    format: getCompatibleFormatToken(type),
    formatLabel,
    type,
    tagName,
  };
  const storyFormat = await getTwigStoryFormat(projectRoot, [type]);
  const artifacts = buildComponentArtifacts(type, templateVars, storyFormat);
  const artifactDestinations = artifacts.map((artifact) =>
    safeResolveWithin(
      projectRoot,
      [structure.directory, filename, artifact.destinationName],
      'Component file destination',
    ),
  );

  if (options.dryRun) {
    const realRunAction = componentExists
      ? force
        ? 'replace the existing component directory'
        : isInteractiveTerminal()
          ? 'prompt before replacing the existing component directory'
          : 'fail unless --force is passed to replace the existing component directory'
      : 'create the component directory';
    const generatedFiles = artifactDestinations
      .map((filePath) => `  - ${filePath}`)
      .join('\n');

    note(
      [
        `Type: ${type}`,
        `Directory: ${directory}`,
        `Structure path: ${structure.directory}`,
        `Parent directory: ${parentPath} (${parentExists ? 'exists' : 'would be created'})`,
        `Destination: ${destination}`,
        `Destination exists: ${componentExists ? 'yes' : 'no'}`,
        `Real run would: ${realRunAction}`,
        'Generated files:',
        generatedFiles,
        'No files were written, removed, or created.',
      ].join('\n'),
      `Dry run: component create "${filename}"`,
    );

    return 'Dry run complete; no files were changed';
  }

  if (componentExists) {
    const shouldReplace = await runPrompt<boolean>({
      prompt: () =>
        confirm({
          message: `The component "${humanName}" already exists in ${structure.directory}. Would you like to replace it?`,
          initialValue: false,
        }),
      nonInteractive: {
        error: `The component "${humanName}" already exists in ${structure.directory}. Pass --force to replace it in non-interactive mode.`,
      },
      accept: { when: force, value: true },
    });

    if (!shouldReplace) {
      log('info', `Component creation canceled.`);

      return `Canceled; the existing ${componentName} component was kept`;
    }
  }

  // Render every override before making any changes to the project.
  for (const artifact of artifacts) {
    artifact.contents =
      (await resolveComponentTemplate(
        projectRoot,
        type,
        artifact.logicalName,
        templateVars,
      )) ?? artifact.contents;
  }

  markSessionMayHaveChanges();
  if (!parentExists) {
    await fs.mkdir(parentPath, { recursive: true });
  }
  if (componentExists) {
    await replaceComponentDirectory(destination, artifacts);
  } else {
    // Reserve the path so a concurrent create cannot overwrite it.
    await fs.mkdir(destination);
    try {
      await writeComponentFiles(destination, artifacts);
    } catch (error) {
      await cleanUpComponentDirectory(destination);
      throw error;
    }
  }

  log(
    'success',
    `Success! The ${componentName} component (${TYPE_LABELS[type].toUpperCase()}) has been created in ${directory}.`,
  );

  return `Created the ${componentName} component in ${directory}`;
}
