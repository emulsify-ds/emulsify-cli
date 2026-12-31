import assert from 'node:assert/strict';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  config,
  installSystem,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';

const lockPath = 'emulsify.lock.json';
const legacy = (filename) => `design/themes/${filename}`;
const colorway = (filename) => `design/colorways/${filename}`;
const detach = (root) => run(root, ['system', 'detach', '--yes']);

function createPreviewProject(name, args) {
  const root = writeProjectConfig(name);
  installSystem(root, args, 0, 'preview');
  return root;
}

function step97Lock(root) {
  const lock = JSON.parse(read(root, lockPath));
  const legacyOwners = (owners) =>
    owners.map((owner) => owner.replace(/^colorway(?=[:-])/, 'theme'));
  lock.installedOwners = legacyOwners(lock.installedOwners);
  for (const file of Object.values(lock.files))
    file.owners = legacyOwners(file.owners);
  put(root, lockPath, JSON.stringify(lock));
  return lock;
}

test('reinstall migrates step-97 files and baselines together, then makes no further writes', () => {
  const root = createPreviewProject('migrate-colorways', ['--skin', 'silk']);
  const before = step97Lock(root);
  put(root, legacy('dawn.tokens.json'), 'edited dawn\n');
  put(root, legacy('palette.tokens.json'), 'edited palette\n');
  put(root, legacy('custom.tokens.json'), 'custom mapping\n');
  put(root, legacy('README.md'), 'local notes\n');
  unlinkSync(join(root, legacy('dusk.tokens.json')));
  assert.match(run(root, ['colorway', 'list']), /dawn \(installed\)/);

  detach(root);
  const report = installSystem(root, ['--skin', 'silk']);
  assert.match(
    report,
    /Migrated colorway file "design\/themes\/dawn.tokens.json"/,
  );
  assert.match(report, /1 restored/);
  assert.match(report, /npm run tokens:build to rebuild colorway tokens/);
  assert.equal(config(root).system.skin, 'silk');
  assert.equal(read(root, colorway('dawn.tokens.json')), 'edited dawn\n');
  assert.equal(read(root, colorway('palette.tokens.json')), 'edited palette\n');
  assert.equal(read(root, colorway('custom.tokens.json')), 'custom mapping\n');
  assert.equal(read(root, colorway('dusk.tokens.json')), 'dusk\n');
  assert.equal(
    JSON.parse(read(root, colorway('colorways.json'))).defaultColorway,
    'dawn',
  );
  assert.equal(read(root, legacy('README.md')), 'local notes\n');
  for (const file of [
    'dawn.tokens.json',
    'palette.tokens.json',
    'custom.tokens.json',
    'dusk.tokens.json',
    'themes.json',
  ]) {
    assert.equal(existsSync(join(root, legacy(file))), false, file);
  }

  const lockSource = read(root, lockPath);
  const lock = JSON.parse(lockSource);
  for (const file of [
    'dawn.tokens.json',
    'palette.tokens.json',
    'dusk.tokens.json',
  ]) {
    assert.equal(
      lock.files[colorway(file)].sha256,
      before.files[legacy(file)].sha256,
    );
  }
  assert.ok(lock.installedOwners.includes('colorway:dawn'));
  assert.ok(lock.installedOwners.includes('colorway-shared'));
  assert.ok(!lock.installedOwners.some((owner) => owner.startsWith('theme')));
  assert.deepEqual(lock.files[colorway('palette.tokens.json')].owners, [
    'colorway-shared',
  ]);
  assert.deepEqual(lock.files[colorway('dawn.tokens.json')].owners, [
    'colorway:dawn',
  ]);
  assert.equal(
    lock.files[colorway('dawn.tokens.json')].source,
    colorway('dawn.tokens.json'),
  );
  assert.equal(lock.files[colorway('custom.tokens.json')], undefined);
  assert.ok(
    Object.keys(lock.files).every((path) => !path.startsWith('design/themes/')),
  );
  assert.match(run(root, ['colorway', 'list']), /custom \(project-managed\)/);
  assert.match(
    run(root, ['colorway', 'remove', 'dawn'], 1),
    /design\/colorways\/dawn.tokens.json/,
  );
  run(root, ['skin', 'use', 'linen']);
  assert.equal(config(root).system.skin, 'linen');

  detach(root);
  const repeated = installSystem(root, ['--skin', 'silk']);
  assert.match(
    repeated,
    /0 added, 0 updated, 2 kept, 0 restored, \d+ unchanged, 0 deleted/,
  );
  assert.equal(read(root, lockPath), lockSource);
});

