jest.mock('node:fs/promises', () => ({ readFile: jest.fn() }));

import { readFile } from 'node:fs/promises';
import type { EmulsifyProjectConfiguration } from '@emulsify-cli/config';
import planProjectConfigWrite from './planProjectConfigWrite.js';

const path = '/project/project.emulsify.json';
const config: EmulsifyProjectConfiguration = {
  project: { name: 'Example', machineName: 'example', platform: 'none' },
  starter: { repository: 'https://example.test/starter.git' },
};
const source = JSON.stringify(config);
const system = {
  repository: 'https://example.test/system.git',
  checkout: 'main',
};

it('plans a content guard or a scoped config update', async () => {
  jest.mocked(readFile).mockResolvedValue(source);
  await expect(planProjectConfigWrite(path, config)).resolves.toEqual({
    path,
    expectedContents: source,
    contents: source,
  });
  await expect(
    planProjectConfigWrite(path, config, { system }),
  ).resolves.toEqual({
    path,
    expectedContents: source,
    contents: JSON.stringify({ ...config, system }, null, 2) + '\n',
  });
});

it('refuses to write config based on a stale install plan', async () => {
  jest
    .mocked(readFile)
    .mockResolvedValue(JSON.stringify({ ...config, system }));
  await expect(planProjectConfigWrite(path, config)).rejects.toThrow(
    'project.emulsify.json changed during installation',
  );
});
