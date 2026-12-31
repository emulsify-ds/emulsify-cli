import { readFile, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import getCachedItemPath from '../util/cache/getCachedItemPath.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import {
  readInstallLock,
  runInstallTransaction,
  type InstallFileChange,
} from '../util/project/installTransaction.js';
import { logComponentIdRewrites } from '../util/project/rewriteComponentIds.js';
import {
  guardDesignConfig,
  installDesignAssets,
  loadDesignContext,
  readDesignDirectory,
  removeDesignAssets,
} from './designInstall.js';
import {
  withEmulsifySystem,
  type EmulsifySystemContext,
} from './hofs/withEmulsifySystem.js';
import { confirmDiscardFiles, logInstallReport } from './installReport.js';

jest.mock('node:fs/promises', () => ({
  readFile: jest.fn(),
  readdir: jest.fn(),
  realpath: jest.fn(),
}));
jest.mock('../util/cache/getCachedItemPath', () => jest.fn());
jest.mock('../util/fs/findFileInCurrentPath', () => jest.fn());
jest.mock('../util/project/installTransaction', () => ({
  readInstallLock: jest.fn(),
  runInstallTransaction: jest.fn(),
}));
jest.mock('../util/project/rewriteComponentIds', () => ({
  logComponentIdRewrites: jest.fn(),
}));
jest.mock('./hofs/withEmulsifySystem', () => ({
  withEmulsifySystem: jest.fn(),
}));
jest.mock('./installReport', () => ({
  confirmDiscardFiles: jest.fn(),
  logInstallReport: jest.fn(),
}));

const repository = 'https://example.test/source.git';
const checkout = 'main';
const projectRoot = resolve('design-project');
const otherRoot = resolve('other-project');
const repositoryRoot = resolve('system-cache');
const configPath = join(projectRoot, 'project.emulsify.json');
const configContents = '{"project":{}}\n';
const variant: EmulsifySystemContext['variantConf'] = {
  platform: 'none',
  components: [],
  structureImplementations: [],
};
const systemContext = {
  systemName: 'source',
  systemConf: { name: 'declared-name' },
  variantConf: variant,
  emulsifyConfig: {
    system: { repository, checkout },
    project: { machineName: 'test-project' },
  },
} as unknown as EmulsifySystemContext;
const transaction = jest.mocked(runInstallTransaction);
const files: InstallFileChange[] = [{ action: 'keep', path: 'fonts/one.txt' }];

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(findFileInCurrentPath).mockReturnValue(configPath);
  (readFile as jest.Mock).mockResolvedValue(configContents);
  jest.mocked(withEmulsifySystem).mockResolvedValue(systemContext);
  jest.mocked(getCachedItemPath).mockReturnValue(repositoryRoot);
  transaction.mockResolvedValue({ rewritten: 0, rewriteFiles: [], files });
});

it('uses repository cache identity, declared system ID and the matching lock', async () => {
  const lock = {
    repository: repository + '/',
    checkout: 'earlier',
    installedOwners: ['skin:plain'],
    files: {},
  };
  jest.mocked(readInstallLock).mockResolvedValue(lock);

  const context = await loadDesignContext('list skins');
  expect(context.installedOwners).toEqual(new Set(['skin:plain']));
  expect(context.transaction).toEqual({
    projectRoot,
    repositoryRoot,
    repository,
    checkout,
    systemName: 'declared-name',
    machineName: 'test-project',
    expectedLock: lock,
  });
  expect(getCachedItemPath).toHaveBeenCalledWith({
    bucket: 'systems',
    itemPath: ['source'],
    repository,
    checkout,
  });
  expect(readFile).toHaveBeenCalledWith(configPath, 'utf8');
  expect(guardDesignConfig(context)).toEqual([
    {
      path: configPath,
      expectedContents: configContents,
      contents: configContents,
    },
  ]);
});

it('treats a foreign or absent lock as having no installed owners', async () => {
  jest.mocked(readInstallLock).mockResolvedValueOnce({
    repository: 'https://example.test/another.git',
    checkout,
    installedOwners: ['skin:plain'],
    files: {},
  });
  expect((await loadDesignContext('list colorways')).installedOwners).toEqual(
    new Set(),
  );
  expect(
    (await loadDesignContext('list colorways')).transaction.expectedLock,
  ).toBeNull();
});

it('uses the standard project error when configuration is absent', async () => {
  jest.mocked(findFileInCurrentPath).mockReturnValue(undefined);
  jest
    .mocked(withEmulsifySystem)
    .mockRejectedValue(new Error('No Emulsify project detected'));
  await expect(loadDesignContext('list colorways')).rejects.toThrow(
    'No Emulsify project',
  );
  expect(readFile).not.toHaveBeenCalled();
});

