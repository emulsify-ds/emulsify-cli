import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../../dist/index.js', import.meta.url));
export const rebuild = 'Run npm run tokens:build to rebuild theme tokens.';
let fixtures;
let environment;
let repository;

function git(source, ...args) {
  return execFileSync('git', args, {
    cwd: source,
    stdio: 'pipe',
    env: environment,
  });
}

function commitFixture(source, message) {
  git(source, 'add', '.');
  git(
    source,
    '-c',
    'user.email=e2e@example.test',
    '-c',
    'user.name=Emulsify E2E',
    'commit',
    '-m',
    message,
  );
}

export function put(root, path, contents) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

export function read(root, path) {
  return readFileSync(join(root, path), 'utf8');
}

export function run(root, args, expectedStatus = 0) {
  const { status, stdout, stderr, error } = spawnSync(
    process.execPath,
    [cli, ...args],
    {
      cwd: root,
      encoding: 'utf8',
      env: environment,
      timeout: 15_000,
      windowsHide: true,
    },
  );
  if (error) throw error;
  const result = stdout + stderr;
  assert.equal(status, expectedStatus, `${args.join(' ')}\n${result}`);
  return result;
}

function file(path, destinationPath) {
  return { path, destinationPath };
}

function skin(name, extra = {}) {
  return {
    name,
    label: name.toUpperCase(),
    description: `The ${name} skin.`,
    ...file(`skin-packages/${name}`, `design/skins/${name}`),
    assets: {},
    ...extra,
  };
}

function theme(name) {
  return {
    name,
    label: name.toUpperCase(),
    description: `The ${name} theme.`,
    files: [
      file(`roles/${name}.tokens.json`, `design/themes/${name}.tokens.json`),
    ],
  };
}

before(() => {
  fixtures = mkdtempSync(join(tmpdir(), 'emulsify-cli-design-'));
  const home = join(fixtures, 'home');
  mkdirSync(home);
  environment = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    NO_COLOR: '1',
  };
  delete environment.FORCE_COLOR;

  const source = join(fixtures, 'design-system.git');
  const fonts = { directories: [file('assets/shared', 'assets/fonts/shared')] };
  const variant = {
    platform: 'none',
    structureImplementations: [{ name: 'components', directory: 'components' }],
    components: [],
    files: [
      {
        name: 'base-settings',
        ...file('base/config.scss', 'design/base/_config.scss'),
      },
    ],
    skins: {
      default: 'linen',
      items: [
        skin('linen', { assets: fonts }),
        skin('silk', { extends: 'linen' }),
        skin('velvet', { assets: fonts }),
      ],
    },
    themes: {
      files: [
        file('roles/palette.tokens.json', 'design/themes/palette.tokens.json'),
        file('roles/themes.json', 'design/themes/themes.json'),
      ],
      items: [theme('dawn'), theme('dusk')],
      rebuild,
    },
  };
  put(
    source,
    'system.emulsify.json',
    JSON.stringify({
      name: 'design-system',
      homepage: 'https://example.test/design-system',
      repository: 'https://example.test/design-system.git',
      structure: [{ name: 'components', description: 'Fixture components' }],
      variants: [
        variant,
        {
          platform: 'drupal',
          structureImplementations: variant.structureImplementations,
          components: [],
        },
      ],
    }),
  );
  put(source, '.gitattributes', '* text eol=lf\n');
  for (const item of variant.skins.items) {
    put(
      source,
      `${item.path}/skin.json`,
      JSON.stringify({ name: item.name, extends: item.extends }),
    );
  }
  put(source, 'base/config.scss', '$layers: true !default;\n');
  put(source, 'assets/shared/sample.txt', 'shared font\n');
  put(source, 'roles/palette.tokens.json', 'palette\n');
  put(
    source,
    'roles/themes.json',
    '{"themes":["dawn","dusk"],"defaultTheme":"dawn"}\n',
  );
  put(source, 'roles/dawn.tokens.json', 'dawn\n');
  put(source, 'roles/dusk.tokens.json', 'dusk\n');

  git(source, 'init', '--initial-branch=main');
  commitFixture(source, 'test: add design fixture');

  git(source, 'checkout', '-b', 'colorways');
  const system = JSON.parse(read(source, 'system.emulsify.json'));
  const { themes, ...canonicalVariant } = system.variants[0];
  function migrate({ path, destinationPath }) {
    const next = destinationPath
      .replace('design/themes/', 'design/colorways/')
      .replace('/themes.json', '/colorways.json');
    const contents = path.endsWith('/themes.json')
      ? '{"colorways":["dawn","dusk"],"defaultColorway":"dawn"}\n'
      : read(source, path);
    put(source, next, contents);
    rmSync(join(source, path));
    return {
      path: next,
      destinationPath: next,
      legacyDestinationPath: destinationPath,
    };
  }
  system.variants[0] = {
    ...canonicalVariant,
    colorways: {
      files: themes.files.map(migrate),
      items: themes.items.map((item) => ({
        ...item,
        files: item.files.map(migrate),
      })),
      rebuild: 'Run npm run tokens:build to rebuild colorway tokens.',
    },
  };
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: move fixture to colorways');
  repository = pathToFileURL(source).href;
});

