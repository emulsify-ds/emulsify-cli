import type { EmulsifyVariant } from '@emulsify-cli/config';
import { dirname, relative, resolve, sep } from 'path';
import getCachedItemPath from '../cache/getCachedItemPath.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';
import type { SkinItem } from '../system/variantDesign.js';
import { getExtraAssets, isExtraOwner } from '../system/variantExtras.js';
import type { InstallItem } from './installTransaction.js';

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

export function skinModuleOwnerPrefix(skin: string): string {
  return `skin-module:${encodeURIComponent(skin)}:`;
}

export function getInstallItemOwners({ owner, skinModules }: InstallItem) {
  return [
    ...(skinModules?.only ? [] : [owner]),
    ...(skinModules?.skins ?? []).map(
      ({ name }) => skinModuleOwnerPrefix(name) + owner,
    ),
  ];
}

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
  {
    skins = [],
    moduleOwners = [],
  }: { skins?: SkinItem[]; moduleOwners?: string[] } = {},
): InstallItem[] {
  const projectRoot = dirname(projectConfigPath);
  const installed = new Set(moduleOwners);
  const directory = variant.skins?.moduleDirectory;
  const extraAssets = getExtraAssets(variant.extras?.items ?? []);
  const exclusions = extraAssets.length ? { excludeExtras: extraAssets } : {};
  function component(name: string, only = false): InstallItem {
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
      ...exclusions,
      ...(directory && { skinModules: { directory, skins, only } }),
    };
  }
  function asset(
    { path, destinationPath, owner, kind }: InstallAsset,
    only = false,
  ): InstallItem {
    return {
      destination: safeResolveWithin(
        projectRoot,
        destinationPath,
        'Asset destination',
      ),
      source: safeResolveWithin(repositoryRoot, path, 'Asset source'),
      owner,
      kind,
      ...(!isExtraOwner(owner) && exclusions),
      ...(directory &&
        isStructureDirectory(
          { destinationPath, owner, kind },
          variant,
          projectRoot,
        ) && {
          skinModules: { directory, skins, only },
        }),
    };
  }

  const items = [
    ...components.map((name) => component(name)),
    ...assets.map((entry) => asset(entry)),
  ];
  if (!directory || skins.length === 0 || installed.size === 0) return items;

  const included = new Set(items.map(({ owner }) => owner));
  const needsModules = (owner: string) =>
    installed.has(owner) && !included.has(owner);
  return [
    ...items,
    ...variant.components
      .filter(({ name }) => needsModules(`component:${name}`))
      .map(({ name }) => component(name, true)),
    ...getGeneralInstallAssets(variant)
      .filter(
        (entry) =>
          needsModules(entry.owner) &&
          isStructureDirectory(entry, variant, projectRoot),
      )
      .map((entry) => asset(entry, true)),
  ];
}

function isStructureDirectory(
  {
    destinationPath,
    owner,
    kind,
  }: Pick<InstallAsset, 'destinationPath' | 'owner' | 'kind'>,
  variant: EmulsifyVariant,
  projectRoot: string,
): boolean {
  if (kind !== 'directory' || !owner.startsWith('directory:')) return false;
  const destination = resolve(projectRoot, destinationPath);
  return variant.structureImplementations.some(({ directory }) => {
    const root = resolve(projectRoot, directory);
    return destination === root || destination.startsWith(root + sep);
  });
}
