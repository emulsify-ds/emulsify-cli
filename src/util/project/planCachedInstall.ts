import type { EmulsifyVariant } from '@emulsify-cli/config';
import { dirname, relative } from 'path';
import getCachedItemPath from '../cache/getCachedItemPath.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';

/**
 * Utility function to calculate the destination path of a component.
 *
 * @param variant EmulsifyVariant object containing information about the component.
 * @param componentName string name of the component.
 * @param projectConfigPath absolute path to the project configuration file.
 *
 * @returns absolute path to the component's destination directory.
 */
export function getComponentDestination(
  variant: EmulsifyVariant,
  componentName: string,
  projectConfigPath: string,
): string {
  const component = variant.components.find(
    ({ name }) => name === componentName,
  );
  if (!component) {
    throw new Error(
      `The specified component (${componentName}) does not exist within the given system variant.`,
    );
  }

  const structure = variant.structureImplementations.find(
    ({ name }) => name === component.structure,
  );
  if (!structure) {
    throw new Error(
      `The structure (${component.structure}) specified within the component ${componentName} is invalid.`,
    );
  }

  return safeResolveWithin(
    dirname(projectConfigPath),
    [structure.directory, component.name],
    'Component destination',
  );
}

type InstallAsset = {
  path: string;
  destinationPath: string;
  owner: string;
  kind?: 'directory' | 'file';
};

export function getInstallRepositoryRoot(
  systemName: string,
  repository: string,
  checkout: string,
): string {
  return getCachedItemPath({
    bucket: 'systems',
    itemPath: [systemName],
    repository,
    checkout,
  });
}

export function getGeneralInstallAssets(
  variant: EmulsifyVariant,
): InstallAsset[] {
  return [
    ...(variant.directories ?? []).map((asset) => ({
      ...asset,
      owner: `directory:${asset.name}`,
      kind: 'directory' as const,
    })),
    ...(variant.files ?? []).map((asset) => ({
      ...asset,
      owner: `file:${asset.name}`,
      kind: 'file' as const,
    })),
  ];
}

export function planCachedInstall(
  repositoryRoot: string,
  projectConfigPath: string,
  variant: EmulsifyVariant,
  components: string[],
  assets: InstallAsset[] = [],
) {
  const projectRoot = dirname(projectConfigPath);
  return [
    ...components.map((name) => {
      const destination = getComponentDestination(
        variant,
        name,
        projectConfigPath,
      );
      return {
        destination,
        source: safeResolveWithin(
          repositoryRoot,
          relative(projectRoot, destination),
          'Component source',
        ),
        owner: `component:${name}`,
      };
    }),
    ...assets.map(({ path, destinationPath, owner, kind }) => ({
      destination: safeResolveWithin(
        projectRoot,
        destinationPath,
        'Asset destination',
      ),
      source: safeResolveWithin(repositoryRoot, path, 'Asset source'),
      owner,
      kind,
    })),
  ];
}
