/**
 * @file Check written and generated release notes with the real generator.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generateNotes as generateChangelog } from '@semantic-release/release-notes-generator';
import { generateNotes } from './release-notes.mjs';

const options = { preset: 'angular', host: 'https://example.org' };

function release(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'emulsify-cli-notes-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'docs', 'releases'), { recursive: true });
  return {
    cwd,
    options: {
      repositoryUrl: 'https://github.com/emulsify-ds/emulsify-cli.git',
    },
    lastRelease: { gitTag: 'v1.0.0' },
    nextRelease: { gitTag: 'v1.1.0', version: '1.1.0' },
    commits: [{ hash: 'abcdef123456', message: 'feat: a squash summary' }],
  };
}

test('keeps the generated notes unchanged without a matching version file', async (t) => {
  const context = release(t);
  writeFileSync(join(context.cwd, 'docs', 'releases', '1.0.0.md'), 'Old notes');
  const notes = await generateNotes(options, context);
  assert.equal(notes, await generateChangelog(options, context));
  assert.match(notes, /a squash summary/);
});

test('keeps only the generated comparison heading above the written body', async (t) => {
  const context = release(t);
  const body =
    '## Highlights\n\nInstall a system.\n\n## Migration\n\nUpdate the CLI.';
  writeFileSync(
    join(context.cwd, 'docs', 'releases', '1.1.0.md'),
    `# CLI 1.1.0\n\n${body}\n`.replaceAll('\n', '\r\n'),
  );
  const [heading] = (await generateChangelog(options, context)).split('\n');
  assert.ok(
    heading.includes(
      'https://example.org/emulsify-ds/emulsify-cli/compare/v1.0.0...v1.1.0',
    ),
  );
  assert.equal(
    await generateNotes(options, context),
    `${heading}\n\n${body}\n`,
  );
});

test('preserves a leading section when the file has no title', async (t) => {
  const context = release(t);
  writeFileSync(
    join(context.cwd, 'docs', 'releases', '1.1.0.md'),
    '## Changes\n\nA fix.',
  );
  assert.match(
    await generateNotes(options, context),
    /\n\n## Changes\n\nA fix\.\n$/,
  );
});
