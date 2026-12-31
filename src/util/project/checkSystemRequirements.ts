import type { EmulsifySystem } from '@emulsify-cli/config';
import { join } from 'node:path';
import { minVersion, parse, satisfies, validRange } from 'semver';
import CliError from '../../lib/CliError.js';
import log from '../../lib/log.js';
import loadJsonFile from '../fs/loadJsonFile.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';

type ProjectPackage = {
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
  optionalDependencies?: Record<string, unknown>;
  peerDependencies?: Record<string, unknown>;
};

/** Check prerequisites without loading package code or changing the project. */
export default async function checkSystemRequirements(
  projectRoot: string,
  { name, requires }: Pick<EmulsifySystem, 'name' | 'requires'>,
): Promise<void> {
  if (!requires) return;

  let manifest: ProjectPackage | undefined;
  const failures: string[] = [];
  const packages: string[] = [];

  for (const [pkg, range] of Object.entries(requires)) {
    if (pkg === 'node') {
      const node = process.versions.node;
      if (!satisfies(node, range)) {
        failures.push(
          `The ${JSON.stringify(name)} system requires Node.js ${range}. You're running Node.js ${node}.`,
          `Switch to Node.js ${range} and try again.`,
        );
      }
      continue;
    }

    // Reading metadata directly also works for Git installs and packages that
    // don't export package.json.
    const path = safeResolveWithin(
      join(projectRoot, 'node_modules'),
      [pkg, 'package.json'],
      'Required package',
    );
    const installed = await loadJsonFile<{ version?: unknown }>(path);
    let version =
      typeof installed?.version === 'string' ? parse(installed.version) : null;
    let declaration: string | undefined;
    if (!version) {
      manifest ??=
        (await loadJsonFile<ProjectPackage>(
          join(projectRoot, 'package.json'),
        )) ?? {};
      const declared =
        manifest.optionalDependencies?.[pkg] ??
        manifest.dependencies?.[pkg] ??
        manifest.devDependencies?.[pkg] ??
        manifest.peerDependencies?.[pkg];
      if (
        typeof declared === 'string' &&
        declared.trim() &&
        validRange(declared)
      ) {
        version = minVersion(declared);
        declaration = declared;
      }
    }

    const requirement = `The ${JSON.stringify(name)} system requires ${pkg} ${range}.`;
    if (!version) {
      log(
        'warn',
        `${requirement} Could not determine its version from node_modules or package.json. Continuing with installation.`,
      );
      continue;
    }

    // Compare prereleases as their corresponding stable release.
    const release = `${version.major}.${version.minor}.${version.patch}`;
    if (!satisfies(release, range)) {
      const source = declaration
        ? `declares ${pkg} ${declaration} in package.json (minimum ${version})`
        : `has ${pkg} ${version} installed`;
      failures.push(`${requirement} This project ${source}.`);
      packages.push(`"${pkg}@${range}"`);
    }
  }

  if (packages.length) {
    failures.push(
      `Run npm install ${packages.join(' ')} and try again.`,
      'To install an earlier system version, use --repository <url> with --checkout <tag>.',
    );
  }
  if (failures.length) throw new CliError(failures.join('\n'));
}
