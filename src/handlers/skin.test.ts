import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import log from '../lib/log.js';
import { runInstallTransaction } from '../util/project/installTransaction.js';
import { skinModuleOwnerPrefix } from '../util/project/planCachedInstall.js';
import {
  guardDesignConfig,
  installDesignAssets,
  loadDesignContext,
  readDesignDirectory,
  removeDesignAssets,
  type DesignContext,
} from './designInstall.js';
import { skinAdd, skinList, skinRemove, skinUse } from './skin.js';

jest.mock('node:fs/promises', () => ({
  lstat: jest.fn(),
  readFile: jest.fn(),
}));
jest.mock('../lib/log', () => jest.fn());
jest.mock('../util/project/installTransaction', () => ({
  runInstallTransaction: jest.fn(),
}));
jest.mock('./designInstall', () => ({
  guardDesignConfig: jest.fn(),
  installDesignAssets: jest.fn(),
  loadDesignContext: jest.fn(),
  readDesignDirectory: jest.fn(),
  removeDesignAssets: jest.fn(),
}));

const projectRoot = resolve('project');
const configPath = join(projectRoot, 'project.emulsify.json');
const repository = 'https://example.test/system.git';
const folder = 'design/skins';
const transaction = {
  projectRoot,
  repositoryRoot: resolve('cache'),
  repository,
  checkout: 'next',
  systemName: 'system',
  machineName: 'project',
  expectedLock: null,
};
const directory = (name: string, isDirectory = true) => ({
  name,
  isDirectory: () => isDirectory,
});
const skin = (name: string, directoryName = name) => ({
  name,
  label: name,
  description: `The ${name} skin.`,
  path: `src/skins/${name}`,
  destinationPath: `${folder}/${directoryName}`,
  assets: {},
});
const base = skin('base');
const child = { ...skin('child'), extends: 'base' };
const extra = skin('extra', 'alt-extra');
const system = { repository, checkout: 'next' };
const defaultContext = {
  configPath,
  configContents: '{}\n',
  transaction,
  emulsifyConfig: { system },
  installedOwners: new Set(['skin:base']),
  variantConf: { skins: { default: 'base', items: [base, child, extra] } },
};

const context = jest.mocked(loadDesignContext);
const readDirectory = jest.mocked(readDesignDirectory);
const mockedLstat = lstat as jest.Mock;
const mockedReadFile = readFile as jest.Mock;

function useContext(overrides: Record<string, unknown> = {}) {
  context.mockResolvedValue({
    ...defaultContext,
    ...overrides,
  } as unknown as DesignContext);
}

function active(name: string) {
  return { emulsifyConfig: { system: { ...system, skin: name } } };
}

beforeEach(() => {
  jest.resetAllMocks();
  useContext();
  (readDirectory as jest.Mock).mockResolvedValue([directory('base')]);
  mockedLstat.mockRejectedValue(
    Object.assign(new Error('not found'), { code: 'ENOENT' }),
  );
});

it('rejects commands for a variant without skins', async () => {
  useContext({ variantConf: {} });
  await expect(skinList()).rejects.toThrow('does not declare skins');
});

it('lists managed, active, missing and local skin packages', async () => {
  useContext({
    ...active('personal'),
    installedOwners: new Set(['skin:base', 'skin:child']),
  });
  (readDirectory as jest.Mock).mockResolvedValue([
    directory('token.txt', false),
    directory('.ignore'),
    directory('base'),
    directory('alt-extra'),
    directory('personal'),
    directory('none'),
    directory('not a skin'),
    directory('extra'),
  ]);
  await skinList();

  expect(readDirectory).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith('info', 'Active skin: personal');
  expect(log).toHaveBeenCalledWith(
    'info',
    'base (installed) · base — The base skin.',
  );
  expect(log).toHaveBeenCalledWith(
    'info',
    'child (missing) · child — The child skin.',
  );
  expect(log).toHaveBeenCalledWith(
    'info',
    'extra (project-managed) · extra — The extra skin.',
  );
  expect(log).toHaveBeenCalledWith(
    'info',
    'personal (project-managed, active)',
  );
  expect(log).toHaveBeenCalledTimes(5);
});

it('switches to a present local skin and prints the restart instruction', async () => {
  (readDirectory as jest.Mock).mockResolvedValue([directory('personal')]);
  const writes = [
    { path: configPath, expectedContents: '{}\n', contents: 'updated' },
  ];
  jest.mocked(guardDesignConfig).mockReturnValue(writes);

  await expect(skinUse('personal')).resolves.toBe('Active skin: personal');
  expect(jest.mocked(guardDesignConfig).mock.calls[0][1]).toContain(
    '"skin": "personal"',
  );
  expect(runInstallTransaction).toHaveBeenCalledWith(
    expect.objectContaining({ items: [], projectWrites: writes }),
  );
  expect(log).toHaveBeenCalledWith('info', expect.stringContaining('Restart'));
});

