/**
 * @file Read complete Git history for the same analyzer used in publication.
 */

import { execFileSync } from 'node:child_process';
import { analyzeCommits } from '@semantic-release/commit-analyzer';
import releaseAnalysis from '../config/release-analysis.cjs';

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function getLatestReleaseTag({ cwd, base }) {
  const tags = git(cwd, [
    'tag',
    `--merged=${base}`,
    '--list',
    'v[0-9]*',
    '--sort=-version:refname',
  ]);
  const stable = /^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;
  const tag = tags.split('\n').find((name) => stable.test(name));
  if (!tag) {
    throw new Error(
      `No stable semantic-release tag is reachable from "${base}".`,
    );
  }
  return tag;
}

export function getCommitHash(cwd, ref) {
  return git(cwd, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${ref}^{commit}`,
  ]).trim();
}

export function getCommitsInRange({ cwd, from, to }) {
  // NUL separates both fields and records, preserving multiline commit bodies.
  const log = git(cwd, [
    'log',
    '-z',
    '--format=%H%x00%B',
    '--end-of-options',
    `${from}..${to}`,
    '--',
  ]);
  const commits = [];
  const fields = log.split('\0');
  for (let i = 0; i + 1 < fields.length; i += 2) {
    commits.push({ hash: fields[i], message: fields[i + 1].trim() });
  }
  return commits;
}

export function analyzeReleaseType(commits, cwd) {
  // semantic-release filters these before analysis, but passes them to the notes plugin.
  return analyzeCommits(releaseAnalysis.commitAnalyzerOptions, {
    commits: commits.filter(
      ({ message }) => !/\[skip\s+release]|\[release\s+skip]/i.test(message),
    ),
    cwd,
    logger: { log: () => {} },
  });
}