it('lists a directory only when its real path stays inside the project', async () => {
  const directory = join(projectRoot, 'skins');
  (realpath as jest.Mock).mockImplementation((value) => Promise.resolve(value));
  const entries = [{ name: 'plain' }];
  (readdir as jest.Mock).mockResolvedValue(entries);
  await expect(readDesignDirectory(projectRoot, 'skins')).resolves.toEqual(
    entries,
  );
  expect(readdir).toHaveBeenCalledWith(directory, { withFileTypes: true });
  (realpath as jest.Mock).mockResolvedValueOnce(otherRoot);
  await expect(readDesignDirectory(projectRoot, 'skins')).rejects.toThrow(
    'outside the expected root',
  );
  expect(readdir).toHaveBeenCalledTimes(1);
});

it('returns an empty directory listing for a missing folder and surfaces other FS errors', async () => {
  (realpath as jest.Mock).mockRejectedValueOnce(
    Object.assign(new Error('missing'), { code: 'ENOENT' }),
  );
  await expect(readDesignDirectory(projectRoot, 'skins')).resolves.toEqual([]);
  (realpath as jest.Mock).mockRejectedValueOnce(new Error('denied'));
  await expect(readDesignDirectory(projectRoot, 'skins')).rejects.toThrow(
    'denied',
  );
});

it('plans design assets, opts into confirmation, and reports successful changes', async () => {
  const context = await loadDesignContext('add skins');
  transaction.mockImplementationOnce(async (options) => {
    await options.confirmDiscard?.(files, new AbortController().signal);
    return { rewritten: 2, rewriteFiles: [], files };
  });

  await expect(
    installDesignAssets(
      context,
      [
        {
          path: 'fonts',
          destinationPath: 'assets/fonts',
          kind: 'directory',
          owner: 'skin:plain',
        },
      ],
      ['skin:plain'],
      { discardChanges: true, yes: true },
    ),
  ).resolves.toBe(true);
  expect(transaction).toHaveBeenCalledWith(
    expect.objectContaining({
      items: [
        {
          source: join(repositoryRoot, 'fonts'),
          destination: join(projectRoot, 'assets/fonts'),
          kind: 'directory',
          owner: 'skin:plain',
        },
      ],
      installOwners: ['skin:plain'],
      discardChanges: true,
      projectWrites: guardDesignConfig(context),
    }),
  );
  expect(confirmDiscardFiles).toHaveBeenCalledWith(
    files,
    true,
    expect.any(AbortSignal),
  );
  expect(logComponentIdRewrites).toHaveBeenCalledWith(2);
  expect(logInstallReport).toHaveBeenCalledWith(files);
});

it('does not report a cancelled installation', async () => {
  transaction.mockResolvedValueOnce({
    rewritten: 0,
    rewriteFiles: [],
    files,
    cancelled: true,
  });
  const context = await loadDesignContext('add skins');
  await expect(installDesignAssets(context, [], [], {})).resolves.toBe(false);
  expect(logInstallReport).not.toHaveBeenCalled();
});

it('plans a skin module add only for installed components and structure directories', async () => {
  const skin = {
    name: 'plain',
    label: 'Plain',
    description: 'Plain skin',
    path: 'src/skins/plain',
    destinationPath: 'src/skins/plain',
    assets: {},
  };
  jest.mocked(withEmulsifySystem).mockResolvedValueOnce({
    ...systemContext,
    variantConf: {
      ...variant,
      skins: { default: 'plain', items: [skin], moduleDirectory: 'skins' },
      structureImplementations: [
        { name: 'base', directory: 'src/base' },
        { name: 'molecules', directory: 'src/components' },
      ],
      components: ['card', 'button'].map((name) => ({
        name,
        structure: 'molecules',
      })),
      directories: [
        {
          name: 'base',
          path: 'src/base',
          destinationPath: 'src/base',
          description: '',
        },
      ],
    },
  });
  jest.mocked(readInstallLock).mockResolvedValueOnce({
    repository,
    checkout,
    installedOwners: ['component:card', 'directory:base'],
    files: {},
  });
  const context = await loadDesignContext('add skins');

  await installDesignAssets(context, [], ['skin:plain'], {}, [skin]);

  expect(transaction).toHaveBeenCalledWith(
    expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({
          owner: 'component:card',
          skinModules: { directory: 'skins', skins: [skin], only: true },
        }),
        expect.objectContaining({
          owner: 'directory:base',
          skinModules: {
            directory: 'skins',
            skins: [skin],
            only: true,
          },
        }),
      ]),
    }),
  );
  expect(transaction.mock.calls[0][0].items).toHaveLength(2);
});

it('removes by ownership, refuses modifications and only accepts preserved paths inside the project', async () => {
  const context = await loadDesignContext('remove skins');
  await removeDesignAssets(
    context,
    ['skin:plain'],
    ['skins/plain'],
    ['fonts/shared', otherRoot, '../outside'],
  );
  expect(transaction).toHaveBeenCalledWith(
    expect.objectContaining({
      items: [],
      refuseChanged: true,
      uninstallOwners: ['skin:plain'],
      preservePaths: [join(projectRoot, 'fonts/shared')],
      protectUntrackedAt: [join(projectRoot, 'skins/plain')],
      projectWrites: guardDesignConfig(context),
    }),
  );
  expect(logInstallReport).toHaveBeenCalledWith(files);
});
