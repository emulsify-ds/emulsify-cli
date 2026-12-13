import type { EmulsifyVariant } from '@emulsify-cli/config';
import CliError from '../../lib/CliError.js';

type SkinConfig = NonNullable<EmulsifyVariant['skins']>;
type ThemeConfig = NonNullable<EmulsifyVariant['themes']>;
export type SkinItem = SkinConfig['items'][number];
export type ThemeItem = ThemeConfig['items'][number];

type AssetPath = { path: string; destinationPath: string };
export type DesignAsset = AssetPath & {
  kind: 'directory' | 'file';
  owner: string;
};

type DesignSelection = { skins: SkinItem[]; themes: ThemeItem[] };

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

/** Validate a list of theme names and keep the manifest's display order. */
export function selectThemeItems(
  themes: ThemeConfig,
  names: string[],
): ThemeItem[] {
  const available = themes.items.map((item) => item.name);
  const selected = new Set(names);
  const unknown = [...selected].filter((name) => !available.includes(name));
  if (unknown.length > 0) {
    throw new CliError(
      `Unknown theme ${unknown.map((name) => JSON.stringify(name)).join(', ')}. Available themes: ${available.join(', ') || 'none'}.`,
    );
  }
  return themes.items.filter((item) => selected.has(item.name));
}

export function selectVariantDesign(
  variant: EmulsifyVariant,
  { skin, themes }: { skin?: string; themes?: string } = {},
): DesignSelection & { skin: string | undefined } {
  if (skin !== undefined && !variant.skins) {
    throw new CliError(
      'This system variant does not declare skins. Remove --skin and try again.',
    );
  }
  if (themes !== undefined && !variant.themes) {
    throw new CliError(
      'This system variant does not declare themes. Remove --themes and try again.',
    );
  }

  const activeSkin = skin ?? variant.skins?.default;
  const selectedSkins =
    variant.skins && activeSkin !== undefined
      ? getSkinChain(variant.skins, activeSkin)
      : [];
  const themeOption = themes?.trim() ?? 'all';
  let selectedThemes: ThemeItem[] = [];
  if (variant.themes && themeOption !== 'none') {
    selectedThemes =
      themeOption === 'all'
        ? variant.themes.items
        : selectThemeItems(
            variant.themes,
            themeOption.split(',').map((name) => name.trim()),
          );
  }

  return { skin: activeSkin, skins: selectedSkins, themes: selectedThemes };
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

export function getThemeAssets(
  themes: ThemeConfig | undefined,
  selected: ThemeItem[],
): DesignAsset[] {
  if (!themes || selected.length === 0) return [];
  return [
    ...themes.files.map((asset) => designAsset(asset, 'theme-shared', 'file')),
    ...selected.flatMap((theme) =>
      theme.files.map((asset) =>
        designAsset(asset, `theme:${theme.name}`, 'file'),
      ),
    ),
  ];
}

export function getDesignInstallAssets(
  variant: EmulsifyVariant,
  { skins, themes }: DesignSelection,
): DesignAsset[] {
  return [
    ...skins.flatMap(getSkinAssets),
    ...getThemeAssets(variant.themes, themes),
  ];
}
