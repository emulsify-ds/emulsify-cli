jest.unmock('./pathExists.js');

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pathExists from './pathExists.js';

describe('pathExists', () => {
  it('recognizes directories and files and returns false for a missing path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'emulsify-path-exists-'));
    const file = join(directory, 'component.twig');
    try {
      await expect(pathExists(directory)).resolves.toBe(true);
      await expect(pathExists(file)).resolves.toBe(false);
      await writeFile(file, '');
      await expect(pathExists(file)).resolves.toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
