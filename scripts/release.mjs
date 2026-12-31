/**
 * @file Check the publish environment before semantic-release can create a tag.
 */

import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import release, * as core from '@semantic-release/core';
import semver from 'semver';

const npmVersion = () =>
  execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim();

export function releaseOptions({ envCi, env }, args, readNpm = npmVersion) {
  const { values } = parseArgs({
    args,
    options: { 'dry-run': { type: 'boolean' } },
  });
  if (envCi.isPr) throw new Error('Releases cannot run in a pull request.');
  if (values['dry-run']) return { dryRun: true };
  if (!envCi.isCi) throw new Error('Outside CI, use --dry-run.');
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL?.trim()) {
    throw new Error(
      'Trusted Publishing requires ACTIONS_ID_TOKEN_REQUEST_URL. Check id-token: write.',
    );
  }
  const version = readNpm();
  if (!semver.satisfies(version, '>=11.5.1')) {
    throw new Error(
      `Trusted Publishing requires npm 11.5.1 or later. Found ${version}.`,
    );
  }
  return { dryRun: false };
}

if (import.meta.main) {
  const { env, stdout, stderr } = process;
  const context = { cwd: process.cwd(), env, stdout, stderr };
  context.envCi = core.resolveEnvCi(context);
  context.logger = core.getLogger(context);
  const runtime = releaseOptions(context, process.argv.slice(2));
  const { options, plugins } = await core.resolveConfig(context, runtime, {
    buildPlugins: true,
  });
  await release({ context: { ...context, options }, plugins });
}