it('checks that a selected package exists and leaves an unchanged selection alone', async () => {
  await expect(skinUse('child')).rejects.toThrow('is not installed');
  useContext(active('none'));
  await expect(skinUse('none')).resolves.toBe('Active skin: none');
  expect(runInstallTransaction).not.toHaveBeenCalled();
  useContext(active('child'));
  await skinUse('base');
  expect(runInstallTransaction).toHaveBeenCalledTimes(1);
});

it('installs the inheritance chain in order and reports cancellation', async () => {
  await expect(skinAdd('none')).rejects.toThrow('emulsify skin use none');
  jest
    .mocked(installDesignAssets)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  await expect(skinAdd('child')).resolves.toMatch('cancelled');
  await expect(
    skinAdd('child', { discardChanges: true, yes: true }),
  ).resolves.toBe('Installed skins: base, child.');
  expect(installDesignAssets).toHaveBeenLastCalledWith(
    expect.objectContaining({ configPath }),
    [
      expect.objectContaining({ owner: 'skin:base' }),
      expect.objectContaining({ owner: 'skin:child' }),
    ],
    ['skin:base', 'skin:child'],
    { discardChanges: true, yes: true },
    [base, child],
  );
});

it('refuses to remove unknown, uninstalled, active and inherited packages', async () => {
  await expect(skinRemove('personal')).rejects.toThrow(
    'Project-managed skins are kept',
  );
  await expect(skinRemove('extra')).rejects.toThrow(
    'Project-managed skins are kept',
  );
  await expect(skinRemove('base')).rejects.toThrow('Cannot remove active skin');
  useContext({
    ...active('none'),
    installedOwners: new Set(['skin:base', 'skin:child']),
  });
  await expect(skinRemove('base')).rejects.toThrow(
    'Installed skins extend it: child',
  );
  expect(removeDesignAssets).not.toHaveBeenCalled();
});

it('protects a skin another project package extends', async () => {
  useContext(active('none'));
  (readDirectory as jest.Mock).mockResolvedValue([
    directory('base'),
    directory('personal'),
  ]);
  mockedLstat.mockResolvedValue({ isFile: () => true });
  mockedReadFile.mockResolvedValue('{"extends":"base"}');
  await expect(skinRemove('base')).rejects.toThrow(
    'Installed skins extend it: personal',
  );
  expect(removeDesignAssets).not.toHaveBeenCalled();
});

it('removes only the selected package and keeps files used by other skins', async () => {
  useContext(active('none'));
  (readDirectory as jest.Mock).mockResolvedValue([
    directory('base'),
    directory('alt-extra'),
    directory('no-metadata'),
    directory('broken'),
    directory('primitive'),
    directory('not-file'),
    directory('personal'),
  ]);
  mockedLstat.mockImplementation((path: string) => {
    if (path.includes('no-metadata')) {
      return Promise.reject(
        Object.assign(new Error('not found'), { code: 'ENOENT' }),
      );
    }
    return Promise.resolve({ isFile: () => !path.includes('not-file') });
  });
  mockedReadFile.mockImplementation((path: string) => {
    if (path.includes('broken')) return Promise.resolve('{');
    if (path.includes('primitive')) return Promise.resolve('null');
    return Promise.resolve('{"extends":null,"assets":["assets/fonts","",4]}');
  });
  await expect(skinRemove('base')).resolves.toBe('Removed skin "base".');
  expect(removeDesignAssets).toHaveBeenCalledWith(
    expect.objectContaining({ configPath }),
    ['skin:base'],
    [`${folder}/base`],
    [`${folder}/alt-extra`, 'assets/fonts'],
  );
});

it('propagates an unexpected failure reading a local skin', async () => {
  useContext(active('none'));
  (readDirectory as jest.Mock).mockResolvedValue([directory('personal')]);
  mockedLstat.mockRejectedValue(new Error('read failure'));
  await expect(skinRemove('base')).rejects.toThrow('read failure');
});

it('includes installed and retained module ownership when removing a skin', async () => {
  const prefix = skinModuleOwnerPrefix('base');
  const otherSkin = `${skinModuleOwnerPrefix('extra')}component:button`;
  useContext({
    ...active('none'),
    installedOwners: new Set([
      'skin:base',
      `${prefix}component:button`,
      otherSkin,
    ]),
    transaction: {
      ...transaction,
      expectedLock: {
        repository,
        checkout: 'older',
        installedOwners: [],
        files: {
          'components/card/skins/_base.scss': {
            sha256: 'a'.repeat(64),
            owners: [`${prefix}component:card`],
          },
          'components/button/skins/_extra.scss': {
            sha256: 'b'.repeat(64),
            owners: [otherSkin],
          },
        },
      },
    },
  });

  await expect(skinRemove('base')).resolves.toBe('Removed skin "base".');
  expect(removeDesignAssets).toHaveBeenCalledWith(
    expect.objectContaining({ configPath }),
    ['skin:base', `${prefix}component:button`, `${prefix}component:card`],
    [`${folder}/base`],
    [],
  );
});
