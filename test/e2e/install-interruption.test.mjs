/**
 * @file Interrupt a system install after its first file has landed.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { cpSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  designFixtureContext,
  installSystem,
  put,
  read,
  writeProjectConfig,
} from './design-fixture.mjs';

const posixOnly = { skip: process.platform === 'win32' };
const firstFile = 'assets/fonts/shared/sample.txt';
const preload = new URL('./interrupt-install.mjs', import.meta.url).href;

function snapshot(root) {
  return readdirSync(root, { recursive: true })
    .sort()
    .map((name) => {
      const path = join(root, name);
      const stat = lstatSync(path);
      return [name, stat.mode, stat.isFile() ? readFileSync(path) : null];
    });
}

function writeStarterFile(root) {
  const original = 'starter font\n';
  put(root, firstFile, original);
  put(
    root,
    'emulsify.lock.json',
    JSON.stringify({
      repository: 'https://example.test/starter.git',
      checkout: 'main',
      installedOwners: [],
      files: {
        [firstFile]: { sha256: hash('sha256', original), owners: [] },
      },
    }),
  );
}

function interrupt(root, signal, target = firstFile) {
  const { cli, environment, repository } = designFixtureContext();
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      preload,
      cli,
      'system',
      'install',
      '--repository',
      repository,
      '--checkout',
      'main',
      '--yes',
    ],
    {
      cwd: root,
      env: {
        ...environment,
        EMULSIFY_E2E_FIRST_FILE: target,
        EMULSIFY_E2E_SIGNAL: signal,
      },
      encoding: 'utf8',
      timeout: 15_000,
      killSignal: 'SIGKILL',
    },
  );
  if (result.error) throw result.error;
  return result;
}

for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
]) {
  test(
    `${signal} rolls back the whole project and allows a retry`,
    posixOnly,
    () => {
      const root = writeProjectConfig(`stop-${signal.toLowerCase()}`);
      if (signal === 'SIGINT') writeStarterFile(root);
      const before = snapshot(root);
      const result = interrupt(root, signal);
      assert.equal(result.status, code, result.stdout + result.stderr);
      assert.match(
        result.stderr,
        /Stopped before the install finished\. Your project is unchanged\./,
      );
      assert.deepEqual(snapshot(root), before);

      installSystem(root);
      assert.equal(read(root, firstFile), 'shared font\n');
      assert.ok(
        !readdirSync(root).some((name) =>
          name.startsWith('.emulsify-install-'),
        ),
      );
    },
  );
}

for (const target of [firstFile, 'project.emulsify.json']) {
  test(
    `retry after SIGKILL at ${target} matches an uninterrupted install`,
    posixOnly,
    () => {
      const root = writeProjectConfig(
        target === firstFile ? 'killed' : 'killed-config',
      );
      if (target === firstFile) writeStarterFile(root);
      const control = root + '-control';
      cpSync(root, control, { recursive: true });
      installSystem(control);
      const result = interrupt(root, 'SIGKILL', target);
      assert.equal(result.signal, 'SIGKILL', result.stdout + result.stderr);
      assert.equal(read(root, firstFile), 'shared font\n');
      assert.ok(readdirSync(root).includes('.emulsify-install-running'));

      const output = installSystem(root);
      assert.match(output, /earlier install stopped before it finished/i);
      assert.match(output, /0 kept/);
      assert.deepEqual(snapshot(root), snapshot(control));
    },
  );
}
