import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import type { EmulsifyProjectConfiguration } from '@emulsify-cli/config';
import CliError from '../../lib/CliError.js';
import type { ProjectWrite } from './installTransaction.js';

/** Guard the configuration that was used to plan this installation. */
export default async function planProjectConfigWrite(
  path: string,
  current: EmulsifyProjectConfiguration,
  update?: Partial<EmulsifyProjectConfiguration>,
): Promise<ProjectWrite> {
  const expectedContents = await readFile(path, 'utf8');
  if (!isDeepStrictEqual(JSON.parse(expectedContents), current)) {
    throw new CliError(
      'project.emulsify.json changed during installation. Review it and retry.',
    );
  }
  return {
    path,
    expectedContents,
    contents: update
      ? JSON.stringify({ ...current, ...update }, null, 2) + '\n'
      : expectedContents,
  };
}
