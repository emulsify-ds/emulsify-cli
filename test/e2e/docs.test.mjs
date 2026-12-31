/**
 * @file Checks command documentation, relative links, and license metadata.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const cli = join(root, 'dist', 'index.js');
const groups = ['system', 'component', 'skin', 'colorway', 'extra', 'cache'];

const read = (path) =>
  readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n');

const help = (...args) =>
  execFileSync(process.execPath, [cli, ...args, '--help'], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });

function subcommands(group) {
  const [, list = ''] = help(group).split('\nCommands:\n');
  return [...list.matchAll(/^ {2}([a-z][a-z-]*)/gm)]
    .map(([, name]) => name)
    .filter((name) => name !== 'help')
    .map((name) => `${group} ${name}`);
}

const commands = groups.flatMap(subcommands);

test('the docs cover every command group', () => {
  const declared = [
    ...read('src/program.ts').matchAll(
      /= program\n\s+\.command\('([a-z-]+)'\)/g,
    ),
  ].map(([, name]) => name);

  assert.deepEqual(declared.sort(), [...groups].sort());
});

for (const command of commands) {
  test(`the docs cover "${command}"`, () => {
    for (const path of ['README.md', 'docs/emulsify-info-cli-updates.md']) {
      assert.match(
        read(path),
        new RegExp(`^\\| \`emulsify ${command}[ \`]`, 'm'),
        `${path} needs a command table row for "emulsify ${command}".`,
      );
    }

    const [, afterHeading] = read('docs/cli-reference.md').split(
      `\n## \`${command}\`\n`,
    );
    assert.ok(
      afterHeading,
      `docs/cli-reference.md needs a "${command}" section.`,
    );

    const section = afterHeading.split('\n## ')[0];
    const flags = help(...command.split(' ')).match(/--[a-z][A-Za-z-]*/g);
    for (const flag of new Set(flags)) {
      if (flag === '--help') continue;
      assert.ok(
        section.includes(flag),
        `The "${command}" section of docs/cli-reference.md needs ${flag}.`,
      );
    }
  });
}

test('the package metadata, README, and license text agree', () => {
  const { license } = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));

  assert.equal(license, 'GPL-2.0-or-later');
  assert.equal(lock.packages[''].license, license);
  assert.match(
    read('LICENSE').split('\n', 2).join('\n'),
    /^[ \t]*GNU GENERAL PUBLIC LICENSE\n[ \t]*Version 2, June 1991$/,
  );

  const [, afterHeading] = read('README.md').split('\n## License\n');
  assert.ok(afterHeading, 'README.md needs a License section.');
  const section = afterHeading.split('\n## ')[0];
  assert.match(
    section.replace(/\s+/g, ' '),
    /GNU General Public License, version 2 or, at your option, any later version\./,
  );
  assert.match(section, /\]\((?:\.\/)?LICENSE\)/);
});

test('relative links in the docs resolve', () => {
  const pages = [
    ...readdirSync(root).filter((name) => name.endsWith('.md')),
    ...readdirSync(join(root, 'docs'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `docs/${name}`),
  ];
  const anchors = (path) =>
    [...readFileSync(path, 'utf8').matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
      heading
        .trim()
        .toLowerCase()
        .replace(/[^\w\- ]/g, '')
        .replaceAll(' ', '-'),
    );

  for (const page of pages) {
    for (const [, link] of read(page).matchAll(
      /\]\((?!https?:|mailto:)([^)\s]+)\)/g,
    )) {
      const [path, anchor] = link.split('#');
      const target = path
        ? resolve(root, dirname(page), path)
        : join(root, page);
      assert.ok(existsSync(target), `${page} links to missing ${link}.`);
      if (anchor && target.endsWith('.md')) {
        assert.ok(
          anchors(target).includes(anchor),
          `${page} links to #${anchor}, which ${relative(root, target)} does not have.`,
        );
      }
    }
  }
});
