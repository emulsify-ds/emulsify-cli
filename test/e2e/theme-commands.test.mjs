import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProject, put, read, rebuild, run } from './design-fixture.mjs';

test('installs and removes selected themes while protecting edits and shared files', () => {
  const root = createProject('themes-case', [
    '--skin',
    'none',
    '--themes',
    'none',
  ]);
  const directory = 'design/themes';
  const dawn = `${directory}/dawn.tokens.json`;
  const dusk = `${directory}/dusk.tokens.json`;
  const palette = `${directory}/palette.tokens.json`;
  const custom = `${directory}/rain.tokens.json`;
  put(root, custom, 'project theme\n');
  assert.match(run(root, ['theme', 'list']), /rain \(project-managed\)/);
  assert.match(
    run(root, ['theme', 'remove', 'rain'], 1),
    /Unknown theme "rain"/,
  );
  assert.match(run(root, ['theme', 'remove'], 1), /Pass the names/);
  assert.match(run(root, ['theme', 'remove', 'dawn', '--all'], 1), /not both/);
  assert.match(
    run(root, ['theme', 'add', 'dusk', 'unknown'], 1),
    /Unknown theme "unknown"/,
  );
  assert.equal(existsSync(join(root, dusk)), false);

  put(root, dawn, 'custom dawn from before install\n');
  const first = run(root, ['theme', 'add', 'dusk', 'dawn']);
  assert.ok(first.includes(rebuild));
  assert.match(first, /Keep design\/themes\/dawn\.tokens\.json \(system copy:/);
  assert.equal(read(root, dawn), 'custom dawn from before install\n');
  assert.match(run(root, ['theme', 'list']), /dawn \(installed\)/);
  assert.match(
    run(root, ['theme', 'remove', 'dawn', 'dusk'], 1),
    /dawn\.tokens\.json/,
  );
  assert.equal(read(root, dusk), 'dusk\n');
  assert.match(
    run(root, ['theme', 'add', 'dawn', '--discard-changes'], 1),
    /Pass --yes/,
  );
  assert.equal(read(root, dawn), 'custom dawn from before install\n');
  run(root, ['theme', 'add', 'dawn', '--discard-changes', '--yes']);
  assert.equal(read(root, dawn), 'dawn\n');

  assert.ok(run(root, ['theme', 'remove', 'dusk']).includes(rebuild));
  assert.equal(existsSync(join(root, dusk)), false);
  assert.equal(read(root, palette), 'palette\n');
  put(root, palette, 'locally edited palette\n');
  assert.match(
    run(root, ['theme', 'remove', '--all'], 1),
    /palette\.tokens\.json/,
  );
  assert.equal(read(root, dawn), 'dawn\n');
  put(root, palette, 'palette\n');
  assert.ok(run(root, ['theme', 'remove', '--all']).includes(rebuild));
  assert.equal(existsSync(join(root, dawn)), false);
  assert.equal(existsSync(join(root, palette)), false);
  assert.equal(read(root, custom), 'project theme\n');
});
