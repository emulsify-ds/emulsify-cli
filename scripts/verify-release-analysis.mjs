#!/usr/bin/env node

/**
 * @file Preview the squash commit or the history that semantic-release will see.
 */

import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import conventional from '@commitlint/config-conventional';
import semver from 'semver';
import releaseAnalysis from '../config/release-analysis.cjs';
import releaseConfig from '../release.config.cjs';
import { generateNotes } from './release-notes.mjs';
import {
  analyzeReleaseType,
  getCommitHash,
  getCommitsInRange,
  getLatestReleaseTag,
} from './release-history.mjs';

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
      // Link the preview to the reviewed head until the squash commit exists.
      { message: title, hash: getCommitHash(cwd, head) },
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

function previewNotes({ releaseTag, releaseType, predictedVersion, commits }) {
  return generateNotes(releaseAnalysis.releaseNotesOptions, {
    cwd: process.cwd(),
    options: { repositoryUrl: releaseConfig.repositoryUrl },
    commits,
    lastRelease: { gitTag: releaseTag, version: releaseTag.slice(1) },
    nextRelease: {
      type: releaseType,
      version: predictedVersion,
      gitTag: `v${predictedVersion}`,
    },
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string' },
      title: { type: 'string' },
      'squash-title': { type: 'string' },
      notes: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'Usage: npm run release:analyze -- [--base origin/main] [--head HEAD] [--title <squash title>] [--notes]',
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
  let summary = prediction.message;
  if (
    prediction.predictedVersion &&
    (values.notes || env.GITHUB_STEP_SUMMARY)
  ) {
    const notes = await previewNotes(prediction);
    summary += `\n\n${notes}`;
    if (values.notes) console.log(`\n${notes}`);
  }
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
