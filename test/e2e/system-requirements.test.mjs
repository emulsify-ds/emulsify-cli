import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  config,
  designFixtureContext,
  installSystem,
  put,
  read,
  writeProjectConfig,
} from './design-fixture.mjs';

const checkout = 'requires-core';
const installedCore = 'node_modules/@emulsify/core/package.json';

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: designFixtureContext().environment,
    stdio: 'pipe',
  }).trim();
}

function commit(root) {
  git(root, 'add', '.');
  git(
    root,
    '-c',
    'user.email=e2e@example.test',
    '-c',
    'user.name=Emulsify E2E',
    'commit',
    '-m',
    'test: prepare system requirements fixture',
  );
}

before(() => {
  const source = fileURLToPath(designFixtureContext().repository);
  git(source, 'checkout', '-b', checkout, 'colorways');
  const system = JSON.parse(read(source, 'system.emulsify.json'));
  system.requires = { '@emulsify/core': '>=5.0.0' };
  put(source, 'system.emulsify.json', JSON.stringify(system));
  commit(source);
});

test('rejects Core 4 without touching the starter, then installs on Core 5', () => {
  const root = writeProjectConfig('starter');
  put(
    root,
    'package.json',
    JSON.stringify({ dependencies: { '@emulsify/core': '^4' } }),
  );
  put(root, installedCore, JSON.stringify({ version: '4.9.1' }));
  put(
    root,
    '.cli/systemInstall.js',
    "require('node:fs').writeFileSync('../hook.txt', 'ran');\n",
  );
  git(root, 'init', '--initial-branch=main');
  commit(root);
  assert.equal(git(root, 'status', '--porcelain'), '');

  const output = installSystem(join(root, '.cli'), [], 1, checkout);
  assert.match(output, /@emulsify\/core.*>=5\.0\.0/);
  assert.match(output, /4\.9\.1/);
  assert.match(output, /npm install .*@emulsify\/core@/);
  assert.match(output, /--checkout/);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(existsSync(join(root, 'hook.txt')), false);

  // The installed version takes precedence over the starter's declared range.
  put(root, installedCore, JSON.stringify({ version: '5.0.0' }));
  installSystem(join(root, '.cli'), [], 0, checkout);
  assert.equal(config(root).system.checkout, checkout);
  assert.equal(
    read(root, 'design/base/_config.scss'),
    '$layers: true !default;\n',
  );
  assert.equal(read(root, 'hook.txt'), 'ran');
});

test('checks the minimum allowed version before dependencies are installed, even with --skip-npm', () => {
  const root = writeProjectConfig('starter-range');
  put(
    root,
    'package.json',
    JSON.stringify({ devDependencies: { '@emulsify/core': '^4.2.0 || ^5' } }),
  );
  const output = installSystem(root, ['--skip-npm'], 1, checkout);
  assert.match(output, /4\.2\.0/);
  assert.equal(config(root).system, undefined);
  assert.equal(existsSync(join(root, 'emulsify.lock.json')), false);

  // The earlier checkout has no Core requirement.
  installSystem(root, [], 0, 'main');
  assert.equal(config(root).system.checkout, 'main');
});

test('warns and proceeds when there is no Core version to compare', () => {
  const root = writeProjectConfig('starter-missing');
  const output = installSystem(root, [], 0, checkout);
  assert.match(output, /@emulsify\/core/);
  assert.equal(config(root).system.checkout, checkout);
});

test('accepts a Core 5 prerelease installed from Git', () => {
  const root = writeProjectConfig('starter-git');
  put(
    root,
    'package.json',
    JSON.stringify({
      dependencies: {
        '@emulsify/core': 'git+https://example.test/core.git#release-5',
      },
    }),
  );
  put(root, installedCore, JSON.stringify({ version: '5.0.0-rc.1' }));
  installSystem(root, [], 0, checkout);
  assert.equal(config(root).system.checkout, checkout);
});
