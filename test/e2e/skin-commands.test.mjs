import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { config, createProject, put, read, run } from './design-fixture.mjs';

test('lists, installs, switches and removes skins without touching project packages', () => {
  const root = createProject('skins-case', [
    '--skin',
    'none',
    '--colorways',
    'none',
  ]);
  const list = () => run(root, ['skin', 'list']);
  run(root, ['skin', 'add', 'linen']);
  run(root, ['skin', 'use', 'linen']);
  assert.match(list(), /linen \(installed, active\)/);
  assert.match(list(), /silk \(available\)/);
  assert.match(run(root, ['skin', 'use', 'silk'], 1), /not installed/);
  assert.match(
    run(root, ['skin', 'add', 'missing'], 1),
    /Unknown skin "missing"/,
  );
  assert.match(
    run(root, ['skin', 'remove', 'linen'], 1),
    /Cannot remove active skin/,
  );
  assert.match(
    run(root, ['skin', 'add', 'silk']),
    /Installed skins: linen, silk/,
  );
  assert.match(run(root, ['skin', 'use', 'silk']), /Restart .* Storybook/);
  assert.equal(config(root).system.skin, 'silk');
  assert.match(
    run(root, ['skin', 'remove', 'linen'], 1),
    /Installed skins extend it: silk/,
  );
  run(root, ['skin', 'use', 'none']);

  const silk = 'design/skins/silk/skin.json';
  const original = read(root, silk);
  put(root, silk, 'locally edited skin\n');
  assert.match(
    run(root, ['skin', 'remove', 'silk'], 1),
    /design\/skins\/silk\/skin\.json/,
  );
  assert.equal(read(root, silk), 'locally edited skin\n');
  put(root, silk, original);

  put(root, 'design/skins/silk/custom.scss', 'project styles\n');
  assert.match(run(root, ['skin', 'remove', 'silk'], 1), /custom\.scss/);
  rmSync(join(root, 'design/skins/silk/custom.scss'));
  run(root, ['skin', 'remove', 'silk']);
  assert.equal(existsSync(join(root, 'design/skins/silk')), false);
  assert.equal(read(root, 'assets/fonts/shared/sample.txt'), 'shared font\n');

  const localSkin = 'design/skins/project-skin/skin.json';
  const localMetadata = JSON.stringify({
    name: 'project-skin',
    extends: 'linen',
  });
  put(root, localSkin, localMetadata);
  assert.match(list(), /project-skin \(project-managed\)/);
  run(root, ['skin', 'use', 'project-skin']);
  assert.match(list(), /project-skin \(project-managed, active\)/);
  assert.match(
    run(root, ['skin', 'remove', 'project-skin'], 1),
    /Project-managed skins are kept/,
  );
  assert.match(
    run(root, ['skin', 'remove', 'linen'], 1),
    /Installed skins extend it: project-skin/,
  );
  assert.equal(read(root, localSkin), localMetadata);

  put(
    root,
    localSkin,
    JSON.stringify({ name: 'project-skin', assets: ['assets/fonts/shared'] }),
  );
  run(root, ['skin', 'add', 'velvet']);
  run(root, ['skin', 'remove', 'linen']);
  assert.equal(read(root, 'assets/fonts/shared/sample.txt'), 'shared font\n');
  run(root, ['skin', 'remove', 'velvet']);
  assert.equal(read(root, 'assets/fonts/shared/sample.txt'), 'shared font\n');

  put(root, localSkin, JSON.stringify({ name: 'project-skin' }));
  run(root, ['skin', 'add', 'linen']);
  run(root, ['skin', 'remove', 'linen']);
  assert.equal(existsSync(join(root, 'assets/fonts/shared/sample.txt')), false);
  assert.equal(existsSync(join(root, localSkin)), true);
});
