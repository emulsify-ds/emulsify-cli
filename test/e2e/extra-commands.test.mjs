import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import {
  addExtraCheckouts,
  config,
  installSystem,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';

const lockPath = 'emulsify.lock.json';
const first = 'src/base/tools/first/index.js';
const second = 'src/base/tools/second.stories.js';
const shared = 'src/base/tools/shared.js';
const guide = 'src/base/guides/reference.mdx';
const guideData = 'src/guides/guide-data.txt';
const carousel = 'src/components/carousel/carousel.twig';
const frame = 'src/components/frame/frame.twig';
const exists = (root, path) => existsSync(join(root, path));
const lock = (root) => JSON.parse(read(root, lockPath));

before(addExtraCheckouts);

function project(name, flags = []) {
  const root = writeProjectConfig(name);
  installSystem(root, ['--skip-npm', ...flags], 0, 'extras');
  return root;
}

test('lists extras in group order and restores the exact lock after a component-free add and remove', () => {
  const root = project('extra-list');
  const original = read(root, lockPath);
  run(root, ['extra', 'add', 'first-builder']);
  const list = run(root, ['extras', 'list']);
  assert.match(
    list,
    /Authoring tools.*first-builder.*second-builder.*Library guides.*reference-guide/s,
  );
  assert.match(
    list,
    /first-builder.*installed.*First Builder.*Browse samples for the card\./,
  );
  assert.match(
    list,
    /second-builder.*available.*Second Builder.*Preview a second builder\./,
  );
  assert.match(
    list,
    /reference-guide.*available.*Reference Guide.*Learn how to use the carousel\./,
  );
  assert.equal(read(root, first), 'first builder\n');
  run(root, ['extra', 'remove', 'first-builder']);
  assert.equal(exists(root, first), false);
  assert.equal(exists(root, shared), false);
  assert.equal(read(root, lockPath), original);
});

test('keeps a shared file until the last owner is removed by its group', () => {
  const root = project('extra-shared');
  run(root, ['extras', 'add', 'first-builder']);
  run(root, ['extra', 'add', 'second-builder']);
  assert.deepEqual(lock(root).files[shared].owners, [
    'extra:first-builder',
    'extra:second-builder',
  ]);

  run(root, ['extra', 'remove', 'first-builder']);
  assert.equal(exists(root, first), false);
  assert.equal(read(root, second), 'second builder\n');
  assert.equal(read(root, shared), 'shared helper\n');
  assert.deepEqual(lock(root).files[shared].owners, ['extra:second-builder']);

  run(root, ['extras', 'remove', 'tools']);
  assert.equal(exists(root, second), false);
  assert.equal(exists(root, shared), false);
  assert.equal(lock(root).files[shared], undefined);
});

test('recognizes a shared helper installed before the system declared extras', () => {
  const root = writeProjectConfig('extra-legacy');
  installSystem(root, ['--skip-npm'], 0, 'before-extras');
  const original = lock(root);
  assert.deepEqual(original.files[shared].owners, ['directory:base']);

  // Read the updated manifest against the original lock, without a reinstall.
  const projectConfig = config(root);
  projectConfig.system.checkout = 'extras';
  put(root, 'project.emulsify.json', JSON.stringify(projectConfig));
  assert.match(run(root, ['extra', 'list']), /first-builder.*installed/);

  run(root, ['extra', 'remove', 'first-builder']);
  assert.equal(exists(root, first), false);
  assert.equal(exists(root, 'src/components/card/tool.stories.js'), false);
  assert.equal(read(root, second), 'second builder\n');
  assert.equal(read(root, shared), 'shared helper\n');
  assert.deepEqual(lock(root).files[shared], {
    ...original.files[shared],
    owners: ['extra:second-builder'],
  });

  run(root, ['extra', 'remove', 'second-builder']);
  assert.equal(exists(root, shared), false);
  assert.equal(exists(root, second), false);
  assert.deepEqual(lock(root).files[guide], original.files[guide]);
});

test('adds a group and an extra after npm consent and keeps the components on removal', () => {
  const root = project('extra-dependencies');
  run(root, ['skin', 'add', 'silk']);
  const manifest = JSON.stringify({
    name: 'extra-test',
    packageManager: 'pnpm@10.0.0',
  });
  put(root, 'package.json', manifest);
  const original = read(root, lockPath);
  const args = ['extra', 'add', 'tools', 'reference-guide'];
  const refusal = run(root, args, 1);
  assert.match(refusal, /extra-fixture-package@\^1\.2\.3/);
  assert.match(refusal, /--yes/);
  assert.equal(read(root, 'package.json'), manifest);
  assert.equal(read(root, lockPath), original);
  for (const path of [first, guide, carousel, frame]) {
    assert.equal(exists(root, path), false, path);
  }

  const output = run(root, [...args, '--yes']);
  assert.match(output, /Also installed.*carousel/s);
  assert.match(output, /Also installed.*frame/s);
  for (const setup of [
    'Open the authoring tools in Storybook.',
    'Read the library guides in Storybook.',
  ]) {
    const parts = output.split(setup);
    assert.equal(parts.length, 2, output);
    assert.match(parts[1], /restart Storybook/i);
  }
  assert.deepEqual(JSON.parse(read(root, 'package.json')).dependencies, {
    'extra-fixture-package': '^1.2.3',
  });
  assert.equal(read(root, guideData), 'guide data\n');
  const { files } = lock(root);
  assert.deepEqual(files[guide].owners, ['extra:reference-guide']);
  assert.deepEqual(files[guideData].owners, ['extra:reference-guide']);
  assert.deepEqual(files[carousel].owners, ['component:carousel']);
  assert.deepEqual(files[frame].owners, ['component:frame']);
  for (const skin of ['linen', 'silk']) {
    const path = `src/components/carousel/skins/${skin}/_carousel-skin.scss`;
    assert.equal(read(root, path), `// ${skin}\n`);
    assert.deepEqual(files[path].owners, [
      `skin-module:${skin}:component:carousel`,
    ]);
  }

  const removal = run(root, ['extra', 'remove', 'tools', 'reference-guide']);
  assert.match(removal, /kept .*components/i);
  for (const path of [first, second, shared, guide, guideData]) {
    assert.equal(exists(root, path), false, path);
  }
  assert.equal(read(root, carousel), '<div></div>\n');
  assert.equal(read(root, frame), '<section></section>\n');
  assert.deepEqual(lock(root).files[carousel], files[carousel]);
  assert.deepEqual(lock(root).files[frame], files[frame]);
});

test('adds unowned and missing components without reinstalling existing ones', () => {
  const root = project('extra-missing-components');
  const local = 'src/components/carousel/local.txt';
  put(root, local, 'local file\n');
  const skipped = run(root, ['extra', 'add', 'guides', '--skip-npm']);
  assert.match(skipped, /extra-fixture-package@\^1\.2\.3/);
  assert.equal(exists(root, 'package.json'), false);
  assert.equal(read(root, local), 'local file\n');
  assert.equal(read(root, carousel), '<div></div>\n');
  run(root, ['extra', 'remove', '--all']);

  rmSync(join(root, 'src/components/frame'), { recursive: true });
  put(root, carousel, 'project carousel\n');
  const output = run(root, [
    'extra',
    'add',
    'reference-guide',
    '--skip-npm',
    '--discard-changes',
    '--yes',
  ]);
  assert.match(output, /Also installed.*frame/s);
  assert.doesNotMatch(output, /Also installed.*carousel/s);
  assert.equal(read(root, frame), '<section></section>\n');
  assert.equal(read(root, carousel), 'project carousel\n');
});

test('blocks removal of edited files and project additions without dropping any extras', () => {
  const root = project('extra-edits', ['--extras', 'tools']);
  const original = read(root, lockPath);
  function assertProtected(path) {
    put(root, path, 'project code\n');
    const refusal = run(root, ['extra', 'remove', '--all'], 1);
    assert.ok(refusal.includes(path), refusal);
    assert.equal(read(root, path), 'project code\n');
    assert.equal(read(root, second), 'second builder\n');
    assert.equal(read(root, lockPath), original);
  }

  assertProtected(first);
  run(root, ['extra', 'add', 'first-builder', '--discard-changes', '--yes']);
  assert.equal(read(root, first), 'first builder\n');

  const custom = 'src/base/tools/first/custom.js';
  assertProtected(custom);
  rmSync(join(root, custom));
  run(root, ['extra', 'remove', '--all']);
  for (const path of [first, second, shared]) {
    assert.equal(exists(root, path), false, path);
  }
});

test('rejects unknown names and explicitly named uninstalled extras before making changes', () => {
  const root = project('extra-invalid', ['--extras', 'first-builder']);
  const original = read(root, lockPath);
  for (const action of ['add', 'remove']) {
    assert.match(
      run(root, ['extra', action, 'tools', 'unknown-name'], 1),
      /unknown-name/,
    );
  }
  assert.match(
    run(root, ['extra', 'remove', 'tools', 'second-builder'], 1),
    /second-builder/,
  );
  run(root, ['extra', 'remove', 'tools', '--all'], 1);
  run(root, ['extra', 'remove'], 1);
  assert.equal(read(root, lockPath), original);
  assert.equal(read(root, first), 'first builder\n');
  assert.equal(exists(root, second), false);
});
