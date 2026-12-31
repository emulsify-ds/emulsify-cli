import { join } from 'node:path';
import { minVersion, parse, validRange, type SemVer } from 'semver';
import loadJsonFile from '../fs/loadJsonFile.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';

type ProjectPackage = {
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
  optionalDependencies?: Record<string, unknown>;
  peerDependencies?: Record<string, unknown>;
};

/** Prefer installed versions and reuse the project manifest for missing packages. */
export function createPackageVersionReader(projectRoot: string) {
  let manifest: ProjectPackage | undefined;

  return async function readVersion(
    pkg: string,
  ): Promise<{ version: SemVer; declaration?: string } | undefined> {
    // Read metadata without executing package code or relying on package exports.
    const path = safeResolveWithin(
      join(projectRoot, 'node_modules'),
      [pkg, 'package.json'],
      'Required package',
    );
    const installed = await loadJsonFile<{ version?: unknown }>(path);
    if (typeof installed?.version === 'string') {
      const version = parse(installed.version);
      if (version) return { version };
    }

    manifest ??=
      (await loadJsonFile<ProjectPackage>(join(projectRoot, 'package.json'))) ??
      {};
    const declaration =
      manifest.optionalDependencies?.[pkg] ??
      manifest.dependencies?.[pkg] ??
      manifest.devDependencies?.[pkg] ??
      manifest.peerDependencies?.[pkg];
    if (
      typeof declaration === 'string' &&
      declaration.trim() &&
      validRange(declaration)
    ) {
      const version = minVersion(declaration);
      if (version) return { version, declaration };
    }
    return undefined;
  };
}
