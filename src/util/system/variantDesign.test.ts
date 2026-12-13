import type { EmulsifyVariant } from '@emulsify-cli/config';
import validateSystemConfig from './validateSystemConfig.js';
import {
  getDesignInstallAssets,
  getSkinChain,
  getThemeAssets,
  selectVariantDesign,
} from './variantDesign.js';

const asset = (path: string, destinationPath = path) => ({
  path,
  destinationPath,
});
const skin = (name: string, parent?: string) => ({
  name,
  label: name,
  description: `The ${name} skin`,
  ...asset(`designs/${name}`, `src/designs/${name}`),
  extends: parent,
  assets: {
    directories: [asset('assets/fonts')],
    files: [asset(`logos/${name}.svg`, `assets/${name}.svg`)],
  },
});
const theme = (name: string) => ({
  name,
  label: name,
  description: `The ${name} theme`,
  files: [asset(`colors/${name}.json`)],
});
const skins = {
  default: 'classic',
  items: [skin('classic'), skin('air', 'classic'), skin('glass', 'air')],
};
const themes = {
  files: [asset('./colors/palette.json', 'colors/palette.json')],
  items: [theme('light'), theme('dark')],
  rebuild: 'npm run tokens:build',
};
const base: EmulsifyVariant = {
  platform: 'none',
  structureImplementations: [],
  components: [],
};
const variant: EmulsifyVariant = { ...base, skins, themes };
const manifest = (value: EmulsifyVariant) => ({
  name: 'test-system',
  homepage: 'https://example.com',
  repository: 'https://example.com/test-system.git',
  structure: [],
  variants: [value],
});

describe('variant design selection', () => {
  it('uses the default skin and every theme when no flags are provided', () => {
    expect(selectVariantDesign(variant)).toEqual({
      skin: 'classic',
      skins: [skins.items[0]],
      themes: themes.items,
    });
  });

  it('returns the full inheritance chain before the selected skin', () => {
    expect(getSkinChain(skins, 'glass')).toEqual(skins.items);
    expect(
      selectVariantDesign(variant, { skin: 'glass', themes: 'dark' }),
    ).toEqual({
      skin: 'glass',
      skins: skins.items,
      themes: [themes.items[1]],
    });
  });

  it('returns theme selections in manifest order without duplicates', () => {
    expect(
      selectVariantDesign(variant, { themes: ' dark ,light,dark ' }).themes,
    ).toEqual(themes.items);
  });

  it('adds no skin assets or shared theme files when both selections are none', () => {
    const selection = selectVariantDesign(variant, {
      skin: 'none',
      themes: 'none',
    });
    expect(selection).toEqual({ skin: 'none', skins: [], themes: [] });
    expect(getDesignInstallAssets(variant, selection)).toEqual([]);
  });

  it('leaves the active skin undefined on a system with no skin configuration', () => {
    expect(selectVariantDesign(base)).toEqual({
      skin: undefined,
      skins: [],
      themes: [],
    });
    expect(getThemeAssets(undefined, themes.items)).toEqual([]);
  });

  it.each([
    [{ skin: 'none' }, 'does not declare skins'],
    [{ themes: 'all' }, 'does not declare themes'],
  ])(
    'rejects explicit options on an undeclared variant (%j)',
    (options, message) => {
      expect(() => selectVariantDesign(base, options)).toThrow(message);
    },
  );

  it.each([
    [{ skin: 'missing' }, 'Unknown skin "missing".'],
    [{ themes: 'light,missing' }, 'Unknown theme "missing".'],
    [{ themes: 'light,none' }, 'Unknown theme "none".'],
    [{ themes: '' }, 'Unknown theme "".'],
  ])('identifies invalid selections (%j)', (options, message) => {
    expect(() => selectVariantDesign(variant, options)).toThrow(message);
  });

  it('maps package, asset and shared files to install plan owners', () => {
    const selection = selectVariantDesign(variant, {
      skin: 'air',
      themes: 'dark',
    });
    expect(getDesignInstallAssets(variant, selection)).toEqual([
      {
        ...asset('designs/classic', 'src/designs/classic'),
        kind: 'directory',
        owner: 'skin:classic',
      },
      { ...asset('assets/fonts'), kind: 'directory', owner: 'skin:classic' },
      {
        ...asset('logos/classic.svg', 'assets/classic.svg'),
        kind: 'file',
        owner: 'skin:classic',
      },
      {
        ...asset('designs/air', 'src/designs/air'),
        kind: 'directory',
        owner: 'skin:air',
      },
      { ...asset('assets/fonts'), kind: 'directory', owner: 'skin:air' },
      {
        ...asset('logos/air.svg', 'assets/air.svg'),
        kind: 'file',
        owner: 'skin:air',
      },
      { ...themes.files[0], kind: 'file', owner: 'theme-shared' },
      { ...themes.items[1].files[0], kind: 'file', owner: 'theme:dark' },
    ]);
  });
});