export function addStorybookStructureCheckouts(globs, upgradedGlobs) {
  const source = fileURLToPath(repository);
  git(source, 'checkout', '-b', 'storybook-structures', 'main');
  const system = JSON.parse(read(source, 'system.emulsify.json'));
  const [variant] = system.variants;
  system.structure.push({
    name: 'examples',
    description: 'Storybook examples',
  });
  variant.structureImplementations = [
    { name: 'components', directory: './src/components/', storybook: globs },
    { name: 'examples', directory: './src/storybook/', storybook: true },
  ];
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: declare Storybook structure roots');

  git(source, 'checkout', '-b', 'storybook-structures-upgrade');
  variant.structureImplementations[0].storybook = upgradedGlobs;
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: revise Storybook structure globs');
}

export function addSkinModuleCheckouts() {
  const source = fileURLToPath(repository);
  git(source, 'checkout', '-b', 'legacy-skin-modules', 'main');
  const system = JSON.parse(read(source, 'system.emulsify.json'));
  const [variant] = system.variants;
  const structures = ['components', 'layout', 'base'];
  system.structure = structures.map((name) => ({
    name,
    description: `Fixture ${name}`,
  }));
  variant.structureImplementations = structures.map((name) => ({
    name,
    directory: `src/${name}`,
  }));
  variant.directories = ['layout', 'base'].map((name) => ({
    name,
    ...file(`src/${name}`, `src/${name}`),
  }));
  variant.components = [
    { name: 'accordion', structure: 'components', required: true },
    { name: 'accordion/item', structure: 'components' },
    { name: 'slider', structure: 'components' },
  ];
  const slots = [
    'components/accordion/_accordion-skin.scss',
    'components/accordion/item/_item-skin.scss',
    'components/slider/_slider-skin.scss',
    'layout/container/_container-skin.scss',
    'base/_base-skin.scss',
  ];
  for (const slot of slots) {
    const url = slot.replace('/_', '/').replace(/\.scss$/, '');
    put(source, `src/${slot}`, `@forward 'emulsify-skin:${url}';\n`);
  }
  put(
    source,
    'src/components/accordion/accordion.twig',
    '<details></details>\n',
  );
  put(source, 'src/components/slider/slider.twig', '<div></div>\n');

  for (const item of variant.skins.items) {
    item.path = item.destinationPath = `src/skins/${item.name}`;
    put(
      source,
      `${item.path}/skin.json`,
      JSON.stringify({
        name: item.name,
        extends: item.extends,
      }),
    );
    put(
      source,
      `${item.path}/lib/_settings.scss`,
      `// ${item.name} settings\n`,
    );
    put(source, `${item.path}/tokens/settings.tokens.json`, '{}\n');
    for (const slot of slots) {
      put(source, `${item.path}/${slot}`, `// ${item.name} ${slot}\n`);
    }
  }
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: add legacy skin package modules');

  git(source, 'checkout', '-b', 'beside-skin-modules');
  variant.skins.moduleDirectory = 'skins';
  for (const { name, path } of variant.skins.items) {
    for (const slot of slots) {
      const target = `src/${posix.dirname(slot)}/skins/${name}/${posix.basename(slot)}`;
      put(source, target, read(source, `${path}/${slot}`));
      rmSync(join(source, path, slot));
    }
  }
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: move fixture modules beside slots');
}

