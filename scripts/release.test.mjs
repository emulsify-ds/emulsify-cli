/**
 * @file Exercise release guards without running the release engine.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveEnvCi } from '@semantic-release/core';
import { releaseOptions } from './release.mjs';

function github(event = 'push') {
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: event,
    GITHUB_REF: 'refs/heads/main',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://example.invalid/token',
  };
  return { env, envCi: resolveEnvCi({ env }) };
}

const unexpectedNpm = () => assert.fail('Should not check npm here');

for (const event of ['pull_request', 'pull_request_target']) {
  test(`refuses ${event} even in dry-run mode`, () => {
    for (const args of [[], ['--dry-run']]) {
      assert.throws(
        () => releaseOptions(github(event), args, unexpectedNpm),
        /pull request/,
      );
    }
  });
}

test('requires an explicit dry run outside CI', () => {
  const local = { envCi: { isCi: false }, env: {} };
  assert.throws(() => releaseOptions(local, [], unexpectedNpm), /--dry-run/);
  assert.deepEqual(releaseOptions(local, ['--dry-run'], unexpectedNpm), {
    dryRun: true,
  });
});

test('rejects a misspelled dry-run flag even in trusted CI', () => {
  assert.throws(() => releaseOptions(github(), ['--dryrun'], unexpectedNpm), {
    code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION',
  });
});

test('CI needs the OIDC request URL only for a real release', () => {
  const context = github();
  delete context.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  assert.throws(
    () => releaseOptions(context, [], unexpectedNpm),
    /ACTIONS_ID_TOKEN_REQUEST_URL/,
  );
  assert.deepEqual(releaseOptions(context, ['--dry-run'], unexpectedNpm), {
    dryRun: true,
  });
});

test('requires npm 11.5.1 or later for Trusted Publishing', () => {
  for (const version of ['11.5.0', '11.5.1-rc.1', 'unknown']) {
    assert.throws(
      () => releaseOptions(github(), [], () => version),
      /npm 11\.5\.1/,
    );
  }
  for (const version of ['11.5.1', '11.10.0', '12.0.0']) {
    assert.deepEqual(
      releaseOptions(github(), [], () => version),
      {
        dryRun: false,
      },
    );
  }
});
