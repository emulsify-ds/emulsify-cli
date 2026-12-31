import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  designFixtureContext,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';

function git(cwd, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Emulsify E2E',
      '-c',
      'user.email=e2e@example.test',
      ...args,
    ],
    {
      cwd,
      env: designFixtureContext().environment,
      encoding: 'utf8',
      stdio: 'pipe',
    },
  ).trim();
}

const checkouts = {
  branch: 'colorways',
  tag: 'v2.0.0',
  commit: '',
};

before(() => {
  const { repository, environment } = designFixtureContext();
  environment.npm_config_offline = 'true';
  environment.npm_config_cache = join(environment.HOME, 'npm-cache');
  const source = fileURLToPath(repository);
  // The starter hook can observe the clone just before init removes .git.
  put(source, 'package.json', '{"name":"checkout-starter","private":true}');
  put(
    source,
    '.cli/init.js',
    [
      "const { execFileSync } = require('node:child_process');",
      "const git = arg => execFileSync('git', ['rev-parse', arg], { encoding: 'utf8' }).trim();",
      "require('node:fs').writeFileSync('../clone.json', JSON.stringify({",
      "  head: git('HEAD'), shallow: git('--is-shallow-repository'),",
      '}));',
    ].join('\n'),
  );
  for (const revision of ['tag', 'commit', 'branch']) {
    put(source, 'base/config.scss', revision);
    git(source, 'add', '.');
    git(source, 'commit', '-m', `test: create ${revision} fixture`);
    if (revision === 'tag')
      git(source, 'tag', '-a', checkouts.tag, '-m', 'Fixture tag');
    if (revision === 'commit')
      checkouts.commit = git(source, 'rev-parse', 'HEAD');
  }
});

for (const kind of Object.keys(checkouts)) {
  test(`checks out a ${kind} in init and on fresh and full system caches`, () => {
    const { repository, environment } = designFixtureContext();
    const source = fileURLToPath(repository);
    const checkout = checkouts[kind];
    const head = git(source, 'rev-parse', `${checkout}^{commit}`);
    const shallow = String(kind !== 'commit');
    // Exercise both a file URL and an ordinary local path.
    const url = kind === 'tag' ? source : repository;
    const root = writeProjectConfig(`clone-${kind}`);
    const starter = `starter${kind}`;
    run(dirname(root), [
      'init',
      starter,
      '--platform',
      'none',
      '--starter',
      url,
      '--checkout',
      checkout,
      '--yes',
    ]);
    const target = join(dirname(root), starter);
    assert.deepEqual(JSON.parse(read(target, 'clone.json')), { head, shallow });
    assert.equal(existsSync(join(target, '.git')), false);

    const install = [
      'system',
      'install',
      '--repository',
      url,
      '--checkout',
      checkout,
      '--yes',
    ];
    run(root, install);
    assert.equal(read(root, 'design/base/_config.scss'), kind);
    const systems = join(environment.HOME, '.emulsify', 'cache', 'systems');
    const cache = readdirSync(systems)
      .map((key) => join(systems, key, 'design-system'))
      .find(
        (path) =>
          JSON.parse(read(path, '.emulsify-cache.json')).checkout === checkout,
      );
    assert.ok(cache);
    assert.equal(git(cache, 'rev-parse', 'HEAD'), head);
    assert.equal(git(cache, 'rev-parse', '--is-shallow-repository'), shallow);

    // Restore full history as in an older cache and prove the clone is reused.
    if (shallow === 'true') git(cache, 'fetch', '--unshallow', 'origin');
    put(cache, '.git/reuse-marker', 'existing clone');
    run(root, ['system', 'detach', '--yes']);
    run(root, install);
    assert.equal(read(root, 'design/base/_config.scss'), kind);
    assert.equal(git(cache, 'rev-parse', '--is-shallow-repository'), 'false');
    assert.equal(read(cache, '.git/reuse-marker'), 'existing clone');
  });
}
