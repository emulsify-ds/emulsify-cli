import type { EmulsifyVariant } from '@emulsify-cli/config';
import { posix } from 'node:path';
import CliError from '../../lib/CliError.js';
import type { InstallLock } from '../project/installTransaction.js';
import type { DesignAsset } from './variantDesign.js';

type Extras = NonNullable<EmulsifyVariant['extras']>;
export type ExtraItem = Extras['items'][number];

export function getExtraGroups(extras: Extras) {
  return extras.groups
    .map((group) => ({
      ...group,
      items: extras.items.filter((item) => item.group === group.name),
    }))
    .filter(({ items }) => items.length);
}

export function isExtraOwner(owner: string): boolean {
  return owner.startsWith('extra:');
}

export function getExtraAssets(items: ExtraItem[]): DesignAsset[] {
  return items.flatMap(({ name, directories, files }) => {
    const owner = `extra:${name}`;
    return [
      ...(directories ?? []).map(({ path, destinationPath = path }) => ({
        path,
        destinationPath,
        kind: 'directory' as const,
        owner,
      })),
      ...(files ?? []).map(({ path, destinationPath = path }) => ({
        path,
        destinationPath,
        kind: 'file' as const,
        owner,
      })),
    ];
  });
}

// A command compares the same source and destination with every extra.
const normalizedPaths = new Map<string, string>();
function normalize(value: string): string {
  const cached = normalizedPaths.get(value);
  if (cached !== undefined) return cached;
  const key = posix
    .normalize(value)
    .replace(/\/$/, '')
    .normalize('NFC')
    .toLowerCase();
  normalizedPaths.set(value, key);
  return key;
}

export function matchesExtraAsset(
  { path, destinationPath, kind }: DesignAsset,
  destination: string,
  source?: string,
): boolean {
  function matches(declared: string, file: string): boolean {
    const root = normalize(declared);
    const key = normalize(file);
    return key === root || (kind === 'directory' && key.startsWith(`${root}/`));
  }

  return (
    matches(destinationPath, destination) ||
    (source !== undefined && matches(path, source))
  );
}

export function isLegacyExtraFile(
  assets: DesignAsset[],
  destination: string,
  { owners, source }: InstallLock['files'][string],
): boolean {
  return (
    owners.some((owner) => !isExtraOwner(owner)) &&
    assets.some((asset) => matchesExtraAsset(asset, destination, source))
  );
}

function findInstalledExtras(
  items: ExtraItem[],
  lock?: InstallLock,
): ExtraItem[] {
  if (!lock) return [];

  const owners = new Set(lock.installedOwners);
  const files = Object.entries(lock.files);
  return items.filter((item) => {
    if (owners.has(`extra:${item.name}`)) return true;
    const assets = getExtraAssets([item]);
    return files.some(
      ([path, entry]) =>
        entry.owners.includes(`extra:${item.name}`) ||
        isLegacyExtraFile(assets, path, entry),
    );
  });
}

export function selectExtras(
  extras: Extras | undefined,
  option: string | string[] | undefined,
  lock?: InstallLock,
): ExtraItem[] {
  if (option === undefined)
    return findInstalledExtras(extras?.items ?? [], lock);
  if (!extras) {
    throw new CliError(
      'This system variant does not declare extras. Remove --extras and try again.',
    );
  }

  // Only the system install flag accepts all, none and comma-separated values.
  const selection = typeof option === 'string' ? option.trim() : option;
  if (selection === 'all') return extras.items;
  if (selection === 'none') return [];

  const names = new Set(
    Array.isArray(selection)
      ? selection
      : selection.split(',').map((name) => name.trim()),
  );
  const available = new Set(
    [...extras.items, ...extras.groups].map(({ name }) => name),
  );
  const unknown = [...names].filter((name) => !available.has(name));
  if (unknown.length) {
    const hint =
      typeof option === 'string'
        ? ' Use --extras all or --extras none to select everything or nothing.'
        : '';
    throw new CliError(
      `Unknown extra or group ${unknown.map((name) => JSON.stringify(name)).join(', ')}. Available names: ${[...available].join(', ') || 'none'}.${hint}`,
    );
  }
  return extras.items.filter(
    ({ name, group }) => names.has(name) || names.has(group),
  );
}

export function getExtraSetup(extras: Extras, selected: ExtraItem[]): string[] {
  const groups = new Set(selected.map(({ group }) => group));
  return extras.groups.flatMap(({ name, setup }) =>
    setup && groups.has(name) ? [setup] : [],
  );
}
