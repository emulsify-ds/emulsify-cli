import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addStorybookStructureCheckouts,
  config,
  createProject,
  installSystem,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';

test('system install uses the default skin and all legacy manifest colorways', () => {
  const root = createProject('default-design');
  assert.equal(config(root).system.skin, 'linen');
  assert.equal(existsSync(join(root, 'design/skins/linen/skin.json')), true);
  assert.equal(existsSync(join(root, 'design/skins/silk')), false);
  assert.equal(read(root, 'assets/fonts/shared/sample.txt'), 'shared font\n');
  assert.equal(read(root, 'design/themes/dawn.tokens.json'), 'dawn\n');
  assert.equal(read(root, 'design/themes/dusk.tokens.json'), 'dusk\n');
  assert.equal(read(root, 'design/themes/palette.tokens.json'), 'palette\n');
});

test('system install includes inherited skins and accepts the legacy selection flag', () => {
  const root = createProject('selected-design', [
    '--skin',
    'silk',
    '--themes',
    'dusk',
  ]);
  assert.equal(config(root).system.skin, 'silk');
  assert.equal(existsSync(join(root, 'design/skins/silk/skin.json')), true);
  assert.equal(existsSync(join(root, 'design/skins/linen/skin.json')), true);
  assert.equal(existsSync(join(root, 'design/skins/velvet')), false);
  assert.equal(read(root, 'assets/fonts/shared/sample.txt'), 'shared font\n');
  assert.equal(read(root, 'design/themes/dusk.tokens.json'), 'dusk\n');
  assert.equal(read(root, 'design/themes/palette.tokens.json'), 'palette\n');
  assert.equal(existsSync(join(root, 'design/themes/dawn.tokens.json')), false);
});

test('system install skips all optional design files when both selections are none', () => {
  const root = writeProjectConfig('no-design');
  const flags = ['--skin', 'none', '--colorways', 'none'];
  assert.match(
    installSystem(root, flags),
    /Files: 1 added, 0 updated, 0 kept, 0 restored, 0 unchanged, 0 deleted\./,
  );
  const original = read(root, 'project.emulsify.json');
  assert.match(original, /}\n$/);
  assert.equal(config(root).system.skin, 'none');
  assert.equal(existsSync(join(root, 'design/skins')), false);
  assert.equal(existsSync(join(root, 'design/themes')), false);
  assert.equal(existsSync(join(root, 'assets/fonts')), false);
  assert.match(read(root, 'design/base/_config.scss'), /\$layers: true/);

  run(root, ['system', 'detach', '--yes']);
  assert.match(read(root, 'project.emulsify.json'), /}\n$/);
  assert.match(
    installSystem(root, flags),
    /Files: 0 added, 0 updated, 0 kept, 0 restored, 1 unchanged, 0 deleted\./,
  );
  assert.equal(read(root, 'project.emulsify.json'), original);
});

test('system install rejects design flags on variants without their declarations', () => {
  const root = writeProjectConfig('unsupported-design');
  for (const [flag, error] of [
    ['--skin', /does not declare skins/],
    ['--themes', /does not declare colorways/],
    ['--colorways', /does not declare colorways/],
  ]) {
    assert.match(
      installSystem(root, ['--variant', 'drupal', flag, 'none'], 1),
      error,
    );
    assert.equal(config(root).system, undefined);
    assert.equal(existsSync(join(root, 'emulsify.lock.json')), false);
  }
});

test('system install reports conflicting colorway selection flags', () => {
  const root = writeProjectConfig('conflicting-colorway-flags');
  const output = installSystem(
    root,
    ['--colorways', 'dawn', '--themes', 'dusk'],
    1,
  );
  assert.match(
    output,
    /--colorways and its legacy alias --themes cannot be used together/,
  );
  assert.equal(config(root).system, undefined);
  assert.equal(existsSync(join(root, 'emulsify.lock.json')), false);
});

test('detach and reinstall keep settings and skins edited by the project', () => {
  const root = createProject('reinstall-design');
  const paths = ['design/base/_config.scss', 'design/skins/linen/skin.json'];
  const custom = [
    '$layers: false;\n',
    '{"name":"linen","projectStyles":true}\n',
  ];
  for (const [index, path] of paths.entries()) put(root, path, custom[index]);
  const previousLock = read(root, 'emulsify.lock.json');
  run(root, ['system', 'detach', '--yes']);
  assert.equal(config(root).system, undefined);
  assert.equal(read(root, 'emulsify.lock.json'), previousLock);

  const report = installSystem(root);
  assert.match(report, /2 kept/);
  assert.match(report, /Keep design\/base\/_config\.scss \(system copy:/);
  assert.match(report, /Keep design\/skins\/linen\/skin\.json \(system copy:/);
  for (const [index, path] of paths.entries())
    assert.equal(read(root, path), custom[index]);
  assert.equal(read(root, 'emulsify.lock.json'), previousLock);
  assert.equal(config(root).system.skin, 'linen');
});

test('installs and upgrades Storybook structure settings without unknown-config warnings', () => {
  const globs = ['components.json', 'guides/**/*.mdx'];
  const upgradedGlobs = [
    'components.summary.json',
    'reference/**/*.stories.js',
  ];
  addStorybookStructureCheckouts(globs, upgradedGlobs);
  const root = writeProjectConfig('storybook-structures');
  const storybook = { registerDrupalTwigFilters: false };
  const flags = ['--skin', 'none', '--colorways', 'none'];
  const configPath = 'project.emulsify.json';
  put(root, configPath, JSON.stringify({ ...config(root), storybook }));
  const assertInstalledRoots = (patterns) => {
    assert.deepEqual(config(root).variant.structureImplementations, [
      {
        name: 'components',
        directory: './src/components/',
        storybook: patterns,
      },
      { name: 'examples', directory: './src/storybook/', storybook: true },
    ]);
  };

  const installed = installSystem(root, flags, 0, 'storybook-structures');
  assert.doesNotMatch(
    installed,
    /uses configuration this version of Emulsify CLI does not understand/,
  );
  assertInstalledRoots(globs);
  const beforeUpgrade = config(root);
  assert.deepEqual(beforeUpgrade.storybook, storybook);
  beforeUpgrade.variant.structureImplementations[0].storybook = [
    'local/**/*.mdx',
  ];
  put(root, configPath, JSON.stringify(beforeUpgrade));

  run(root, ['system', 'detach', '--yes']);
  assert.equal(config(root).variant, undefined);
  const upgraded = installSystem(
    root,
    flags,
    0,
    'storybook-structures-upgrade',
  );
  assert.doesNotMatch(
    upgraded,
    /uses configuration this version of Emulsify CLI does not understand/,
  );
  assertInstalledRoots(upgradedGlobs);
  assert.deepEqual(config(root).storybook, storybook);
  assert.equal(config(root).system.repository, beforeUpgrade.system.repository);
  assert.equal(config(root).system.checkout, 'storybook-structures-upgrade');
});
