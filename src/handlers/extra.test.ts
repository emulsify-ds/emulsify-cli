import type { EmulsifyVariant } from '@emulsify-cli/config';
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import log from '../lib/log.js';
import { note } from '../lib/session.js';
import {
  applyComponentNpmInstall,
  confirmComponentNpmInstall,
  prepareComponentNpmInstall,
  prepareComponentNpmWrite,
} from '../util/project/installComponentNpmDependencies.js';
import {
  installDesignAssets,
  loadDesignContext,
  removeDesignAssets,
  type DesignContext,
} from './designInstall.js';
import { extraAdd, extraList, extraRemove } from './extra.js';

jest.mock('node:fs/promises', () => ({ lstat: jest.fn() }));
jest.mock('../lib/log', () => jest.fn());
jest.mock('../lib/session', () => ({
  markSessionMayHaveChanges: jest.fn(),
  note: jest.fn(),
}));
jest.mock('../util/project/installComponentNpmDependencies', () => ({
  applyComponentNpmInstall: jest.fn(),
  confirmComponentNpmInstall: jest.fn(),
  prepareComponentNpmInstall: jest.fn(),
  prepareComponentNpmWrite: jest.fn(),
}));
jest.mock('./designInstall', () => ({
  installDesignAssets: jest.fn(),
  loadDesignContext: jest.fn(),
  removeDesignAssets: jest.fn(),
}));

const root = resolve('extra-project');
const configPath = join(root, 'project.emulsify.json');
const components = [
  { name: 'unrelated', required: true, structure: 'components' },
  { name: 'card', dependency: ['button'], structure: 'components' },
  { name: 'button', structure: 'components' },
];
const variant: EmulsifyVariant = {
  platform: 'none',
  components,
  structureImplementations: [{ name: 'components', directory: 'src' }],
  extras: {
    groups: [
      { name: 'demos', label: 'Examples', setup: 'See the examples.' },
      { name: 'notes', label: 'Notes' },
      { name: 'empty', label: 'Empty' },
    ],
    items: [
      {
        name: 'intro',
        group: 'notes',
        label: 'Intro',
        description: 'Start here.',
        files: [{ path: 'intro.md' }],
      },
      {
        name: 'hero',
        group: 'demos',
        label: 'Hero',
        description: 'Try it.',
        dependency: ['card'],
        directories: [{ path: 'demo', destinationPath: 'examples' }],
      },
      {
        name: 'cta',
        group: 'demos',
        label: 'CTA',
        description: 'Click me.',
        dependency: ['button'],
        files: [{ path: 'cta.js' }],
      },
    ],
  },
};

function setContext(owners: string[], variantConf = variant) {
  jest.mocked(loadDesignContext).mockResolvedValue({
    configPath,
    systemConf: { name: 'sample' },
    variantConf,
    installedOwners: new Set(owners),
    systemLock: { installedOwners: owners, files: {} },
    transaction: { projectRoot: root },
  } as DesignContext);
}

beforeEach(() => {
  jest.resetAllMocks();
  setContext([]);
  jest.mocked(installDesignAssets).mockResolvedValue(true);
});

it('lists nonempty groups and their items in manifest order', async () => {
  setContext(['extra:hero']);
  await extraList();
  expect(jest.mocked(log).mock.calls.map(([, text]) => text)).toEqual([
    'Examples (demos)',
    '  hero (installed) · Hero — Try it.',
    '  cta (available) · CTA — Click me.',
    'Notes (notes)',
    '  intro (available) · Intro — Start here.',
  ]);
});