export function addExtraCheckouts() {
  const source = fileURLToPath(repository);
  git(source, 'checkout', '-b', 'before-extras', 'colorways');
  const system = JSON.parse(read(source, 'system.emulsify.json'));
  const [variant] = system.variants;
  variant.structureImplementations[0].directory = 'src/components';
  variant.directories = [{ name: 'base', ...file('src/base', 'src/base') }];
  variant.skins.moduleDirectory = 'skins';
  variant.components = [
    { name: 'card', structure: 'components', required: true },
    { name: 'carousel', structure: 'components', dependency: ['frame'] },
    {
      name: 'frame',
      structure: 'components',
      npmDependencies: { 'extra-fixture-package': '^1.2.3' },
    },
  ];
  for (const [path, contents] of Object.entries({
    'src/base/always.txt': 'essential asset\n',
    'src/base/tools/first/index.js': 'first builder\n',
    'src/base/tools/second.stories.js': 'second builder\n',
    'src/base/tools/shared.js': 'shared helper\n',
    'src/base/guides/data.txt': 'guide data\n',
    'src/base/guides/reference.mdx': 'reference guide\n',
    'src/components/card/card.twig': '<article></article>\n',
    'src/components/card/tool.stories.js': 'card tool\n',
    'src/components/carousel/carousel.twig': '<div></div>\n',
    'src/components/carousel/skins/linen/_carousel-skin.scss': '// linen\n',
    'src/components/carousel/skins/silk/_carousel-skin.scss': '// silk\n',
    'src/components/frame/frame.twig': '<section></section>\n',
  })) {
    put(source, path, contents);
  }
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: install extra assets as normal files');

  git(source, 'checkout', '-b', 'extras');
  variant.extras = {
    groups: [
      {
        name: 'tools',
        label: 'Authoring tools',
        setup: 'Open the authoring tools in Storybook.',
      },
      {
        name: 'guides',
        label: 'Library guides',
        setup: 'Read the library guides in Storybook.',
      },
    ],
    items: [
      {
        name: 'first-builder',
        group: 'tools',
        label: 'First Builder',
        description: 'Browse samples for the card.',
        directories: [{ path: 'src/base/tools/first' }],
        files: [
          { path: 'src/base/tools/shared.js' },
          { path: 'src/components/card/tool.stories.js' },
        ],
      },
      {
        name: 'second-builder',
        group: 'tools',
        label: 'Second Builder',
        description: 'Preview a second builder.',
        files: [
          { path: 'src/base/tools/second.stories.js' },
          { path: 'src/base/tools/shared.js' },
        ],
      },
      {
        name: 'reference-guide',
        group: 'guides',
        label: 'Reference Guide',
        description: 'Learn how to use the carousel.',
        dependency: ['carousel'],
        files: [
          { path: 'src/base/guides/reference.mdx' },
          file('src/base/guides/data.txt', 'src/guides/guide-data.txt'),
        ],
      },
    ],
  };
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commitFixture(source, 'test: declare optional extras');

  git(source, 'checkout', '-b', 'extras-upgrade');
  put(source, 'src/base/tools/first/index.js', 'updated first builder\n');
  commitFixture(source, 'test: update an optional extra');
}

export function designFixtureContext() {
  return { cli, environment, repository };
}

after(() => {
  if (fixtures)
    rmSync(fixtures, { recursive: true, force: true, maxRetries: 3 });
});

export function writeProjectConfig(name) {
  const root = join(fixtures, name);
  put(
    root,
    'project.emulsify.json',
    JSON.stringify({
      project: { name, machineName: name, platform: 'none' },
      starter: { repository },
    }),
  );
  return root;
}

export function installSystem(
  root,
  installArgs = [],
  expectedStatus = 0,
  checkout = 'main',
) {
  return run(
    root,
    [
      'system',
      'install',
      '--repository',
      repository,
      '--checkout',
      checkout,
      '--yes',
      ...installArgs,
    ],
    expectedStatus,
  );
}

export function createProject(name, installArgs) {
  const root = writeProjectConfig(name);
  installSystem(root, installArgs);
  return root;
}

export function config(root) {
  return JSON.parse(read(root, 'project.emulsify.json'));
}
