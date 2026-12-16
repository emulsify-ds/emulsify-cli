import type { EmulsifyVariant } from '@emulsify-cli/config';
import validateSystemConfig from './validateSystemConfig.js';
import {
  getDesignInstallAssets,
  getSkinChain,
  getColorwayAssets,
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
const colorway = (name: string) => ({
  name,
  label: name,
  description: `The ${name} colorway`,
  files: [asset(`colors/${name}.json`)],
});
const skins = {
  default: 'classic',
  items: [skin('classic'), skin('air', 'classic'), skin('glass', 'air')],
};
const colorways = {
  files: [asset('./colors/palette.json', 'colors/palette.json')],
  items: [colorway('light'), colorway('dark')],
  rebuild: 'npm run tokens:build',
};
const base: EmulsifyVariant = {
  platform: 'none',
  structureImplementations: [],
  components: [],
};
const variant: EmulsifyVariant = { ...base, skins, colorways };
const manifest = (value: EmulsifyVariant) => ({
  name: 'test-system',
  homepage: 'https://example.com',
  repository: 'https://example.com/test-system.git',
  structure: [],
  variants: [value],
});

describe('variant design selection', () => {
  it('uses the default skin and every colorway when no flags are provided', () => {
    expect(selectVariantDesign(variant)).toEqual({
      skin: 'classic',
      skins: [skins.items[0]],
      colorways: colorways.items,
    });
  });

  it('returns the full inheritance chain before the selected skin', () => {
    expect(getSkinChain(skins, 'glass')).toEqual(skins.items);
    expect(
      selectVariantDesign(variant, { skin: 'glass', colorways: 'dark' }),
    ).toEqual({
      skin: 'glass',
      skins: skins.items,
      colorways: [colorways.items[1]],
    });
  });

  it('returns colorway selections in manifest order without duplicates', () => {
    expect(
      selectVariantDesign(variant, { colorways: ' dark ,light,dark ' })
        .colorways,
    ).toEqual(colorways.items);
  });

  it('adds no skin assets or shared colorway files when both selections are none', () => {
    const selection = selectVariantDesign(variant, {
      skin: 'none',
      colorways: 'none',
    });
    expect(selection).toEqual({ skin: 'none', skins: [], colorways: [] });
    expect(getDesignInstallAssets(variant, selection)).toEqual([]);
  });

  it('leaves the active skin undefined on a system with no skin configuration', () => {
    expect(selectVariantDesign(base)).toEqual({
      skin: undefined,
      skins: [],
      colorways: [],
    });
    expect(getColorwayAssets(undefined, colorways.items)).toEqual([]);
  });

  it.each([
    [{ skin: 'none' }, 'does not declare skins'],
    [{ colorways: 'all' }, 'does not declare colorways'],
  ])(
    'rejects explicit options on an undeclared variant (%j)',
    (options, message) => {
      expect(() => selectVariantDesign(base, options)).toThrow(message);
    },
  );

  it.each([
    [{ skin: 'missing' }, 'Unknown skin "missing".'],
    [{ colorways: 'light,missing' }, 'Unknown colorway "missing".'],
    [{ colorways: 'light,none' }, 'Unknown colorway "none".'],
    [{ colorways: '' }, 'Unknown colorway "".'],
  ])('identifies invalid selections (%j)', (options, message) => {
    expect(() => selectVariantDesign(variant, options)).toThrow(message);
  });

  it('maps package, asset and shared files to install plan owners', () => {
    const selection = selectVariantDesign(variant, {
      skin: 'air',
      colorways: 'dark',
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
      { ...colorways.files[0], kind: 'file', owner: 'colorway-shared' },
      { ...colorways.items[1].files[0], kind: 'file', owner: 'colorway:dark' },
    ]);
  });
});

describe('variant design validation', () => {
  it('validates a system manifest that declares skins and colorways', async () => {
    const input = manifest(variant);
    await expect(validateSystemConfig(input)).resolves.toEqual({
      valid: true,
      systemConfig: input,
    });
  });

  it('accepts a single skin module directory name', async () => {
    const input = manifest({
      ...variant,
      skins: { ...skins, moduleDirectory: '_skin-modules' },
    });
    await expect(validateSystemConfig(input)).resolves.toEqual({
      valid: true,
      systemConfig: input,
    });
  });

  it.each([
    '../skins',
    'skins/nested',
    'skins\\nested',
    'C:skins',
    '.',
    'skins.',
    'skins ',
    '.GiT',
    'aux.scss',
    'COM¹',
  ])('rejects unsafe skin module directory %j', async (moduleDirectory) => {
    await expect(
      validateSystemConfig(
        manifest({ ...variant, skins: { ...skins, moduleDirectory } }),
      ),
    ).resolves.toMatchObject({
      valid: false,
      errors: [
        expect.objectContaining({
          instancePath: '/variants/0/skins/moduleDirectory',
          message: expect.stringContaining('single portable directory name'),
        }),
      ],
    });
  });

  it.each([
    ['nested/classic', 'single portable directory name'],
    ['classic.', 'single portable directory name'],
    ['LPT9.json', 'single portable directory name'],
    ['\ud800', 'single portable directory name'],
    ['Classic', 'duplicates the name'],
  ])(
    'requires a safe and distinct skin name for modules (%j)',
    async (name, message) => {
      const extra = { ...skin(name), ...asset('designs/extra') };
      const input = { ...skins, items: [...skins.items, extra] };
      await expect(
        validateSystemConfig(manifest({ ...variant, skins: input })),
      ).resolves.toMatchObject({ valid: true });
      await expect(
        validateSystemConfig(
          manifest({
            ...variant,
            skins: { ...input, moduleDirectory: 'skins' },
          }),
        ),
      ).resolves.toMatchObject({
        valid: false,
        errors: [
          expect.objectContaining({
            instancePath: '/variants/0/skins/items/3/name',
            message: expect.stringContaining(message),
          }),
        ],
      });
    },
  );

  it('accepts a legacy themes manifest and uses canonical install owners', async () => {
    const legacy = { ...base, themes: colorways };
    const input = manifest(legacy);
    await expect(validateSystemConfig(input)).resolves.toEqual({
      valid: true,
      systemConfig: input,
    });
    const selection = selectVariantDesign(legacy, { colorways: 'dark' });
    expect(getDesignInstallAssets(legacy, selection)).toEqual([
      { ...colorways.files[0], kind: 'file', owner: 'colorway-shared' },
      { ...colorways.items[1].files[0], kind: 'file', owner: 'colorway:dark' },
    ]);
  });

  it('reports a variant declaring both colorways and legacy themes', async () => {
    await expect(
      validateSystemConfig(manifest({ ...variant, themes: colorways })),
    ).resolves.toMatchObject({
      valid: false,
      errors: [
        expect.objectContaining({
          instancePath: '/variants/0/colorways',
          message: expect.stringContaining(
            'cannot declare both colorways and legacy themes',
          ),
        }),
      ],
    });
  });

  it('validates and retains an explicit legacy destination on a colorway file', async () => {
    const p = asset('colors/palette.json');
    function migrated(legacyDestinationPath: string) {
      return {
        ...variant,
        colorways: {
          ...colorways,
          files: [{ ...p, legacyDestinationPath }],
        },
      };
    }

    const input = migrated('old-colors/palette.json');
    await expect(validateSystemConfig(manifest(input))).resolves.toMatchObject({
      valid: true,
    });
    expect(
      getDesignInstallAssets(input, selectVariantDesign(input)),
    ).toContainEqual({
      ...p,
      kind: 'file',
      owner: 'colorway-shared',
      legacyDestinationPath: 'old-colors/palette.json',
    });
    await expect(
      validateSystemConfig(manifest(migrated('../other/palette.json'))),
    ).resolves.toMatchObject({
      valid: false,
      errors: [
        expect.objectContaining({
          instancePath: '/variants/0/colorways/files/0/legacyDestinationPath',
          message: expect.stringContaining('inside the project root'),
        }),
      ],
    });
  });

  it.each([
    ['colors/./palette.json', 'colors/light.json'],
    ['old/palette.json', 'old/palette.json'],
  ])(
    'rejects conflicting migration source %s or %s',
    async (sharedPath, itemPath) => {
      const result = await validateSystemConfig(
        manifest({
          ...variant,
          colorways: {
            ...colorways,
            files: [
              { ...colorways.files[0], legacyDestinationPath: sharedPath },
            ],
            items: [
              {
                ...colorways.items[0],
                files: [
                  {
                    ...colorways.items[0].files[0],
                    legacyDestinationPath: itemPath,
                  },
                ],
              },
            ],
          },
        }),
      );
      expect(result).toMatchObject({
        valid: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            instancePath:
              '/variants/0/colorways/items/0/files/0/legacyDestinationPath',
            message: expect.stringContaining(
              'conflicting colorway migration paths',
            ),
          }),
        ]),
      });
    },
  );

  it('requires both a colorway file source and destination', async () => {
    const input = manifest(variant);
    await expect(
      validateSystemConfig({
        ...input,
        variants: [
          {
            ...variant,
            colorways: {
              ...colorways,
              files: [{ path: 'colors/palette.json' }],
            },
          },
        ],
      }),
    ).resolves.toMatchObject({
      valid: false,
      errors: [
        expect.objectContaining({
          instancePath: '/variants/0/colorways/files/0',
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
    'rejects duplicate or reserved colorway names (%s)',
    async (name, message) => {
      await expect(
        validateSystemConfig(
          manifest({
            ...variant,
            colorways: {
              ...colorways,
              items: [...colorways.items, colorway(name)],
            },
          }),
        ),
      ).resolves.toMatchObject({
        valid: false,
        errors: [
          expect.objectContaining({
            instancePath: '/variants/0/colorways/items/2/name',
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
      colorways: {
        ...colorways,
        files: [asset('C:/elsewhere', 'colors/path')],
        items: [
          {
            ...colorway('light'),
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
          instancePath: '/variants/0/colorways/files/0/path',
        }),
        expect.objectContaining({
          instancePath: '/variants/0/colorways/items/0/files/0/destinationPath',
        }),
      ],
    });
  });
});
