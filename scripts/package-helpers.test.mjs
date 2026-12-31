/**
 * @file Check both formats of npm pack --json output.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePackJson } from './package-helpers.mjs';

const manifest = {
  name: '@emulsify/cli',
  filename: 'emulsify-cli.tgz',
  files: [{ path: 'dist/index.js' }],
};

test('reads one package from both the npm 11 array and npm 12 object', () => {
  for (const result of [[manifest], { [manifest.name]: manifest }]) {
    assert.deepEqual(
      parsePackJson({ stdout: JSON.stringify(result) }),
      manifest,
    );
  }
});

test('rejects malformed, empty and multiple pack results', (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const parse = (stdout) =>
    parsePackJson({ command: 'npm', args: ['pack', '--json'], stdout });
  assert.throws(() => parse('invalid'), /Unable to parse npm pack JSON/);
  for (const result of [null, 'x', [], {}]) {
    assert.throws(
      () => parse(JSON.stringify(result)),
      /one package, received 0/,
    );
  }
  for (const result of [[manifest, manifest], { a: manifest, b: manifest }]) {
    assert.throws(
      () => parse(JSON.stringify(result)),
      /one package, received 2/,
    );
  }
});
