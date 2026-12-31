#!/usr/bin/env node

/**
 * @file Preview the squash commit or the history that semantic-release will see.
 */

import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import conventional from '@commitlint/config-conventional';
import semver from 'semver';
import {
  analyzeReleaseType,
  getCommitsInRange,
  getLatestReleaseTag,
} from './version-develop.mjs';

const types = conventional.rules['type-enum'][2];
const levels = [null, 'patch', 'minor', 'major'];

async function checkTitle(title, commits, cwd) {
  const header = /^([a-z]+)(?:\([^\r\n()]+\))?!?: \S.*$/.exec(title);
  if (!header || !types.includes(header[1])) {
    throw new Error(
      'Use a conventional pull request title such as "fix: repair the install" or "docs: update the guide".',
    );
  }

  const titleType = await analyzeReleaseType([{ message: title }], cwd);
  const required = await analyzeReleaseType(commits, cwd);
  if (levels.indexOf(titleType) < levels.indexOf(required)) {
    throw new Error(
      `The title predicts ${titleType ? `a ${titleType} release` : 'no release'}, but the pull request commits require at least a ${required} release. Change the title before merging.`,
    );
  }
}

async function predictRelease({
  cwd,
  base = 'origin/main',
  head = 'HEAD',
  title,
}) {
  const releaseTag = getLatestReleaseTag({ cwd, base });
  let commits;
  if (title === undefined) {
    commits = getCommitsInRange({ cwd, from: releaseTag, to: head });
  } else {
    // Only the PR commits set the minimum. Unreleased base commits survive a squash.
    const changes = getCommitsInRange({ cwd, from: base, to: head });
    await checkTitle(title, changes, cwd);
    commits = [
      { message: title },
      ...getCommitsInRange({ cwd, from: releaseTag, to: base }),
    ];
  }

  const releaseType = await analyzeReleaseType(commits, cwd);
  const predictedVersion = releaseType && semver.inc(releaseTag, releaseType);
  const message = predictedVersion
    ? `Merging this publishes ${predictedVersion} (${releaseType}, after ${releaseTag}).`
    : 'Merging this publishes nothing.';
  return { releaseTag, releaseType, predictedVersion, commits, message };
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string' },
      title: { type: 'string' },
      'squash-title': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'Usage: npm run release:analyze -- [--base origin/main] [--head HEAD] [--title <squash title>]',
    );
    return;
  }

  const env = process.env;
  const prediction = await predictRelease({
    cwd: process.cwd(),
    base: values.base ?? env.RELEASE_FROM ?? env.RELEASE_BASE,
    head: values.head ?? env.RELEASE_TO ?? env.RELEASE_HEAD,
    title:
      values.title ??
      values['squash-title'] ??
      env.RELEASE_SQUASH_MESSAGE ??
      env.RELEASE_SQUASH_TITLE,
  });
  console.log(prediction.message);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${prediction.message}\n`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
