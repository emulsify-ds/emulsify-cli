import { join, resolve } from 'node:path';
import log from '../../lib/log.js';
import loadJsonFile from '../fs/loadJsonFile.js';
import checkSystemRequirements from './checkSystemRequirements.js';

jest.mock('../../lib/log', () => jest.fn());
jest.mock('../fs/loadJsonFile', () => jest.fn());

const read = jest.mocked(loadJsonFile);
const project = resolve('starter');
const core = '@emulsify/core';
const system = { name: 'example', requires: { [core]: '>=5.0.0' } };

beforeEach(() => {
  jest.resetAllMocks();
});

it('does not read package files when the system declares no requirements', async () => {
  await checkSystemRequirements(project, { name: 'example' });
  await checkSystemRequirements(project, { name: 'example', requires: {} });
  expect(read).not.toHaveBeenCalled();
});

it('checks the running Node.js version without looking for an npm package', async () => {
  const node = process.versions.node;
  await checkSystemRequirements(project, {
    ...system,
    requires: { node: `>=${node}` },
  });
  await expect(
    checkSystemRequirements(project, {
      ...system,
      requires: { node: `>${node}` },
    }),
  ).rejects.toMatchObject({
    exitCode: 1,
    message: [
      `The "example" system requires Node.js >${node}. You're running Node.js ${node}.`,
      `Switch to Node.js >${node} and try again.`,
    ].join('\n'),
  });
  expect(read).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});

it('reports both fixes and only includes packages in the npm command', async () => {
  read.mockResolvedValueOnce({ version: '4.9.1' });
  await expect(
    checkSystemRequirements(project, {
      ...system,
      requires: { node: '<20', ...system.requires },
    }),
  ).rejects.toMatchObject({
    exitCode: 1,
    message: [
      `The "example" system requires Node.js <20. You're running Node.js ${process.versions.node}.`,
      'Switch to Node.js <20 and try again.',
      'The "example" system requires @emulsify/core >=5.0.0. This project has @emulsify/core 4.9.1 installed.',
      'Run npm install "@emulsify/core@>=5.0.0" and try again.',
      'To install an earlier system version, use --repository <url> with --checkout <tag>.',
    ].join('\n'),
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it.each(['5.0.0', '5.0.0-rc.1', '5.0.0-dev+git.abcdef', '5.1.2'])(
  'uses installed version %s without consulting the dependency declaration',
  async (version) => {
    read.mockResolvedValueOnce({ version });
    await checkSystemRequirements(project, system);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(
      join(project, 'node_modules', core, 'package.json'),
    );
    expect(log).not.toHaveBeenCalled();
  },
);

it('reports all mismatches and a single quoted install command', async () => {
  read
    .mockResolvedValueOnce({ version: '4.9.1' })
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ devDependencies: { storybook: '^7.4 || ^9' } });
  await expect(
    checkSystemRequirements(project, {
      ...system,
      requires: { ...system.requires, storybook: '^9 || ^10' },
    }),
  ).rejects.toMatchObject({
    exitCode: 1,
    message: [
      'The "example" system requires @emulsify/core >=5.0.0. This project has @emulsify/core 4.9.1 installed.',
      'The "example" system requires storybook ^9 || ^10. This project declares storybook ^7.4 || ^9 in package.json (minimum 7.4.0).',
      'Run npm install "@emulsify/core@>=5.0.0" "storybook@^9 || ^10" and try again.',
      'To install an earlier system version, use --repository <url> with --checkout <tag>.',
    ].join('\n'),
  });
  expect(log).not.toHaveBeenCalled();
});

it('reads the manifest just once and compares range minima as releases', async () => {
  read.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
    dependencies: { [core]: '^5.0.0-beta.1' },
    optionalDependencies: { editor: '>=3 <4' },
    peerDependencies: { storybook: '~8.3' },
  });
  await checkSystemRequirements(project, {
    ...system,
    requires: { ...system.requires, editor: '^3', storybook: '8.x' },
  });
  expect(
    read.mock.calls.filter(([path]) => path === join(project, 'package.json')),
  ).toHaveLength(1);
  expect(log).not.toHaveBeenCalled();
});

it.each([
  undefined,
  {},
  { dependencies: { [core]: 'git+https://example.com/core.git#main' } },
])(
  'warns and continues when the project metadata has no usable version (%j)',
  async (manifest) => {
    read.mockResolvedValueOnce(undefined).mockResolvedValueOnce(manifest);
    await checkSystemRequirements(project, system);
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('requires @emulsify/core >=5.0.0'),
    );
  },
);
