import assert from 'node:assert/strict';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import {
  addSkinModuleCheckouts,
  config,
  installSystem,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';

const component = 'src/components/accordion/accordion.twig';
const slots = [
  ['components/accordion', '_accordion-skin.scss', 'component:accordion'],
  ['components/slider', '_slider-skin.scss', 'component:slider'],
  ['layout/container', '_container-skin.scss', 'directory:layout'],
  ['base', '_base-skin.scss', 'directory:base'],
  [
    'components/accordion/item',
    '_item-skin.scss',
    'component:accordion',
    'component:accordion/item',
  ],
];
const [accordion, slider, , base, item] = slots;
const lockPath = 'emulsify.lock.json';
const beside = (skin, [folder, file]) => `src/${folder}/skins/${skin}/${file}`;
const legacy = (skin, [folder, file]) => `src/skins/${skin}/${folder}/${file}`;
const packagePath = (skin, file) => `src/skins/${skin}/${file}`;
const exists = (root, path) => existsSync(join(root, path));
const lock = (root) => JSON.parse(read(root, lockPath));
const detach = (root) => run(root, ['system', 'detach', '--yes']);

function install(root, flags, checkout = 'beside-skin-modules') {
  return installSystem(root, ['--colorways', 'none', ...flags], 0, checkout);
}

before(addSkinModuleCheckouts);

test('full install and skin add/remove manage only the selected modules beside each slot', () => {
  const root = writeProjectConfig('skin-modules-full');
  install(root, ['--skin', 'linen', '--all']);
  assert.equal(config(root).system.skin, 'linen');
  const installedFiles = lock(root).files;
  for (const slot of slots) {
    const [folder, file, ...scopes] = slot;
    const path = beside('linen', slot);
    assert.equal(read(root, path), `// linen ${folder}/${file}\n`);
    assert.deepEqual(
      installedFiles[path].owners,
      scopes.map((scope) => `skin-module:linen:${scope}`),
    );
    assert.equal(exists(root, beside('silk', slot)), false);
    assert.equal(exists(root, beside('velvet', slot)), false);
    assert.equal(exists(root, legacy('linen', slot)), false);
  }
  for (const file of [
    'skin.json',
    'lib/_settings.scss',
    'tokens/settings.tokens.json',
  ]) {
    assert.equal(exists(root, packagePath('linen', file)), true);
  }

  run(root, ['skin', 'add', 'velvet']);
  for (const slot of slots)
    assert.equal(exists(root, beside('velvet', slot)), true);
  assert.equal(config(root).system.skin, 'linen');
  const editedPath = beside('velvet', accordion);
  const original = read(root, editedPath);
  put(root, editedPath, '// project edit\n');
  assert.match(
    run(root, ['skin', 'remove', 'velvet'], 1),
    /accordion.*_accordion-skin\.scss/,
  );
  assert.equal(read(root, editedPath), '// project edit\n');
  put(root, editedPath, original);

  const customModule = beside('local', accordion);
  put(root, customModule, '// local module\n');
  run(root, ['skin', 'remove', 'velvet']);
  for (const slot of slots) {
    assert.equal(exists(root, beside('velvet', slot)), false);
    assert.equal(exists(root, beside('linen', slot)), true);
  }
  assert.equal(exists(root, packagePath('velvet', 'skin.json')), false);
  assert.equal(read(root, customModule), '// local module\n');
  assert.equal(read(root, component), '<details></details>\n');
});

test('structure-only and sparse installs add modules with the installed skin chain and components', () => {
  const root = writeProjectConfig('skin-modules-sparse');
  install(root, ['--skin', 'none']);
  assert.equal(config(root).system.skin, 'none');
  assert.equal(exists(root, 'src/skins'), false);
  assert.equal(exists(root, 'src/components/slider'), false);
  for (const [folder] of slots)
    assert.equal(exists(root, `src/${folder}/skins`), false);

  run(root, ['skin', 'add', 'silk']);
  for (const name of ['linen', 'silk']) {
    assert.equal(exists(root, packagePath(name, 'skin.json')), true);
    assert.equal(exists(root, beside(name, accordion)), true);
    assert.deepEqual(lock(root).files[beside(name, item)].owners, [
      `skin-module:${name}:component:accordion`,
    ]);
    assert.equal(exists(root, beside(name, base)), true);
    assert.equal(exists(root, beside(name, slider)), false);
  }

  run(root, ['component', 'install', 'slider']);
  for (const name of ['linen', 'silk']) {
    assert.equal(exists(root, beside(name, slider)), true);
  }
  assert.equal(exists(root, beside('velvet', slider)), false);
  run(root, ['skin', 'use', 'silk']);
  assert.equal(config(root).system.skin, 'silk');
  run(root, ['skin', 'use', 'linen']);
  assert.equal(config(root).system.skin, 'linen');
  assert.equal(exists(root, beside('silk', slider)), true);
});

test('upgrade relocates tracked legacy modules, preserves project edits, and is idempotent', () => {
  const root = writeProjectConfig('skin-modules-upgrade');
  const flags = ['--skin', 'linen', '--all'];
  install(root, flags, 'legacy-skin-modules');
  const before = lock(root);
  const oldAccordion = legacy('linen', accordion);
  const oldBase = legacy('linen', base);
  assert.deepEqual(before.files[oldAccordion].owners, ['skin:linen']);
  put(root, oldAccordion, '// project accordion skin edit\n');
  put(root, component, '<details>Project accordion markup</details>\n');
  unlinkSync(join(root, oldBase));
  const customModule = legacy('project', accordion);
  put(root, packagePath('project', 'skin.json'), '{"name":"project"}\n');
  put(root, customModule, '// project package module\n');

  detach(root);
  const report = install(root, flags);
  assert.match(
    report,
    /Migrated skin module file "src\/skins\/linen\/components\/accordion\/_accordion-skin\.scss"/,
  );
  assert.match(report, /1 restored/);
  const canonicalPath = beside('linen', accordion);
  const retainedLock = read(root, lockPath);
  assert.equal(read(root, canonicalPath), '// project accordion skin edit\n');
  assert.equal(
    read(root, component),
    '<details>Project accordion markup</details>\n',
  );
  assert.equal(
    read(root, beside('linen', base)),
    '// linen base/_base-skin.scss\n',
  );
  assert.equal(read(root, customModule), '// project package module\n');
  assert.equal(exists(root, beside('project', accordion)), false);
  const installed = lock(root);
  for (const slot of slots) {
    const oldPath = legacy('linen', slot);
    const newPath = beside('linen', slot);
    assert.equal(exists(root, oldPath), false);
    assert.equal(installed.files[oldPath], undefined);
    assert.equal(installed.files[newPath].sha256, before.files[oldPath].sha256);
    assert.equal(installed.files[newPath].source, newPath);
  }
  assert.equal(installed.files[customModule], undefined);
  assert.equal(
    installed.files[component].sha256,
    before.files[component].sha256,
  );

  detach(root);
  const repeated = install(root, flags);
  assert.match(
    repeated,
    /0 added, 0 updated, 2 kept, 0 restored, \d+ unchanged, 0 deleted/,
  );
  assert.equal(read(root, lockPath), retainedLock);
  assert.equal(read(root, canonicalPath), '// project accordion skin edit\n');
  run(root, ['skin', 'use', 'none']);
  assert.match(
    run(root, ['skin', 'remove', 'linen'], 1),
    /src\/components\/accordion\/skins\/linen\/_accordion-skin\.scss/,
  );
  assert.equal(read(root, canonicalPath), '// project accordion skin edit\n');
});
