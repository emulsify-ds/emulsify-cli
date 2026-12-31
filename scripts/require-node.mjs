#!/usr/bin/env node

/**
 * @file Stop builds and tests on a Node.js version the package does not support.
 */

import { readFileSync } from 'node:fs';
import semver from 'semver';

const { engines } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

if (!semver.satisfies(process.versions.node, engines.node)) {
  console.error(
    `Emulsify CLI needs Node.js ${engines.node}, but this is ${process.version}. Run "nvm use", or install the version in .nvmrc, then retry.`,
  );
  process.exitCode = 1;
}
