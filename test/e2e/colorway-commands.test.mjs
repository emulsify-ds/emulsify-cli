import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProject, put, read, rebuild, run } from './design-fixture.mjs';

test('documents colorway commands and rebuild guidance in CLI help', () => {
  const root = createProject('colorway-help', ['--colorways', 'none']);
  assert.match(run(root, ['colorway', '--help']), /Usage: emulsify colorway /);
  assert.match(run(root, ['colorway', 'add', '--help']), /rebuild instruction/);
  const removeHelp = run(root, ['colorway', 'remove', '--help']);
  assert.match(removeHelp, /--all\s+Remove all installed system colorways/);
  assert.match(removeHelp, /rebuild instruction/);
});

test('installs and removes selected colorways while protecting edits and shared files', () => {
  const root = createProject('colorway-case', [
    '--skin',
    'none',
    '--colorways',
    'none',
  ]);
  const directory = 'design/colorways';
  const dawn = `${directory}/dawn.tokens.json`;
  const dusk = `${directory}/dusk.tokens.json`;
  const palette = `${directory}/palette.tokens.json`;
  const custom = `${directory}/rain.tokens.json`;
  put(root, custom, 'project colorway\n');
  assert.match(run(root, ['colorway', 'list']), /rain \(project-managed\)/);
  assert.match(
    run(root, ['colorway', 'remove', 'rain'], 1),
    /Unknown colorway "rain"/,
  );
  assert.match(run(root, ['colorway', 'remove'], 1), /Pass the names/);
  assert.match(
    run(root, ['colorway', 'remove', 'dawn', '--all'], 1),
    /not both/,
  );
  assert.match(
    run(root, ['colorway', 'add', 'dusk', 'unknown'], 1),
    /Unknown colorway "unknown"/,
  );
  assert.equal(existsSync(join(root, dusk)), false);

  put(root, dawn, 'custom dawn from before install\n');
  const first = run(root, ['colorway', 'add', 'dusk', 'dawn']);
  assert.ok(first.includes(rebuild));
  assert.match(
    first,
    /Keep design\/colorways\/dawn\.tokens\.json \(system copy:/,
  );
  assert.equal(read(root, dawn), 'custom dawn from before install\n');
  assert.match(run(root, ['colorway', 'list']), /dawn \(installed\)/);
  const lock = JSON.parse(read(root, 'emulsify.lock.json'));
  assert.ok(lock.installedOwners.includes('colorway:dawn'));
  assert.ok(lock.installedOwners.includes('colorway-shared'));
  assert.ok(!lock.installedOwners.some((owner) => owner.startsWith('theme')));
  assert.match(
    run(root, ['colorway', 'remove', 'dawn', 'dusk'], 1),
    /dawn\.tokens\.json/,
  );
  assert.equal(read(root, dusk), 'dusk\n');
  assert.match(
    run(root, ['colorway', 'add', 'dawn', '--discard-changes'], 1),
    /Pass --yes/,
  );
  assert.equal(read(root, dawn), 'custom dawn from before install\n');
  run(root, ['colorway', 'add', 'dawn', '--discard-changes', '--yes']);
  assert.equal(read(root, dawn), 'dawn\n');

  assert.ok(run(root, ['colorway', 'remove', 'dusk']).includes(rebuild));
  assert.equal(existsSync(join(root, dusk)), false);
  assert.equal(read(root, palette), 'palette\n');
  put(root, palette, 'locally edited palette\n');
  assert.match(
    run(root, ['colorway', 'remove', '--all'], 1),
    /palette\.tokens\.json/,
  );
  assert.equal(read(root, dawn), 'dawn\n');
  put(root, palette, 'palette\n');
  assert.ok(run(root, ['colorway', 'remove', '--all']).includes(rebuild));
  assert.equal(existsSync(join(root, dawn)), false);
  assert.equal(existsSync(join(root, palette)), false);
  assert.equal(read(root, custom), 'project colorway\n');
});
