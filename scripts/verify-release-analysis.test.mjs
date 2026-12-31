/**
 * @file Exercise release predictions against isolated Git histories.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import releaseAnalysis from '../config/release-analysis.cjs';
import releaseConfig from '../release.config.cjs';
import { analyzeReleaseType, getCommitsInRange } from './release-history.mjs';

const script = fileURLToPath(
  new URL('./verify-release-analysis.mjs', import.meta.url),
);
const nothing = 'Merging this publishes nothing.';
const patch = 'Merging this publishes 2.5.2 (patch, after v2.5.1).';
const minor = 'Merging this publishes 2.6.0 (minor, after v2.5.1).';
const major = 'Merging this publishes 3.0.0 (major, after v2.5.1).';

function repository(t, { tag = 'v2.5.1' } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'emulsify-cli-verifier-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (message) => {
    git('add', '.');
    git('commit', '--allow-empty', '-m', message);
  };
  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release-test@example.com');
  writeFileSync(
    join(cwd, 'package.json'),
    '{"name":"fixture","version":"2.5.1"}\n',
  );
  commit('chore: start fixture');
  if (tag) git('tag', tag);
  git('branch', 'base');

  function analyze(args = [], env = {}, expectedStatus = 0) {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [script, ...args],
      {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          RELEASE_FROM: 'base',
          RELEASE_TO: 'HEAD',
          GITHUB_STEP_SUMMARY: '',
          ...env,
        },
      },
    );
    assert.equal(status, expectedStatus, stderr || stdout);
    return (status ? stderr : stdout).trim();
  }

  return { cwd, git, commit, analyze };
}

for (const [commitMessage, title, expected] of [
  ['docs: explain commands', 'docs: update the readme', nothing],
  ['chore(deps-dev): bump jest', 'chore(deps-dev): bump jest', nothing],
  ['fix: repair output', 'fix(cli): repair output', patch],
  ['chore: prepare the feature', 'feat: add a command', minor],
  ['chore: change defaults', 'feat(cli)!: replace defaults', major],
]) {
  test(`"${title}" over "${commitMessage}" — ${expected}`, (t) => {
    const { cwd, git, commit, analyze } = repository(t);
    if (title.startsWith('chore(deps-dev)')) {
      writeFileSync(
        join(cwd, 'package.json'),
        '{"name":"fixture","version":"2.5.1","devDependencies":{"jest":"^30.0.0"}}\n',
      );
    }
    commit(commitMessage);
    assert.equal(analyze(['--title', title]), expected);
    assert.equal(git('status', '--porcelain'), '');
  });
}

for (const [commitMessage, title, reason] of [
  [
    'fix: repair output',
    'docs: update the readme',
    /no release.*at least a patch/,
  ],
  [
    'feat: add a command',
    'fix: repair output',
    /patch release.*at least a minor/,
  ],
  [
    'feat: add a command',
    'feat: add a command [skip release]',
    /no release.*at least a minor/,
  ],
  [
    'fix: change API\n\nBREAKING CHANGE: remove an option',
    'feat: change API',
    /minor release.*at least a major/,
  ],
  [
    'docs: update instructions',
    'Update the readme',
    /conventional pull request title/,
  ],
  [
    'docs: update instructions',
    'update: readme',
    /conventional pull request title/,
  ],
]) {
  test(`rejects "${title}" over "${commitMessage.split('\n')[0]}"`, (t) => {
    const { commit, analyze } = repository(t);
    commit(commitMessage);
    assert.match(analyze(['--title', title], {}, 1), reason);
  });
}

test('publication and prediction share the same analyzer and notes options', () => {
  const [analyzer, notes] = releaseConfig.plugins;
  assert.equal(analyzer[0], '@semantic-release/commit-analyzer');
  assert.equal(analyzer[1], releaseAnalysis.commitAnalyzerOptions);
  assert.equal(notes[0], './scripts/release-notes.mjs');
  assert.equal(notes[1], releaseAnalysis.releaseNotesOptions);
  assert.equal(analyzer[1].parserOpts, notes[1].parserOpts);
});

test('the history preserves complete messages and commit hashes', (t) => {
  const { cwd, git, commit } = repository(t);
  const message = 'fix: adjust output\n\nDetails\n\nBREAKING: remove an option';
  commit(message);
  commit('chore: update scripts');
  assert.deepEqual(getCommitsInRange({ cwd, from: 'base', to: 'HEAD' }), [
    { hash: git('rev-parse', 'HEAD'), message: 'chore: update scripts' },
    { hash: git('rev-parse', 'HEAD~1'), message },
  ]);
});

test('without a title the full history since the tag decides, even with no release', (t) => {
  const { cwd, commit, analyze } = repository(t);
  commit('ci: update workflow');
  commit('fix: defer publication [RELEASE SKIP]');
  const summary = join(cwd, 'summary.md');
  assert.equal(analyze([], { GITHUB_STEP_SUMMARY: summary }), nothing);
  assert.equal(readFileSync(summary, 'utf8'), nothing + '\n');
  commit('feat: add a command');
  commit('fix: correct its output');
  assert.equal(analyze(), minor);
  assert.equal(
    analyze([
      '--base=HEAD~1',
      '--head',
      'HEAD',
      '--title',
      'fix: repair output',
    ]),
    minor,
  );
  assert.match(
    analyze(['--base', 'HEAD~1', '--title', 'docs: explain output'], {}, 1),
    /at least a patch/,
  );
});

test('uses the highest reachable stable tag, ignoring prereleases and unrelated tags', (t) => {
  const { git, commit, analyze } = repository(t, { tag: 'v2.9.0' });
  git('tag', 'v2.10.0');
  git('tag', 'v3.0.0-beta.1');
  git('tag', '3.0.0');
  commit('fix(deps): update a runtime package');
  git('tag', 'v9.0.0');
  assert.equal(
    analyze(),
    'Merging this publishes 2.10.1 (patch, after v2.10.0).',
  );
});

test('fails clearly when stable history is missing', (t) => {
  const { analyze } = repository(t, { tag: null });
  assert.match(
    analyze([], {}, 1),
    /No stable semantic-release tag is reachable/,
  );
});

test('previews the squash title and appends the forecast and notes to the job summary', (t) => {
  const { cwd, commit, analyze } = repository(t);
  commit('feat: original wording');
  const summary = join(cwd, 'summary.md');
  writeFileSync(summary, 'Earlier step\n');
  const args = ['--title', 'feat: reviewed wording'];
  const preview = analyze([...args, '--notes']);
  assert.ok(preview.startsWith(minor));
  assert.match(preview, /compare\/v2\.5\.1\.\.\.v2\.6\.0/);
  assert.match(preview, /reviewed wording.*commit\/[a-f0-9]+/);
  assert.doesNotMatch(preview, /original wording/);
  assert.equal(analyze(args, { GITHUB_STEP_SUMMARY: summary }), minor);
  assert.equal(
    readFileSync(summary, 'utf8').trim(),
    'Earlier step\n' + preview,
  );
});

test('previews the same written notes for a squash and for the actual commits', (t) => {
  const { cwd, commit, analyze } = repository(t);
  mkdirSync(join(cwd, 'docs', 'releases'), { recursive: true });
  writeFileSync(
    join(cwd, 'docs', 'releases', '2.6.0.md'),
    '# Title\n\nWritten notes.',
  );
  commit('feat: new behavior');
  const preview = analyze(['--notes']);
  assert.equal(preview, analyze(['--notes', '--title=feat: a summary']));
  assert.match(
    preview,
    /compare\/v2\.5\.1\.\.\.v2\.6\.0.*\n\nWritten notes\.$/,
  );
});

test('only explicit breaking headers and case-sensitive markers with colons are major', async () => {
  const type = (message) => analyzeReleaseType([{ message }], process.cwd());
  for (const marker of [
    'BREAKING CHANGE:',
    'BREAKING CHANGES:',
    'BREAKING:',
    '* BREAKING:',
  ]) {
    assert.equal(
      await type(`fix: repair output\n\n${marker} replace API`),
      'major',
    );
  }
  for (const prose of [
    'Breaking the work into steps',
    'breaking: a sentence',
    'BREAKING CHANGE without a colon',
  ]) {
    assert.equal(await type(`fix: repair output\n\n${prose}`), 'patch');
  }
  assert.equal(await type('fix!: replace API'), 'major');
  assert.equal(await type('perf(cache): clone less'), 'patch');
});
