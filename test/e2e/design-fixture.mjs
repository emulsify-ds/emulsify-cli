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
import { dirname, join } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../../dist/index.js', import.meta.url));
export const rebuild = 'Run npm run tokens:build to rebuild theme tokens.';
let fixtures;
let environment;
let repository;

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
  put(source, 'roles/dawn.tokens.json', 'dawn\n');
  put(source, 'roles/dusk.tokens.json', 'dusk\n');

  const git = (...args) =>
    execFileSync('git', args, { cwd: source, stdio: 'pipe', env: environment });
  git('init', '--initial-branch=main');
  git('add', '.');
  git(
    '-c',
    'user.email=e2e@example.test',
    '-c',
    'user.name=Emulsify E2E',
    'commit',
    '-m',
    'test: add design fixture',
  );
  repository = pathToFileURL(source).href;
});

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

export function installSystem(root, installArgs = [], expectedStatus = 0) {
  return run(
    root,
    [
      'system',
      'install',
      '--repository',
      repository,
      '--checkout',
      'main',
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
