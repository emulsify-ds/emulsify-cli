jest.mock('../../lib/log', () => jest.fn());

import type { EmulsifyVariant, Extras } from '@emulsify-cli/config';
import CliError from '../../lib/CliError.js';
import log from '../../lib/log.js';
import validateSystemConfig from './validateSystemConfig.js';

const { version: runningVersion } = jest.requireActual<
  typeof import('../../../package.json')
>('../../../package.json');
const stableVersion = runningVersion.split(/[-+]/, 1)[0];
const [major, minor, patch] = stableVersion.split('.').map(Number);
const newerVersion = `${major + 1}.0.0`;

const validSystem = {
  name: 'compound',
  homepage: 'https://example.com/compound',
  repository: 'https://github.com/emulsify-ds/compound.git',
  structure: [
    {
      name: 'base',
      description: 'Base components',
    },
  ],
  variants: [
    {
      platform: 'drupal',
      structureImplementations: [
        {
          name: 'base',
          directory: 'components/00-base',
        },
      ],
      components: [],
    },
  ],
};

describe('validateSystemConfig', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns a typed system configuration without a minimum CLI version', async () => {
    await expect(validateSystemConfig(validSystem)).resolves.toEqual({
      valid: true,
      systemConfig: validSystem,
    });
  });

  it('accepts package requirements at the system level without warnings', async () => {
    const systemConfig = {
      ...validSystem,
      requires: { '@emulsify/core': '>=5.0.0', storybook: '^9 || ^10' },
    };
    await expect(validateSystemConfig(systemConfig)).resolves.toEqual({
      valid: true,
      systemConfig,
    });
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    null,
    [],
    { '../outside': '^1' },
    { '@scope/pkg/other': '^1' },
    { 'bad name': '2' },
    { pkg: 2 },
    { pkg: '  ' },
    { pkg: 'latest' },
    { pkg: 'git+https://example.com/repo.git' },
  ])('rejects invalid system requirements %j', async (requires) => {
    await expect(
      validateSystemConfig({ ...validSystem, requires }),
    ).resolves.toMatchObject({
      valid: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          instancePath: expect.stringMatching(/^\/requires/),
        }),
      ]),
    });
  });

  describe('variant extras', () => {
    const variant: EmulsifyVariant = {
      ...validSystem.variants[0],
      platform: 'drupal',
      components: [{ name: 'cta', structure: 'base' }],
      directories: [
        { name: 'util', path: 'src/util', destinationPath: 'assets/util' },
      ],
      skins: {
        default: 'air',
        items: [
          {
            name: 'air',
            label: 'Air',
            description: 'Lightweight skin',
            path: 'src/skins/air',
            destinationPath: 'assets/skins/air',
            assets: {},
          },
        ],
      },
    };
    const group = {
      name: 'tools',
      label: 'Tools',
      setup: 'Open Storybook to use the tools.',
    };
    const item = {
      name: 'icon-browser',
      group: group.name,
      label: 'Icon Browser',
      description: 'Search icons by name.',
      dependency: ['cta'],
      directories: [
        {
          path: 'src/util/material-symbols',
          destinationPath: 'assets/util/material-symbols',
        },
      ],
      files: [{ path: 'components/00-base/cta/icons.stories.js' }],
    };
    const manifest = (extras: Extras) => ({
      ...validSystem,
      variants: [{ ...variant, extras }],
    });
    async function expectExtraError(
      extras: Extras,
      path: string,
      message: string,
    ) {
      await expect(
        validateSystemConfig(manifest(extras)),
      ).resolves.toMatchObject({
        valid: false,
        errors: expect.arrayContaining([
          expect.objectContaining({
            instancePath: `/variants/0/extras/${path}`,
            message: expect.stringContaining(message),
          }),
        ]),
      });
    }

    it('accepts nested optional assets, including shared files and default destinations', async () => {
      const system = manifest({
        groups: [group],
        items: [item, { ...item, name: 'skin-builder' }],
      });
      await expect(validateSystemConfig(system)).resolves.toEqual({
        valid: true,
        systemConfig: system,
      });
      expect(log).not.toHaveBeenCalled();
    });

    it.each([
      [[group, group], [item], 'groups/1/name', 'duplicates the name "tools"'],
      [
        [group],
        [item, item],
        'items/1/name',
        'duplicates the name "icon-browser"',
      ],
      [
        [group],
        [{ ...item, name: 'tools' }],
        'items/0/name',
        'duplicates the name "tools"',
      ],
      [
        [{ ...group, name: 'none' }],
        [item],
        'groups/0/name',
        'reserved name "none"',
      ],
      [
        [group],
        [{ ...item, name: 'all' }],
        'items/0/name',
        'reserved name "all"',
      ],
    ] as const)(
      'rejects conflicting or reserved extra names (%j, %j)',
      async (groups, items, path, message) => {
        await expectExtraError(
          { groups: [...groups], items: [...items] },
          path,
          message,
        );
      },
    );

    it.each([
      [
        { group: 'missing' },
        'items/0/group',
        'names an unknown group "missing"',
      ],
      [
        { dependency: ['cta', 'missing'] },
        'items/0/dependency/1',
        'depends on an unknown component "missing"',
      ],
      [
        { files: [], directories: [] },
        'items/0',
        'must declare at least one file or directory',
      ],
      [
        { files: [{ path: '../outside' }] },
        'items/0/files/0/path',
        'must be a relative path inside the system repository',
      ],
      [
        { files: [{ path: 'guide.md', destinationPath: '/outside' }] },
        'items/0/files/0/destinationPath',
        'must be a relative path inside the project root',
      ],
    ])(
      'reports invalid declarations for an extra (%j)',
      async (overrides, path, message) => {
        await expectExtraError(
          { groups: [group], items: [{ ...item, ...overrides }] },
          path,
          `Extra "icon-browser" ${message}`,
        );
      },
    );

    it.each([
      [{ path: './src/util/' }, 'path', 'general directory "util"'],
      [
        { path: 'tools', destinationPath: 'assets' },
        'destinationPath',
        'general directory "util"',
      ],
      [{ path: 'components/00-base' }, 'path', 'component "cta"'],
      [{ path: 'src/skins/air' }, 'path', 'skin package "air"'],
      [
        { path: 'tools', destinationPath: 'assets/skins' },
        'destinationPath',
        'skin package "air"',
      ],
    ])(
      'rejects an optional directory covering a required install directory (%j)',
      async (directory, key, covered) => {
        await expectExtraError(
          { groups: [group], items: [{ ...item, directories: [directory] }] },
          `items/0/directories/0/${key}`,
          `contains or is the ${covered}`,
        );
      },
    );
  });

  it.each<{ storybook: boolean | string[] }>([
    { storybook: true },
    { storybook: false },
    { storybook: [] },
    { storybook: ['components.json', '**/demos/**', 'unmatched/**'] },
  ])(
    'accepts structure-root settings %j without warning',
    async ({ storybook }) => {
      const [variant] = validSystem.variants;
      const system = {
        ...validSystem,
        variants: [
          {
            ...variant,
            structureImplementations: [
              { ...variant.structureImplementations[0], storybook },
            ],
          },
        ],
      };
      await expect(validateSystemConfig(system)).resolves.toEqual({
        valid: true,
        systemConfig: system,
      });
      expect(log).not.toHaveBeenCalled();
    },
  );

  it.each([
    { storybook: 'true' },
    { storybook: 1 },
    { storybook: null },
    { storybook: { enabled: true } },
    { storybook: ['**/demos/**', 42] },
  ])('names the structure root when rejecting %j', async ({ storybook }) => {
    const [variant] = validSystem.variants;
    const result = await validateSystemConfig({
      ...validSystem,
      variants: [
        {
          ...variant,
          structureImplementations: [
            ...variant.structureImplementations,
            { name: 'examples', directory: 'src/examples', storybook },
          ],
        },
      ],
    });
    expect(result).toEqual({
      valid: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          instancePath: '/variants/0/structureImplementations/1/storybook',
          message:
            'The "storybook" value for structure root "examples" must be a boolean or an array of strings.',
        }),
      ]),
    });
    expect(log).not.toHaveBeenCalled();
  });

  it('accepts unknown properties and warns once with their locations', async () => {
    const [variant] = validSystem.variants;
    const system = {
      ...validSystem,
      futureSystemSetting: true,
      variants: [
        {
          ...variant,
          futureVariantSetting: true,
          themes: {},
          structureImplementations: [
            {
              ...variant.structureImplementations[0],
              futureStructureSetting: true,
            },
          ],
          components: [
            {
              name: 'slider',
              structure: 'base',
              npmDependencies: { swiper: '^12.0.0' },
              futureComponentSetting: true,
            },
          ],
          directories: [
            {
              name: 'fonts',
              path: 'fonts',
              destinationPath: 'assets/fonts',
              futureDirectorySetting: true,
            },
          ],
          files: [
            {
              name: 'config',
              path: 'config.json',
              destinationPath: 'assets/config.json',
              futureFileSetting: true,
            },
          ],
        },
      ],
    };

    await expect(validateSystemConfig(system)).resolves.toEqual({
      valid: true,
      systemConfig: system,
    });

    expect(log).toHaveBeenCalledTimes(1);
    const [[level, warning]] = jest.mocked(log).mock.calls;
    expect(level).toBe('warn');
    for (const detail of [
      'system: futureSystemSetting',
      'variant[0] ("drupal"): futureVariantSetting, themes',
      'structure implementation "base": futureStructureSetting',
      'component "slider": futureComponentSetting',
      'directory "fonts": futureDirectorySetting',
      'file "config": futureFileSetting',
      'npm i -g @emulsify/cli@latest',
    ]) {
      expect(warning).toContain(detail);
    }
    expect(warning).not.toContain('npmDependencies');
  });

  it('still rejects malformed component fields alongside unknown properties', async () => {
    const result = await validateSystemConfig({
      ...validSystem,
      variants: [
        {
          ...validSystem.variants[0],
          components: [
            { name: 'slider', structure: 42, futureComponentSetting: true },
          ],
        },
      ],
    });

    expect(result).toEqual({
      valid: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          instancePath: '/variants/0/components/0/structure',
          keyword: 'type',
          params: { type: 'string' },
        }),
      ]),
    });
    expect(log).not.toHaveBeenCalled();
  });

  it('still validates the values of declared npm dependencies', async () => {
    const result = await validateSystemConfig({
      ...validSystem,
      variants: [
        {
          ...validSystem.variants[0],
          components: [
            {
              name: 'slider',
              structure: 'base',
              npmDependencies: { swiper: 12 },
            },
          ],
        },
      ],
    });

    expect(result).toEqual({
      valid: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          instancePath: '/variants/0/components/0/npmDependencies/swiper',
          keyword: 'type',
        }),
      ]),
    });
  });

  it.each([
    newerVersion,
    `${major}.${minor + 10}.0`,
    `${major}.${minor}.${patch + 1}-beta.1`,
  ])(
    'reports an actionable CliError for minimum CLI version %s',
    async (minimumCliVersion) => {
      const validation = validateSystemConfig({
        ...validSystem,
        minimumCliVersion,
      });

      await expect(validation).rejects.toBeInstanceOf(CliError);
      await expect(validation).rejects.toThrow(
        `The "compound" system requires Emulsify CLI ${minimumCliVersion} or newer. You are running ${runningVersion}. Upgrade with: npm i -g @emulsify/cli@latest`,
      );
    },
  );

  it.each(['1.0.0', stableVersion, `${stableVersion}-beta.1`])(
    'accepts the minimum CLI version %s',
    async (minimumCliVersion) => {
      const systemConfig = { ...validSystem, minimumCliVersion };

      await expect(validateSystemConfig(systemConfig)).resolves.toEqual({
        valid: true,
        systemConfig,
      });
    },
  );

  it('accepts a CLI prerelease with the required major, minor, and patch versions', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../../../package.json', () => ({
        version: `${newerVersion}-beta.1`,
      }));
      try {
        const { default: validateConfig } =
          await import('./validateSystemConfig.js');
        const systemConfig = {
          ...validSystem,
          minimumCliVersion: newerVersion,
        };

        await expect(validateConfig(systemConfig)).resolves.toEqual({
          valid: true,
          systemConfig,
        });
      } finally {
        jest.dontMock('../../../package.json');
      }
    });
  });

  it.each(['^2.5.0', '2.5', 2.5])(
    'rejects an invalid minimum CLI version %j',
    async (minimumCliVersion) => {
      await expect(
        validateSystemConfig({ ...validSystem, minimumCliVersion }),
      ).resolves.toEqual({
        valid: false,
        errors: expect.arrayContaining([
          expect.objectContaining({ instancePath: '/minimumCliVersion' }),
        ]),
      });
    },
  );

  it('returns Ajv errors when validation fails', async () => {
    const result = await validateSystemConfig({
      ...validSystem,
      homepage: 'not-a-uri',
    });

    expect(result).toEqual({
      valid: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          instancePath: '/homepage',
          keyword: 'format',
        }),
      ]),
    });
  });

  it('rejects variants that omit required components', async () => {
    const [{ components: _components, ...variant }] = validSystem.variants;
    const result = await validateSystemConfig({
      ...validSystem,
      variants: [variant],
    });

    expect(result).toEqual({
      valid: false,
      errors: expect.arrayContaining([
        expect.objectContaining({
          instancePath: '/variants/0',
          keyword: 'required',
          params: { missingProperty: 'components' },
        }),
      ]),
    });
  });
});
