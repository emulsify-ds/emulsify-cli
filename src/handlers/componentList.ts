import type { Components } from '@emulsify-cli/config';
import type { ListComponentHandlerOptions } from '@emulsify-cli/handlers';
import { dirname } from 'node:path';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../lib/constants.js';
import { note } from '../lib/session.js';
import normalizeRepositoryUrl from '../util/cache/normalizeRepositoryUrl.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import { readInstallLock } from '../util/project/installTransaction.js';
import {
  requireEmulsifyProject,
  withEmulsifySystem,
} from './hofs/withEmulsifySystem.js';

/**
 * Render a count with the right plural form.
 *
 * @param count number of things.
 * @param singular singular noun.
 * @returns the count followed by the correctly pluralized noun.
 */
function pluralize(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

/**
 * Group the variant's components by the structure they belong to.
 *
 * @param components every component the variant offers.
 * @returns structure names mapped to their components, in declaration order.
 */
function groupByStructure(components: Components): Map<string, Components> {
  const groups = new Map<string, Components>();

  for (const component of components) {
    const group = groups.get(component.structure);

    if (group) {
      group.push(component);
      continue;
    }

    groups.set(component.structure, [component]);
  }

  return groups;
}

/**
 * Render the variant's components as an aligned, grouped block.
 *
 * @remarks The system already records which components are required and what
 * each one depends on. Showing both turns a flat list of names into something
 * you can plan an install from.
 *
 * @param components components to display.
 * @param installed names recorded in the project's install lock.
 * @returns a multi-line block grouped by structure.
 */
export function formatComponentList(
  components: Components,
  installed: ReadonlySet<string> = new Set(),
): string {
  if (components.length === 0) {
    return 'This variant offers no components.';
  }

  const nameWidth = Math.max(...components.map(({ name }) => name.length));
  const lines: string[] = [];

  for (const [structure, group] of groupByStructure(components)) {
    const requiredCount = group.filter(({ required }) => required).length;
    const heading = [
      structure,
      pluralize(group.length, 'component'),
      ...(requiredCount > 0 ? [`${requiredCount} required`] : []),
    ].join('  ·  ');

    if (lines.length > 0) {
      lines.push('');
    }

    lines.push(heading);

    for (const { name, required, dependency, npmDependencies } of group) {
      const packageNames = Object.keys(npmDependencies ?? {});
      const notes = [
        ...(installed.has(name) ? ['installed'] : []),
        ...(required ? ['required'] : []),
        ...(dependency && dependency.length > 0
          ? [`needs ${dependency.join(', ')}`]
          : []),
        ...(packageNames.length > 0 ? [`npm ${packageNames.join(', ')}`] : []),
      ];

      lines.push(
        `  ${name.padEnd(nameWidth)}  ${notes.join('  ·  ')}`.trimEnd(),
      );
    }
  }

  return lines.join('\n');
}

/**
 * Handler for the `component list` command.
 *
 * @param options.refresh whether to check the system remote before reusing its cache entry.
 * @param options.installed whether to limit text output to installed components.
 * @param options.json whether to emit both lists as JSON.
 * @returns the text summary or a JSON document with both lists.
 * @throws {CliError} if the current project does not have a usable system and variant configuration.
 */
export default async function componentList({
  refresh,
  installed: installedOnly,
  json,
}: ListComponentHandlerOptions = {}): Promise<string> {
  const project = await requireEmulsifyProject();
  const configPath = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  const lock = configPath
    ? await readInstallLock(dirname(configPath))
    : undefined;
  if (
    !project.system &&
    lock?.repository === project.starter.repository &&
    lock.installedOwners.length === 0
  ) {
    return json
      ? JSON.stringify({ available: [], installed: [] })
      : 'No components are installed.';
  }

  const { variantConf, emulsifyConfig } = await withEmulsifySystem(
    'list components',
    { refresh, project },
  );
  const owners = new Set(
    lock &&
      normalizeRepositoryUrl(lock.repository) ===
        normalizeRepositoryUrl(emulsifyConfig.system.repository)
      ? lock.installedOwners
      : [],
  );
  const available = variantConf.components;
  const installed = available.filter(({ name }) =>
    owners.has(`component:${name}`),
  );
  const installedNames = installed.map(({ name }) => name);
  if (json) {
    return JSON.stringify({
      available: available.map(({ name }) => name),
      installed: installedNames,
    });
  }

  if (installedOnly && installed.length === 0)
    return 'No components are installed.';
  const components = installedOnly ? installed : available;

  note(
    formatComponentList(components, new Set(installedNames)),
    installedOnly ? 'Installed components' : 'Available components',
  );

  const structureCount = groupByStructure(components).size;

  return `${pluralize(components.length, 'component')} across ${pluralize(
    structureCount,
    'structure',
  )}`;
}