describe('variant design validation', () => {
  it('validates a system manifest that declares skins and themes', async () => {
    const input = manifest(variant);
    await expect(validateSystemConfig(input)).resolves.toEqual({
      valid: true,
      systemConfig: input,
    });
  });

  it('requires both a theme file source and destination', async () => {
    const input = manifest(variant);
    await expect(
      validateSystemConfig({
        ...input,
        variants: [
          {
            ...variant,
            themes: { ...themes, files: [{ path: 'colors/palette.json' }] },
          },
        ],
      }),
    ).resolves.toMatchObject({
      valid: false,
      errors: [
        expect.objectContaining({
          instancePath: '/variants/0/themes/files/0',
          keyword: 'required',
          params: { missingProperty: 'destinationPath' },
        }),
        expect.objectContaining({ keyword: 'anyOf' }),
      ],
    });
  });

  it.each([
    [
      { ...skins, default: 'missing' },
      '/skins/default',
      'unknown skin "missing"',
    ],
    [
      { ...skins, items: [...skins.items, skin('air')] },
      '/skins/items/3/name',
      'duplicates the name "air"',
    ],
    [
      { ...skins, items: [...skins.items, skin('none')] },
      '/skins/items/3/name',
      'reserved name "none"',
    ],
    [
      { ...skins, items: [...skins.items, skin('unknown-parent', 'missing')] },
      '/skins/items/3/extends',
      'extends unknown skin "missing"',
    ],
    [
      { ...skins, items: [skin('classic', 'air'), skin('air', 'classic')] },
      '/skins/items/0/extends',
      'cycle: classic → air → classic',
    ],
    [
      { ...skins, items: [skin('classic', 'classic')] },
      '/skins/items/0/extends',
      'cycle: classic → classic',
    ],
  ])(
    'reports invalid skin relationships (%j)',
    async (value, path, message) => {
      await expect(
        validateSystemConfig(manifest({ ...variant, skins: value })),
      ).resolves.toMatchObject({
        valid: false,
        errors: [
          expect.objectContaining({
            instancePath: `/variants/0${path}`,
            message: expect.stringContaining(message),
          }),
        ],
      });
    },
  );

  it.each([
    ['dark', 'duplicates the name "dark"'],
    ['all', 'reserved name "all"'],
    ['none', 'reserved name "none"'],
  ])(
    'rejects duplicate or reserved theme names (%s)',
    async (name, message) => {
      await expect(
        validateSystemConfig(
          manifest({
            ...variant,
            themes: { ...themes, items: [...themes.items, theme(name)] },
          }),
        ),
      ).resolves.toMatchObject({
        valid: false,
        errors: [
          expect.objectContaining({
            instancePath: '/variants/0/themes/items/2/name',
            message: expect.stringContaining(message),
          }),
        ],
      });
    },
  );

  it('identifies each unsafe source or destination in nested assets', async () => {
    const classic = {
      ...skin('classic'),
      assets: {
        directories: [asset('../../elsewhere', 'assets')],
        files: [asset('safe/file', 'protected/../../other')],
      },
    };
    const selections = {
      ...variant,
      skins: { default: 'classic', items: [classic] },
      themes: {
        ...themes,
        files: [asset('C:/elsewhere', 'colors/path')],
        items: [
          {
            ...theme('light'),
            files: [asset('colors/light.json', '/project-root')],
          },
        ],
      },
    };
    await expect(
      validateSystemConfig(manifest(selections)),
    ).resolves.toMatchObject({
      valid: false,
      errors: [
        expect.objectContaining({
          instancePath: '/variants/0/skins/items/0/assets/directories/0/path',
          message: expect.stringContaining('inside the system repository'),
        }),
        expect.objectContaining({
          instancePath:
            '/variants/0/skins/items/0/assets/files/0/destinationPath',
          message: expect.stringContaining('inside the project root'),
        }),
        expect.objectContaining({
          instancePath: '/variants/0/themes/files/0/path',
        }),
        expect.objectContaining({
          instancePath: '/variants/0/themes/items/0/files/0/destinationPath',
        }),
      ],
    });
  });
});
