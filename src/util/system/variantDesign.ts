import type { EmulsifyVariant } from '@emulsify-cli/config';
import CliError from '../../lib/CliError.js';

type SkinConfig = NonNullable<EmulsifyVariant['skins']>;
type ColorwayConfig = NonNullable<EmulsifyVariant['colorways']>;
export type SkinItem = SkinConfig['items'][number];
export type ColorwayItem = ColorwayConfig['items'][number];

type AssetPath = {
  path: string;
  destinationPath: string;
  legacyDestinationPath?: string;
};
export type DesignAsset = AssetPath & {
  kind: 'directory' | 'file';
  owner: string;
};

type DesignSelection = { skins: SkinItem[]; colorways: ColorwayItem[] };

export function getVariantColorways(
  variant: EmulsifyVariant,
): ColorwayConfig | undefined {
  return variant.colorways ?? variant.themes;
}

/** Get the selected skin and its ancestors, with the oldest ancestor first. */
export function getSkinChain(skins: SkinConfig, name: string): SkinItem[] {
  if (name === 'none') return [];

  const items = new Map(skins.items.map((item) => [item.name, item]));
  if (!items.has(name)) {
    throw new CliError(
      `Unknown skin "${name}". Choose ${skins.items.map((item) => item.name).join(', ')} or none.`,
    );
  }

  const chain = new Map<string, SkinItem>();
  let current: string | undefined = name;
  while (current !== undefined) {
    if (chain.has(current)) {
      throw new CliError(
        `Skin inheritance has a cycle: ${[...chain.keys(), current].join(' → ')}.`,
      );
    }
    const item = items.get(current);
    if (!item) {
      throw new CliError(
        `Skin "${[...chain.keys()].at(-1)}" extends unknown skin "${current}".`,
      );
    }
    chain.set(current, item);
    current = item.extends;
  }
  return [...chain.values()].reverse();
}

/** Validate a list of colorway names and keep the manifest's display order. */
export function selectColorways(
  colorways: ColorwayConfig,
  names: string[],
): ColorwayItem[] {
  const available = colorways.items.map((item) => item.name);
  const selected = new Set(names);
  const unknown = [...selected].filter((name) => !available.includes(name));
  if (unknown.length > 0) {
    throw new CliError(
      `Unknown colorway ${unknown.map((name) => JSON.stringify(name)).join(', ')}. Available colorways: ${available.join(', ') || 'none'}.`,
    );
  }
  return colorways.items.filter((item) => selected.has(item.name));
}

export function selectVariantDesign(
  variant: EmulsifyVariant,
  { skin, colorways }: { skin?: string; colorways?: string } = {},
): DesignSelection & { skin: string | undefined } {
  if (skin !== undefined && !variant.skins) {
    throw new CliError(
      'This system variant does not declare skins. Remove --skin and try again.',
    );
  }
  const available = getVariantColorways(variant);
  if (colorways !== undefined && !available) {
    throw new CliError(
      'This system variant does not declare colorways. Remove --colorways or its legacy alias --themes and try again.',
    );
  }

  const activeSkin = skin ?? variant.skins?.default;
  const selectedSkins =
    variant.skins && activeSkin !== undefined
      ? getSkinChain(variant.skins, activeSkin)
      : [];
  const colorwayOption = colorways?.trim() ?? 'all';
  let selectedColorways: ColorwayItem[] = [];
  if (available && colorwayOption !== 'none') {
    selectedColorways =
      colorwayOption === 'all'
        ? available.items
        : selectColorways(
            available,
            colorwayOption.split(',').map((name) => name.trim()),
          );
  }

  return {
    skin: activeSkin,
    skins: selectedSkins,
    colorways: selectedColorways,
  };
}

function designAsset(
  { path, destinationPath }: AssetPath,
  owner: string,
  kind: DesignAsset['kind'],
): DesignAsset {
  return { path, destinationPath, owner, kind };
}

export function getSkinAssets(skin: SkinItem): DesignAsset[] {
  const owner = `skin:${skin.name}`;
  return [
    designAsset(skin, owner, 'directory'),
    ...(skin.assets.directories ?? []).map((asset) =>
      designAsset(asset, owner, 'directory'),
    ),
    ...(skin.assets.files ?? []).map((asset) =>
      designAsset(asset, owner, 'file'),
    ),
  ];
}

export function getColorwayAssets(
  colorways: ColorwayConfig | undefined,
  selected: ColorwayItem[],
): DesignAsset[] {
  if (!colorways || selected.length === 0) return [];
  const file = (asset: AssetPath, owner: string): DesignAsset => ({
    ...designAsset(asset, owner, 'file'),
    ...(asset.legacyDestinationPath !== undefined && {
      legacyDestinationPath: asset.legacyDestinationPath,
    }),
  });
  return [
    ...colorways.files.map((asset) => file(asset, 'colorway-shared')),
    ...selected.flatMap(({ name, files }) =>
      files.map((asset) => file(asset, `colorway:${name}`)),
    ),
  ];
}

export function getDesignInstallAssets(
  variant: EmulsifyVariant,
  { skins, colorways }: DesignSelection,
): DesignAsset[] {
  return [
    ...skins.flatMap(getSkinAssets),
    ...getColorwayAssets(getVariantColorways(variant), colorways),
  ];
}
