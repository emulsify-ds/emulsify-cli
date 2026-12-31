import assert from 'node:assert/strict';
import { join } from 'node:path';
import { before, test } from 'node:test';
import {
  addExtraCheckouts,
  designFixtureContext,
  installSystem,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';
import { hasPty, runPtyPrompt } from './pty-prompt.mjs';

before(addExtraCheckouts);

test(
  'component list --json emits a single JSON object even in a terminal',
  { skip: hasPty ? false : 'Requires python3 and a POSIX PTY' },
  () => {
    const root = writeProjectConfig('component-list-terminal');
    installSystem(root);
    const { cli, environment } = designFixtureContext();
    const result = runPtyPrompt(
      [process.execPath, cli, 'component', 'list', '--json'],
      [],
      { cwd: root, env: environment },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      available: [],
      installed: [],
    });
  },
);

test('component list follows the lock and reports both lists as JSON on cache misses and refreshes', () => {
  const root = writeProjectConfig('component-list');
  installSystem(root, [], 0, 'extras');
  const available = ['card', 'carousel', 'frame'];
  const original = read(root, 'emulsify.lock.json');
  put(root, 'src/components/frame/local.js', 'project file');

  const list = run(root, ['component', 'list']);
  assert.match(list, /card +installed +· +required/);
  assert.match(list, /carousel +needs frame/);
  assert.doesNotMatch(list, /frame +installed/);
  const installed = run(join(root, 'src'), ['component', 'ls', '--installed']);
  assert.match(installed, /card +installed/);
  assert.match(installed, /1 component across 1 structure/);
  assert.doesNotMatch(installed, /carousel|frame/);

  run(root, ['cache', 'clear']);
  for (const flags of [[], ['--refresh', '--installed']]) {
    const output = run(root, ['component', 'list', '--json', ...flags]);
    assert.deepEqual(JSON.parse(output), { available, installed: ['card'] });
  }
  assert.equal(read(root, 'emulsify.lock.json'), original);
  run(root, ['component', 'install', 'carousel', '--force', '--skip-npm']);
  assert.deepEqual(JSON.parse(run(root, ['component', 'list', '--json'])), {
    available,
    installed: available,
  });
});