it('requires declared extras and valid names before planning changes', async () => {
  await expect(extraAdd([])).rejects.toThrow('Pass extra or group');
  await expect(extraRemove([])).rejects.toThrow('--all');
  await expect(extraRemove(['intro'], { all: true })).rejects.toThrow(
    'not both',
  );
  await expect(extraAdd(['demos', 'unknown'])).rejects.toThrow(
    'Unknown extra or group "unknown"',
  );
  await expect(extraRemove(['all'])).rejects.toThrow(
    'Unknown extra or group "all"',
  );
  await expect(extraAdd(['empty'])).resolves.toMatch('no extras');
  setContext([], { ...variant, extras: undefined });
  await expect(extraList()).rejects.toThrow('does not declare extras');
  expect(installDesignAssets).not.toHaveBeenCalled();
  expect(removeDesignAssets).not.toHaveBeenCalled();
});

it('reviews only missing dependencies and includes the npm write in the same transaction', async () => {
  setContext(['component:card']);
  (lstat as jest.Mock).mockResolvedValue({ isDirectory: () => true });
  const npmWrite = {
    path: join(root, 'package.json'),
    contents: '{}',
    expectedContents: '',
  };
  jest.mocked(confirmComponentNpmInstall).mockResolvedValue(true);
  jest.mocked(prepareComponentNpmWrite).mockReturnValue(npmWrite);

  await expect(
    extraAdd(['hero', 'demos', 'intro'], { yes: true, discardChanges: true }),
  ).resolves.toMatch('Restart Storybook');
  expect(lstat).toHaveBeenCalledWith(join(root, 'src/card'));
  expect(prepareComponentNpmInstall).toHaveBeenCalledWith(
    'sample',
    [components[2]],
    configPath,
    false,
  );
  expect(confirmComponentNpmInstall).toHaveBeenCalledWith(
    undefined,
    false,
    true,
    expect.any(String),
  );
  expect(installDesignAssets).toHaveBeenCalledWith(
    expect.anything(),
    expect.any(Array),
    ['extra:intro', 'extra:hero', 'extra:cta'],
    { components: ['button'], npmWrite, yes: true, discardChanges: true },
  );
  expect(note).toHaveBeenCalledWith('button', 'Also installed');
  expect(log).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith('info', 'See the examples.');
});

it('restores a missing folder, skips npm on request and stops on cancellation', async () => {
  setContext(['component:button']);
  (lstat as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error(), { code: 'ENOENT' }),
  );
  jest.mocked(installDesignAssets).mockResolvedValue(false);
  await expect(extraAdd(['hero'], { skipNpm: true })).resolves.toMatch(
    'cancelled',
  );
  expect(prepareComponentNpmInstall).toHaveBeenCalledWith(
    'sample',
    components.slice(1),
    configPath,
    true,
  );
  expect(applyComponentNpmInstall).not.toHaveBeenCalled();
  expect(note).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();

  (lstat as jest.Mock).mockRejectedValueOnce(new Error('denied'));
  await expect(extraAdd(['hero'])).rejects.toThrow('denied');
  expect(installDesignAssets).toHaveBeenCalledTimes(1);
});

it('does not report components or setup for a standalone extra', async () => {
  await expect(extraAdd(['intro'])).resolves.toMatch(
    'Installed extras: intro.',
  );
  expect(note).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});

it('removes installed group members but requires every explicitly named extra', async () => {
  setContext(['extra:hero', 'extra:intro']);
  await expect(extraRemove(['demos', 'cta'])).rejects.toThrow(
    '"cta" is not installed',
  );
  expect(removeDesignAssets).not.toHaveBeenCalled();
  await expect(extraRemove(['demos'])).resolves.toMatch('Kept all components');
  expect(removeDesignAssets).toHaveBeenCalledWith(
    expect.anything(),
    ['extra:hero'],
    ['examples'],
  );
  await extraRemove([], { all: true });
  expect(removeDesignAssets).toHaveBeenLastCalledWith(
    expect.anything(),
    ['extra:intro', 'extra:hero'],
    ['intro.md', 'examples'],
  );
  setContext([]);
  await expect(extraRemove([], { all: true })).resolves.toMatch(
    'No matching extras',
  );
  expect(removeDesignAssets).toHaveBeenCalledTimes(2);
});
