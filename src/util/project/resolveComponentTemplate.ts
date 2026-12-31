/**
 * @file Resolves project-level component template override files.
 */

import { promises as fs } from 'fs';
import { join } from 'path';

import CliError from '../../lib/CliError.js';
import log from '../../lib/log.js';
import { EMULSIFY_PROJECT_TEMPLATES_FOLDER } from '../../lib/constants.js';
import pathExists from '../fs/pathExists.js';
import renderTemplate, {
  renderLegacyTemplate,
  type ComponentTemplateVars,
} from './renderTemplate.js';
import type { ComponentType } from './componentTypes.js';

// Component overrides intentionally mirror built-in artifacts one-for-one:
// .cli/templates/<type>/<logicalName> replaces only that known generated file.
// Missing overrides are normal partial customization; empty overrides fall back.

const LEGACY_TEMPLATE_DIRECTORIES: Partial<Record<ComponentType, string>> = {
  twig: 'default',
  'twig-sdc': 'sdc',
};

/**
 * Resolves and renders a component template override if one exists for an artifact.
 *
 * @param projectRoot absolute path to the Emulsify project root.
 * @param type canonical component type, such as `twig` or `react`.
 * @param logicalName logical template file name, such as `component.twig`.
 * @param vars component template values available for token replacement.
 * @returns rendered override content, or null when the built-in template should be used.
 * @throws {CliError} if an existing override file cannot be read.
 *
 * @example
 * await resolveComponentTemplate('/project', 'twig', 'component.twig', {
 *   filename: 'featured-item',
 *   className: 'featured-item',
 *   camelName: 'featuredItem',
 *   pascalName: 'FeaturedItem',
 *   snakeName: 'featured_item',
 *   humanName: 'Featured Item',
 *   directory: 'base',
 *   directoryTitle: 'Base',
 *   format: 'default',
 *   formatLabel: 'STANDARD',
 *   type: 'twig',
 *   tagName: '',
 * });
 * // reads /project/.cli/templates/twig/component.twig, then falls back to
 * // /project/.cli/templates/default/component.twig for compatibility.
 */
export default async function resolveComponentTemplate(
  projectRoot: string,
  type: ComponentType,
  logicalName: string,
  vars: ComponentTemplateVars,
): Promise<string | null> {
  const directories: string[] = [type];
  const legacyDirectory = LEGACY_TEMPLATE_DIRECTORIES[type];
  if (legacyDirectory) directories.push(legacyDirectory);

  for (const directory of directories) {
    const templatePath = join(
      projectRoot,
      EMULSIFY_PROJECT_TEMPLATES_FOLDER,
      directory,
      logicalName,
    );

    if (!(await pathExists(templatePath))) {
      continue;
    }

    let template: string;
    try {
      template = await fs.readFile(templatePath, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const readError = new CliError(
        `Unable to read component template override "${templatePath}": ${message}`,
      );
      readError.cause = error;
      throw readError;
    }
    if (template.trim() === '') {
      log(
        'warn',
        `Component template override "${templatePath}" is empty; using the built-in template instead.`,
      );
      return null;
    }

    return directory === legacyDirectory
      ? renderLegacyTemplate(template, vars)
      : renderTemplate(template, vars);
  }

  return null;
}
