/**
 * @file Use written release notes when available, keeping the comparison link.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateNotes as generateChangelog } from '@semantic-release/release-notes-generator';

export async function generateNotes(pluginConfig, context) {
  const generated = await generateChangelog(pluginConfig, context);
  const path = join(
    context.cwd,
    'docs',
    'releases',
    `${context.nextRelease.version}.md`,
  );

  let written;
  try {
    written = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return generated;
    throw error;
  }

  const [heading] = generated.split(/\r?\n/, 1);
  const body = written
    .replaceAll('\r\n', '\n')
    .trimStart()
    .replace(/^#[ \t]+.*\n?/, '')
    .trim();
  return `${heading}\n\n${body}\n`;
}