test('path collisions survive discard and an identical reinstall without claiming the destination', () => {
  const root = createPreviewProject('colorway-collision');
  const before = step97Lock(root);
  put(root, legacy('dawn.tokens.json'), 'edited legacy\n');
  put(root, colorway('dawn.tokens.json'), 'edited destination\n');
  unlinkSync(join(root, legacy('dusk.tokens.json')));
  put(root, colorway('dusk.tokens.json'), 'another untracked destination\n');

  let lockSource;
  for (let attempt = 0; attempt < 2; attempt++) {
    detach(root);
    const report = installSystem(root, ['--discard-changes']);
    assert.match(
      report,
      /collision from "design\/themes\/dawn.tokens.json" to "design\/colorways\/dawn.tokens.json"/,
    );
    assert.match(
      report,
      /collision from "design\/themes\/dusk.tokens.json" to "design\/colorways\/dusk.tokens.json"/,
    );
    assert.equal(read(root, legacy('dawn.tokens.json')), 'edited legacy\n');
    assert.equal(
      read(root, colorway('dawn.tokens.json')),
      'edited destination\n',
    );
    assert.equal(
      read(root, colorway('dusk.tokens.json')),
      'another untracked destination\n',
    );
    const contents = read(root, lockPath);
    if (lockSource !== undefined) assert.equal(contents, lockSource);
    lockSource = contents;
  }
  const { files } = JSON.parse(lockSource);
  assert.equal(files[colorway('dawn.tokens.json')], undefined);
  assert.equal(files[colorway('dusk.tokens.json')], undefined);
  assert.equal(
    files[legacy('dawn.tokens.json')].sha256,
    before.files[legacy('dawn.tokens.json')].sha256,
  );
  assert.equal(
    files[legacy('dusk.tokens.json')].sha256,
    before.files[legacy('dusk.tokens.json')].sha256,
  );
});

test('installs a subset, adds and removes colorways, and reinstalls with none', () => {
  const root = writeProjectConfig('selected-colorways');
  installSystem(root, ['--colorways', 'dusk', '--skin', 'velvet']);
  assert.equal(config(root).system.skin, 'velvet');
  assert.equal(read(root, colorway('dusk.tokens.json')), 'dusk\n');
  assert.equal(existsSync(join(root, colorway('dawn.tokens.json'))), false);
  assert.match(
    run(root, ['colorway', 'add', 'missing'], 1),
    /Unknown colorway "missing"/,
  );
  run(root, ['colorway', 'add', 'dawn']);
  assert.equal(read(root, colorway('dawn.tokens.json')), 'dawn\n');
  run(root, ['colorway', 'remove', '--all']);
  assert.equal(existsSync(join(root, colorway('palette.tokens.json'))), false);
  detach(root);
  installSystem(root, ['--colorways', 'none', '--skin', 'none']);
  assert.equal(config(root).system.skin, 'none');
  assert.equal(existsSync(join(root, colorway('colorways.json'))), false);
});

test('none moves project-owned mappings and prints rebuild guidance without installing shared files', () => {
  const root = createPreviewProject('custom-only-colorways', [
    '--colorways',
    'none',
  ]);
  put(root, legacy('custom.tokens.json'), 'local mapping\n');
  detach(root);
  const report = installSystem(root, ['--colorways', 'none']);
  assert.match(report, /npm run tokens:build to rebuild colorway tokens/);
  assert.equal(read(root, colorway('custom.tokens.json')), 'local mapping\n');
  assert.equal(existsSync(join(root, colorway('palette.tokens.json'))), false);
  assert.equal(
    JSON.parse(read(root, lockPath)).files[colorway('custom.tokens.json')],
    undefined,
  );
});
