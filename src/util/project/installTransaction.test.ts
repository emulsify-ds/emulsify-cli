import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  readInstallLock,
  runInstallTransaction,
} from './installTransaction.js';

jest.unmock('fs');
jest.mock('node:fs/promises', () => {
  const actual = jest.requireActual<typeof fs>('node:fs/promises');
  return {
    ...actual,
    readdir: jest.fn(actual.readdir),
    copyFile: jest.fn(actual.copyFile),
    writeFile: jest.fn(actual.writeFile),
    readFile: jest.fn(actual.readFile),
    rename: jest.fn(actual.rename),
    rm: jest.fn(actual.rm),
  };
});

const realFs = jest.requireActual<typeof fs>('node:fs/promises');
const rename = jest.mocked(fs.rename);
const rm = jest.mocked(fs.rm);
const lockName = 'emulsify.lock.json';
let fixture: string;
let projectRoot: string;
let repositoryRoot: string;

async function write(
  root: string,
  file: string,
  contents: string,
): Promise<void> {
  const path = join(root, file);
  await fs.mkdir(dirname(path), { recursive: true });
  await fs.writeFile(path, contents);
}

function item(from: string, to = from, owner = 'component:cta') {
  return {
    source: join(repositoryRoot, from),
    destination: join(projectRoot, to),
    owner,
  };
}

function install(
  options: Partial<Parameters<typeof runInstallTransaction>[0]> = {},
) {
  return runInstallTransaction({
    projectRoot,
    repositoryRoot,
    repository: 'https://example.test/system.git',
    checkout: 'v1.0.0',
    systemName: 'system',
    machineName: 'project',
    items: [item('cta')],
    ...options,
  });
}

const read = (path: string) => fs.readFile(join(projectRoot, path), 'utf8');

beforeEach(async () => {
  jest.mocked(fs.copyFile).mockClear().mockImplementation(realFs.copyFile);
  jest.mocked(fs.writeFile).mockClear().mockImplementation(realFs.writeFile);
  jest.mocked(fs.readFile).mockClear().mockImplementation(realFs.readFile);
  rename.mockImplementation(realFs.rename);
  rm.mockImplementation(realFs.rm);
  fixture = await fs.mkdtemp(join(tmpdir(), 'emulsify-install-test-'));
  projectRoot = join(fixture, 'project');
  repositoryRoot = join(fixture, 'cache');
  await Promise.all([fs.mkdir(projectRoot), fs.mkdir(repositoryRoot)]);
});

afterEach(async () => {
  await realFs.rm(fixture, { recursive: true, force: true });
});

it('sorts file paths, records SHA-256 of rewritten contents, and leaves matching files untouched', async () => {
  expect(await readInstallLock(projectRoot)).toBeUndefined();
  await write(repositoryRoot, 'cta/z.twig', "{{ include('system:cta') }}\n");
  await write(repositoryRoot, 'cta/a.txt', 'still plain');
  const first = await install();
  expect(first.rewritten).toBe(1);
  expect(first.rewriteFiles).toEqual(['cta/z.twig']);
  const rewritten = "{{ include('project:cta') }}\n";
  expect(await read('cta/z.twig')).toBe(rewritten);
  const source = await read(lockName);
  expect(JSON.parse(source)).toEqual({
    repository: 'https://example.test/system.git',
    checkout: 'v1.0.0',
    installedOwners: ['component:cta'],
    files: {
      'cta/a.txt': {
        sha256: createHash('sha256').update('still plain').digest('hex'),
        owners: ['component:cta'],
        source: 'cta/a.txt',
      },
      'cta/z.twig': {
        sha256: createHash('sha256').update(rewritten).digest('hex'),
        owners: ['component:cta'],
        source: 'cta/z.twig',
      },
    },
  });
  expect(source.indexOf('cta/a.txt')).toBeLessThan(
    source.indexOf('cta/z.twig'),
  );
  const second = await install();
  expect(second.rewritten).toBe(0);
  expect(second.files.map(({ action }) => action)).toEqual(['skip', 'skip']);
  expect(await read(lockName)).toBe(source);
  expect(await fs.readdir(projectRoot)).toEqual(['cta', lockName].sort());
});

it.each([1024, 64 * 1024])(
  'reads a shared %i-byte source once and rewrites by destination type',
  async (size) => {
    const original = "'system:cta'".padEnd(size, ' ');
    const rewritten = original.replace('system:', 'project:');
    const source = 'template.txt';
    await write(repositoryRoot, source, original);
    const path = join(repositoryRoot, source);
    if (process.platform !== 'win32') await fs.chmod(path, 0o555);
    const result = await install({
      items: [
        item(source, 'a.twig'),
        item(source, 'a.twig', 'component:b'),
        item(source, 'b.txt'),
      ],
    });
    const reads = jest
      .mocked(fs.readFile)
      .mock.calls.filter(([file]) => file === path);
    expect(reads).toHaveLength(1);
    expect(result.rewritten).toBe(1);
    expect(await read('a.twig')).toBe(rewritten);
    expect(await read('b.txt')).toBe(original);
    expect((await fs.stat(join(projectRoot, 'a.twig'))).mode).toBe(
      (await fs.stat(path)).mode,
    );
    expect((await readInstallLock(projectRoot))?.files['a.twig']).toMatchObject(
      {
        owners: ['component:b', 'component:cta'],
        sha256: createHash('sha256').update(rewritten).digest('hex'),
      },
    );
  },
);

it('stages no files for a preview, kept edits or a matching install', async () => {
  const large = 'x'.repeat(32 * 1024 + 1);
  await write(repositoryRoot, 'cta/large.txt', large);
  await write(repositoryRoot, 'cta/small.txt', 'small');
  jest.mocked(fs.writeFile).mockClear();
  await install({ dryRun: true });
  expect(fs.writeFile).not.toHaveBeenCalled();
  expect(fs.copyFile).not.toHaveBeenCalled();
  await install();
  expect(fs.copyFile).toHaveBeenCalledTimes(1);

  await write(projectRoot, 'cta/large.txt', 'local');
  jest.mocked(fs.copyFile).mockClear();
  jest.mocked(fs.writeFile).mockClear();
  const result = await install();
  expect(result.files.map(({ action }) => action)).toEqual(['keep', 'skip']);
  expect(fs.copyFile).not.toHaveBeenCalled();
  expect(fs.writeFile).not.toHaveBeenCalled();
});

it('rejects a large staged copy that no longer matches the plan', async () => {
  await write(repositoryRoot, 'cta/large.txt', 'a'.repeat(32 * 1024 + 1));
  await write(repositoryRoot, 'cta/small.txt', 'incoming');
  await write(projectRoot, 'cta/large.txt', 'local');
  jest.mocked(fs.copyFile).mockImplementationOnce(async (from, to) => {
    await realFs.copyFile(from, to);
    await realFs.appendFile(to, 'changed during copy');
  });
  await expect(install({ discardChanges: true })).rejects.toThrow(
    'changed while preparing the install',
  );
  expect(await read('cta/large.txt')).toBe('local');
  expect(await fs.readdir(join(projectRoot, 'cta'))).toEqual(['large.txt']);
  expect(await fs.readdir(projectRoot)).toEqual(['cta']);
});

it('rechecks destination contents after planning even for siblings', async () => {
  await write(repositoryRoot, 'cta/b.txt', 'incoming');
  await write(repositoryRoot, 'cta/a.txt', 'added');
  await write(projectRoot, 'cta/b.txt', 'local');
  await expect(
    install({
      discardChanges: true,
      confirmDiscard: async () => {
        await write(projectRoot, 'cta/b.txt', 'concurrent change');
        return true;
      },
    }),
  ).rejects.toThrow('changed while preparing the install');
  expect(await read('cta/b.txt')).toBe('concurrent change');
  expect(await fs.readdir(join(projectRoot, 'cta'))).toEqual(['b.txt']);
  expect(await fs.readdir(projectRoot)).toEqual(['cta']);
});

describe('case-only changes on the project filesystem', () => {
  const oldPath = 'assets/Icon.svg';
  const newPath = 'assets/icon.svg';
  const installAt = (path: string, dryRun = false) =>
    install({ items: [item('icon.svg', path)], dryRun });
  const names = () => fs.readdir(join(projectRoot, 'assets'));

  beforeEach(async () => {
    await write(repositoryRoot, 'icon.svg', 'original');
    await installAt(oldPath);
  });

  it.each([
    ['original', 'original', 'replace'],
    ['original', 'new', 'replace'],
    ['edited', 'new', 'keep'],
  ])(
    'moves the entry and preserves edits (%s on disk, %s incoming)',
    async (local, incoming, action) => {
      await write(projectRoot, oldPath, local);
      await write(repositoryRoot, 'icon.svg', incoming);
      const originalLock = await read(lockName);
      const preview = await installAt(newPath, true);
      expect(await names()).toEqual(['Icon.svg']);
      expect(await read(lockName)).toEqual(originalLock);
      const result = await installAt(newPath);
      expect(result.files).toEqual(preview.files);
      expect(result.files).toMatchObject([{ path: newPath, action }]);
      expect(await names()).toEqual(['icon.svg']);
      expect(await read(newPath)).toBe(action === 'keep' ? local : incoming);
      const lock = await read(lockName);
      expect(JSON.parse(lock).files).toEqual({
        [newPath]: {
          sha256: createHash('sha256')
            .update(action === 'keep' ? 'original' : incoming)
            .digest('hex'),
          owners: ['component:cta'],
          source: 'icon.svg',
        },
      });
      await installAt(newPath);
      expect(await read(lockName)).toBe(lock);
      expect(await fs.readdir(projectRoot)).toEqual(['assets', lockName]);
    },
  );

  it('handles a change to the case of the parent and the file together', async () => {
    await installAt('Assets/icon.svg');
    expect(await fs.readdir(projectRoot)).toEqual(['Assets', lockName]);
    expect(await fs.readdir(join(projectRoot, 'Assets'))).toEqual(['icon.svg']);
    expect(await read('Assets/icon.svg')).toBe('original');
  });

  it('restores the old name and contents when writing the lock fails', async () => {
    const originalLock = await read(lockName);
    await write(repositoryRoot, 'icon.svg', 'new');
    rename.mockImplementation(async (from, to) => {
      if (to === join(projectRoot, lockName)) throw new Error('lock failed');
      await realFs.rename(from, to);
    });
    await expect(installAt(newPath)).rejects.toThrow('lock failed');
    expect(await names()).toEqual(['Icon.svg']);
    expect(await read(oldPath)).toBe('original');
    expect(await read(lockName)).toBe(originalLock);
    expect(await fs.readdir(projectRoot)).toEqual(['assets', lockName]);
  });

  it('does not replace a distinct file on case-sensitive volumes', async () => {
    try {
      await fs.writeFile(join(projectRoot, newPath), 'local', { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return;
      throw error;
    }
    await expect(installAt(newPath)).rejects.toThrow(
      'destination already exists',
    );
    expect(await read(oldPath)).toBe('original');
    expect(await read(newPath)).toBe('local');
  });
});

it('reconciles a legacy extra inside a retained component without touching its other files', async () => {
  const extraFile = 'cta/tool.js';
  const normalFile = 'cta/template.twig';
  const extraAsset = {
    path: extraFile,
    destinationPath: extraFile,
    owner: 'extra:tool',
    kind: 'file' as const,
  };
  await write(repositoryRoot, extraFile, 'original');
  await write(repositoryRoot, normalFile, 'template');
  await install();
  const before = await read(lockName);
  await write(projectRoot, extraFile, 'edited');

  const drop = { items: [], extraAssets: [extraAsset] };
  await expect(install(drop)).rejects.toThrow(
    /Cannot remove extras with edited files[\s\S]*cta\/tool\.js/,
  );
  expect(await read(lockName)).toBe(before);
  expect(await read(extraFile)).toBe('edited');

  await install({
    items: [item(extraFile, extraFile, extraAsset.owner)],
    extraAssets: [extraAsset],
  });
  expect(await read(extraFile)).toBe('edited');
  expect((await readInstallLock(projectRoot))?.files[extraFile].owners).toEqual(
    ['extra:tool'],
  );

  await install({
    ...drop,
    uninstallOwners: ['extra:tool'],
    discardChanges: true,
  });
  await expect(read(extraFile)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await read(normalFile)).toBe('template');
  expect((await readInstallLock(projectRoot))?.installedOwners).toEqual([
    'component:cta',
  ]);
});

it('protects shared legacy helpers and lists all project changes before removing an extra', async () => {
  const shared = 'cta/shared.js';
  const first = 'cta/demo/first.js';
  const unrelated = 'cta/other.js';
  for (const path of [shared, first, unrelated])
    await write(repositoryRoot, path, path);
  await install();
  const original = await read(lockName);
  const asset = (path: string, owner: string) => ({
    path,
    destinationPath: path,
    owner,
    kind: 'file' as const,
  });
  const remove = {
    items: [],
    uninstallOwners: ['extra:first'],
    adoptExtraAssets: [
      asset(shared, 'extra:first'),
      asset(shared, 'extra:second'),
      asset(first, 'extra:first'),
      asset(unrelated, 'extra:other'),
    ],
    refuseChanged: true,
    protectUntrackedAt: [join(projectRoot, 'cta/demo')],
  };

  await write(projectRoot, shared, 'local edits');
  await write(projectRoot, first, 'edited');
  const local = 'cta/demo/local.js';
  await write(projectRoot, local, 'created');
  await expect(install(remove)).rejects.toThrow(
    'Cannot remove files changed or created by the project:\n  - cta/demo/first.js\n  - cta/demo/local.js\n  - cta/shared.js',
  );
  expect(await read(lockName)).toBe(original);
  expect(await read(shared)).toBe('local edits');

  await fs.unlink(join(projectRoot, local));
  await write(projectRoot, first, first);
  await write(projectRoot, shared, shared);
  await install(remove);
  const files = (await readInstallLock(projectRoot))!.files;
  expect(files[first]).toBeUndefined();
  expect(files[shared].owners).toEqual(['extra:second']);
  expect(files[unrelated].owners).toEqual(['component:cta']);
  expect(await read(shared)).toBe(shared);
});

it('installs component and structural modules only for the selected skins and reconciles each pair', async () => {
  const air = {
    name: 'air',
    label: 'Air',
    description: 'Light',
    path: 'src/skins/air',
    destinationPath: 'src/skins/air',
    assets: {},
  };
  const modulePath = 'src/components/cta/skins/air/_cta-skin.scss';
  const otherModule = 'src/components/cta/skins/classic/_cta-skin.scss';
  const baseModule = 'src/base/parts/skins/air/_parts-skin.scss';
  const moduleOptions = { directory: 'skins', skins: [air], only: false };
  const items = [
    { ...item('src/components/cta'), skinModules: moduleOptions },
    {
      ...item('src/base', 'src/base', 'directory:base'),
      skinModules: moduleOptions,
    },
  ];
  for (const path of [
    'src/components/cta/cta.scss',
    modulePath,
    otherModule,
    baseModule,
  ]) {
    await write(repositoryRoot, path, path);
  }

  await install({ items });
  const lock = await readInstallLock(projectRoot);
  expect(lock?.files[modulePath].owners).toEqual([
    'skin-module:air:component:cta',
  ]);
  expect(lock?.files[baseModule].owners).toEqual([
    'skin-module:air:directory:base',
  ]);
  expect(lock?.files[otherModule]).toBeUndefined();
  await expect(read(otherModule)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(read('src/components/cta/cta.scss')).resolves.toBe(
    'src/components/cta/cta.scss',
  );

  await fs.unlink(join(repositoryRoot, modulePath));
  await install({ items });
  await expect(read(modulePath)).rejects.toMatchObject({ code: 'ENOENT' });

  await install({
    items: items.map((entry) => ({
      ...entry,
      skinModules: { ...entry.skinModules, skins: [] },
    })),
    uninstallOwners: [
      'skin-module:air:component:cta',
      'skin-module:air:directory:base',
    ],
  });
  await expect(read(baseModule)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(read(otherModule)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('adopts a matching incoming file without rewriting it or asking to discard it', async () => {
  const path = 'cta/version.txt';
  await write(repositoryRoot, path, 'one');
  await install();
  const original = await read(lockName);
  await write(projectRoot, path, 'two');
  await write(repositoryRoot, path, 'two');
  const confirmDiscard = jest.fn();
  const options = { discardChanges: true, confirmDiscard, checkout: 'v2' };
  const preview = await install({ ...options, dryRun: true });
  expect(preview.files).toMatchObject([{ path, action: 'skip' }]);
  expect(await read(lockName)).toBe(original);
  rename.mockClear();
  expect((await install(options)).files).toEqual(preview.files);
  expect(confirmDiscard).not.toHaveBeenCalled();
  expect(rename.mock.calls.map(([, to]) => to)).toEqual([
    join(projectRoot, lockName),
  ]);
  expect((await readInstallLock(projectRoot))?.files[path].sha256).toBe(
    createHash('sha256').update('two').digest('hex'),
  );
  await write(repositoryRoot, path, 'three');
  await install();
  expect(await read(path)).toBe('three');
});

it('uses the same dry-run decisions for changed, missing, new, matching, and removed files', async () => {
  for (const name of [
    'edited.twig',
    'missing.txt',
    'old.txt',
    'removed-local.txt',
    'replace.txt',
  ]) {
    await write(repositoryRoot, `cta/${name}`, `old ${name}`);
  }
  await install();
  const lock = await readInstallLock(projectRoot);
  await fs.unlink(join(projectRoot, 'cta/missing.txt'));
  await fs.unlink(join(repositoryRoot, 'cta/old.txt'));
  await fs.unlink(join(repositoryRoot, 'cta/removed-local.txt'));
  await write(projectRoot, 'cta/removed-local.txt', 'local copy');
  await write(projectRoot, 'cta/edited.twig', "{{ include('system:local') }}");
  await write(projectRoot, 'cta/local.txt', 'from project');
  await write(projectRoot, 'cta/matching.txt', 'the same');
  await write(repositoryRoot, 'cta/edited.twig', "{{ include('system:new') }}");
  await write(repositoryRoot, 'cta/local.txt', 'from system');
  await write(repositoryRoot, 'cta/matching.txt', 'the same');
  await write(repositoryRoot, 'cta/new.txt', 'new file');
  await write(repositoryRoot, 'cta/replace.txt', 'changed upstream');

  const expected = [
    ['cta/edited.twig', 'keep'],
    ['cta/local.txt', 'keep'],
    ['cta/matching.txt', 'skip'],
    ['cta/missing.txt', 'restore'],
    ['cta/new.txt', 'add'],
    ['cta/old.txt', 'delete'],
    ['cta/removed-local.txt', 'keep'],
    ['cta/replace.txt', 'replace'],
  ];
  const pairs = ({ files }: Awaited<ReturnType<typeof install>>) =>
    files.map(({ path, action }) => [path, action]);
  const preview = await install({ dryRun: true, checkout: 'v1.1.0' });
  expect(pairs(preview)).toEqual(expected);
  expect(preview.rewritten).toBe(0);
  expect(preview.files[0].source).toBe(
    join(repositoryRoot, 'cta', 'edited.twig'),
  );
  expect(await readInstallLock(projectRoot)).toEqual(lock);
  expect(await read('cta/old.txt')).toBe('old old.txt');
  await expect(read('cta/missing.txt')).rejects.toMatchObject({
    code: 'ENOENT',
  });

  const result = await install({ checkout: 'v1.1.0' });
  expect(pairs(result)).toEqual(expected);
  expect(await read('cta/edited.twig')).toBe("{{ include('system:local') }}");
  expect(await read('cta/local.txt')).toBe('from project');
  expect(await read('cta/missing.txt')).toBe('old missing.txt');
  expect(await read('cta/new.txt')).toBe('new file');
  expect(await read('cta/removed-local.txt')).toBe('local copy');
  expect(await read('cta/replace.txt')).toBe('changed upstream');
  await expect(read('cta/old.txt')).rejects.toMatchObject({ code: 'ENOENT' });
  const after = await readInstallLock(projectRoot);
  expect(after?.checkout).toBe('v1.1.0');
  expect(after?.files['cta/edited.twig']).toEqual(
    lock?.files['cta/edited.twig'],
  );
  expect(after?.files['cta/local.txt']).toBeUndefined();
  expect(after?.files['cta/matching.txt']).toBeDefined();

  const confirmDiscard = jest.fn(async () => false);
  expect(await install({ discardChanges: true, confirmDiscard })).toMatchObject(
    { cancelled: true },
  );
  expect(confirmDiscard).toHaveBeenCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ action: 'keep', path: 'cta/edited.twig' }),
      expect.objectContaining({
        action: 'keep',
        path: 'cta/removed-local.txt',
      }),
    ]),
    expect.any(AbortSignal),
  );
  expect(await readInstallLock(projectRoot)).toEqual(after);

  expect(
    await install({ discardChanges: true, confirmDiscard: async () => true }),
  ).toMatchObject({
    rewritten: 1,
    rewriteFiles: ['cta/edited.twig'],
  });
  expect(await read('cta/edited.twig')).toBe("{{ include('project:new') }}");
  expect(await read('cta/local.txt')).toBe('from system');
  await expect(read('cta/removed-local.txt')).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

it('releases shared files only when the last owner is removed and refuses modified or local package files', async () => {
  await write(repositoryRoot, 'skins/classic/skin.json', 'classic');
  await write(repositoryRoot, 'fonts/shared.woff2', 'shared font');
  const packageItem = item('skins/classic', 'skins/classic', 'skin:classic');
  const sharedClassic = item('fonts/shared.woff2', undefined, 'skin:classic');
  const sharedOther = item('fonts/shared.woff2', undefined, 'skin:other');
  await install({
    items: [packageItem, sharedClassic, sharedOther],
    installOwners: ['skin:empty'],
  });
  let lock = await readInstallLock(projectRoot);
  expect(lock?.installedOwners).toEqual([
    'skin:classic',
    'skin:empty',
    'skin:other',
  ]);
  expect(lock?.files['fonts/shared.woff2'].owners).toEqual([
    'skin:classic',
    'skin:other',
  ]);

  const removal = {
    items: [],
    uninstallOwners: ['skin:classic'],
    refuseChanged: true,
    protectUntrackedAt: [packageItem.destination],
  };

  await write(projectRoot, 'skins/classic/skin.json', 'edited');
  await write(projectRoot, 'skins/classic/local.css', 'new');
  await expect(install(removal)).rejects.toThrow(
    /skins\/classic\/local.css[\s\S]*skins\/classic\/skin.json/,
  );
  expect(await readInstallLock(projectRoot)).toEqual(lock);
  await write(projectRoot, 'skins/classic/skin.json', 'classic');
  await fs.unlink(join(projectRoot, 'skins/classic/local.css'));
  await write(projectRoot, 'fonts/shared.woff2', 'edited font');
  await install(removal);
  expect(await read('fonts/shared.woff2')).toBe('edited font');
  await expect(fs.stat(packageItem.destination)).rejects.toMatchObject({
    code: 'ENOENT',
  });
  lock = await readInstallLock(projectRoot);
  expect(lock?.installedOwners).toEqual(['skin:empty', 'skin:other']);
  expect(lock?.files['fonts/shared.woff2'].owners).toEqual(['skin:other']);
  await expect(
    install({
      items: [],
      uninstallOwners: ['skin:other'],
      refuseChanged: true,
    }),
  ).rejects.toThrow('fonts/shared.woff2');
  await write(projectRoot, 'fonts/shared.woff2', 'shared font');
  await install({
    items: [],
    uninstallOwners: ['skin:other'],
    refuseChanged: true,
  });
  expect(await fs.readdir(projectRoot)).toEqual([lockName]);
});

it.each([
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const)(
  'rolls back on %s even if interrupted again during rollback',
  async (signal, exitCode) => {
    const config = 'project.emulsify.json';
    await write(projectRoot, config, 'before');
    await write(repositoryRoot, 'cta/file', 'original');
    await install();
    const initialLock = await read(lockName);
    const listeners = process.listenerCount(signal);
    await write(repositoryRoot, 'cta/file', 'updated');
    await write(repositoryRoot, 'cta/nested/new', 'added');
    rename.mockImplementation(async (from, to) => {
      await realFs.rename(from, to);
      if (to === join(projectRoot, config)) {
        // First delivery follows the config write. The second follows its restore.
        process.emit(String(from).includes('backup-') ? 'SIGINT' : signal);
      }
    });
    await expect(
      install({
        projectWrites: [
          { path: config, contents: 'after', expectedContents: 'before' },
        ],
      }),
    ).rejects.toMatchObject({
      message:
        'Stopped before the install finished. Your project is unchanged.',
      exitCode,
    });
    expect(process.listenerCount(signal)).toBe(listeners);
    expect(await read(config)).toBe('before');
    expect(await read('cta/file')).toBe('original');
    expect(await read(lockName)).toBe(initialLock);
    expect(await fs.readdir(join(projectRoot, 'cta'))).toEqual(['file']);
    expect((await fs.readdir(projectRoot)).sort()).toEqual([
      'cta',
      lockName,
      config,
    ]);
  },
);

it('finishes the install when a signal arrives after the lock rename', async () => {
  await write(repositoryRoot, 'cta/file', 'installed');
  rename.mockImplementation(async (from, to) => {
    await realFs.rename(from, to);
    if (to === join(projectRoot, lockName)) process.emit('SIGINT');
  });
  await install();
  expect(await read('cta/file')).toBe('installed');
  expect((await fs.readdir(projectRoot)).sort()).toEqual(['cta', lockName]);
});

it('rolls back installed files, config, and package.json when replacing the lock fails', async () => {
  const config = '{"system":{"checkout":"v1"}}\n';
  const updatedConfig = '{"system":{"checkout":"v2"}}\n';
  const pkg = '{"name":"emulsify-test"}\n';
  const updatedPkg =
    '{"name":"emulsify-test","dependencies":{"any":"1.0.0"}}\n';
  await write(repositoryRoot, 'cta/edited.txt', 'old file');
  await write(repositoryRoot, 'cta/delete.txt', 'old deleted file');
  await write(projectRoot, 'project.emulsify.json', config);
  await write(projectRoot, 'package.json', pkg);
  await install();

  const previous = await read(lockName);
  await fs.unlink(join(repositoryRoot, 'cta/delete.txt'));
  await write(repositoryRoot, 'cta/edited.txt', 'incoming replacement');
  await write(repositoryRoot, 'cta/new/nested.css', 'incoming folder');
  rename.mockImplementation(async (from, to) => {
    if (String(to).endsWith(lockName)) {
      expect(await read('project.emulsify.json')).toBe(updatedConfig);
      expect(await read('package.json')).toBe(updatedPkg);
      expect(await read('cta/new/nested.css')).toBe('incoming folder');
      throw new Error('Injected lock replace failure');
    }
    return realFs.rename(from, to);
  });

  await expect(
    install({
      checkout: 'v2.0.0',
      projectWrites: [
        {
          path: join(projectRoot, 'project.emulsify.json'),
          contents: updatedConfig,
          expectedContents: config,
        },
        {
          path: join(projectRoot, 'package.json'),
          contents: updatedPkg,
          expectedContents: pkg,
        },
      ],
    }),
  ).rejects.toThrow('Injected lock replace failure');

  expect(await read('cta/delete.txt')).toBe('old deleted file');
  expect(await read('cta/edited.txt')).toBe('old file');
  expect(await read('project.emulsify.json')).toBe(config);
  expect(await read('package.json')).toBe(pkg);
  expect(await read(lockName)).toBe(previous);
  expect(await fs.readdir(join(projectRoot, 'cta'))).toEqual([
    'delete.txt',
    'edited.txt',
  ]);
  expect(await fs.readdir(projectRoot)).toEqual(
    ['cta', lockName, 'package.json', 'project.emulsify.json'].sort(),
  );
});

it('rolls back managed and project-owned colorway moves if writing the lock fails', async () => {
  const legacy = 'src/themes/dawn.tokens.json';
  const destination = 'src/colorways/dawn.tokens.json';
  const custom = 'src/themes/custom.tokens.json';
  await write(repositoryRoot, legacy, 'old mapping');
  await install({ items: [item(legacy, legacy, 'theme:dawn')] });
  const originalLock = await read(lockName);
  await write(projectRoot, legacy, 'edited mapping');
  await write(projectRoot, custom, 'custom mapping');
  await write(repositoryRoot, destination, 'new mapping');
  rename.mockImplementation(async (from, to) => {
    if (String(to).endsWith(lockName)) {
      expect(await read(destination)).toBe('edited mapping');
      expect(await read('src/colorways/custom.tokens.json')).toBe(
        'custom mapping',
      );
      throw new Error('Injected lock replace failure');
    }
    return realFs.rename(from, to);
  });

  await expect(
    install({
      checkout: 'v2.0.0',
      items: [item(destination, destination, 'colorway:dawn')],
      colorwayMigration: [
        {
          destinationPath: destination,
          legacyDestinationPath: legacy,
          owner: 'colorway:dawn',
        },
      ],
    }),
  ).rejects.toThrow('Injected lock replace failure');

  expect(await read(legacy)).toBe('edited mapping');
  expect(await read(custom)).toBe('custom mapping');
  expect(await fs.readdir(join(projectRoot, 'src'))).toEqual(['themes']);
  expect(await read(lockName)).toBe(originalLock);
});

it('moves package modules with their old lock baseline and uses new bytes for unedited modules', async () => {
  const packagePath = 'src/skins/air';
  const component = 'src/components/cta';
  const legacy = `${packagePath}/components/cta`;
  const modules = `${component}/skins/air`;
  const air = {
    name: 'air',
    label: 'Air',
    description: 'Air skin',
    path: packagePath,
    destinationPath: packagePath,
    assets: {},
  };
  const packageItem = item(packagePath, packagePath, 'skin:air');
  const nextItem = {
    ...item(component),
    skinModules: { directory: 'skins', skins: [air], only: false },
  };
  const upgrade = { checkout: 'v2.0.0', items: [packageItem, nextItem] };
  await write(repositoryRoot, `${packagePath}/skin.json`, '{}');
  for (const file of [
    'edited.scss',
    'unchanged.scss',
    'collision.scss',
    'missing.scss',
  ]) {
    await write(repositoryRoot, `${legacy}/${file}`, 'original module');
  }
  await install({ items: [packageItem] });
  const oldLock = await readInstallLock(projectRoot);
  await realFs.rm(join(repositoryRoot, legacy), { recursive: true });
  for (const file of [
    'edited.scss',
    'unchanged.scss',
    'collision.scss',
    'missing.scss',
    'local.scss',
  ]) {
    await write(repositoryRoot, `${modules}/${file}`, 'revised module');
  }
  await write(projectRoot, `${legacy}/edited.scss`, 'project edit');
  await write(projectRoot, `${legacy}/local.scss`, 'untracked legacy override');
  await write(
    projectRoot,
    `${modules}/collision.scss`,
    'existing beside override',
  );
  await fs.unlink(join(projectRoot, `${legacy}/missing.scss`));

  const result = await install(upgrade);
  expect(result.files).toEqual(
    expect.arrayContaining([
      {
        action: 'restore',
        path: `${modules}/missing.scss`,
        source: join(repositoryRoot, modules, 'missing.scss'),
      },
      expect.objectContaining({
        path: `${modules}/collision.scss`,
        migration: {
          from: `${legacy}/collision.scss`,
          collision: true,
          kind: 'skin module',
        },
      }),
      expect.objectContaining({
        path: `${modules}/local.scss`,
        action: 'keep',
      }),
    ]),
  );
  expect(await read(`${modules}/edited.scss`)).toBe('project edit');
  expect(await read(`${modules}/unchanged.scss`)).toBe('revised module');
  expect(await read(`${modules}/missing.scss`)).toBe('revised module');
  expect(await read(`${modules}/collision.scss`)).toBe(
    'existing beside override',
  );
  expect(await read(`${legacy}/collision.scss`)).toBe('original module');
  expect(await read(`${legacy}/local.scss`)).toBe('untracked legacy override');
  await expect(read(`${modules}/local.scss`)).rejects.toMatchObject({
    code: 'ENOENT',
  });
  await expect(read(`${legacy}/edited.scss`)).rejects.toMatchObject({
    code: 'ENOENT',
  });
  await expect(read(`${legacy}/unchanged.scss`)).rejects.toMatchObject({
    code: 'ENOENT',
  });

  const lock = await readInstallLock(projectRoot);
  expect(lock?.files[`${modules}/edited.scss`]).toEqual({
    sha256: oldLock?.files[`${legacy}/edited.scss`].sha256,
    owners: ['skin-module:air:component:cta'],
    source: `${modules}/edited.scss`,
  });
  const lockSource = await read(lockName);
  const repeated = await install(upgrade);
  expect(
    repeated.files.every(
      ({ action }) => action === 'keep' || action === 'skip',
    ),
  ).toBe(true);
  expect(await read(lockName)).toBe(lockSource);
});

it('cancels an install without changing anything if prepared project metadata or the lock is stale', async () => {
  await write(repositoryRoot, 'cta/content.txt', 'incoming');
  await write(projectRoot, 'package.json', '{"name":"new"}');
  await expect(
    install({
      projectWrites: [
        {
          path: join(projectRoot, 'package.json'),
          expectedContents: '{"name":"old"}',
          contents: '{"name":"old","dependencies":{"any":"1.0.0"}}',
        },
      ],
    }),
  ).rejects.toThrow('changed while preparing the install');
  expect(await fs.readdir(projectRoot)).toEqual(['package.json']);

  await install();
  await expect(install({ expectedLock: null })).rejects.toThrow(
    'install lock changed',
  );
  const expectedLock = await readInstallLock(projectRoot);
  await expect(install({ items: [], expectedLock })).resolves.toMatchObject({
    files: [],
  });
});

it('changes system provenance without blessing edited files or giving the new system ownership of old packages', async () => {
  await write(repositoryRoot, 'cta/version.txt', 'system 1');
  await write(repositoryRoot, 'old-package/skin.json', 'original');
  await install({
    items: [item('cta'), item('old-package', undefined, 'skin:classic')],
  });
  await write(projectRoot, 'cta/version.txt', 'local edit');
  await write(repositoryRoot, 'cta/version.txt', 'system 2');
  const result = await install({
    repository: 'https://example.test/different.git',
  });
  expect(result.files).toEqual([
    expect.objectContaining({ path: 'cta/version.txt', action: 'keep' }),
  ]);
  expect(await read('cta/version.txt')).toBe('local edit');
  expect(await read('old-package/skin.json')).toBe('original');
  expect(await readInstallLock(projectRoot)).toMatchObject({
    repository: 'https://example.test/different.git',
    installedOwners: ['component:cta'],
    files: {
      'cta/version.txt': { owners: ['component:cta'] },
      'old-package/skin.json': { owners: [] },
    },
  });
});

it.each([
  ['invalid JSON', '{'],
  ['missing fields', '{}'],
  [
    'escaping path',
    JSON.stringify({
      repository: 'system',
      checkout: 'main',
      installedOwners: [],
      files: { '../outside': { sha256: '0'.repeat(64), owners: [] } },
    }),
  ],
  [
    'wrong hash',
    JSON.stringify({
      repository: 'system',
      checkout: 'main',
      installedOwners: [],
      files: { 'cta/file': { sha256: '123', owners: [] } },
    }),
  ],
])('rejects malformed lock data (%s)', async (_label, data) => {
  await write(projectRoot, lockName, data);
  await expect(readInstallLock(projectRoot)).rejects.toThrow(
    'Invalid install lock',
  );
});

it('declines writes when another install holds the project guard', async () => {
  await write(projectRoot, '.emulsify-install-running', '');
  await expect(install()).rejects.toThrow('Another Emulsify install');
  expect(await fs.readdir(projectRoot)).toEqual(['.emulsify-install-running']);
});

it('rejects missing sources, conflicts and reserved destinations before making changes', async () => {
  await expect(install()).rejects.toThrow('Cannot find cached install source');
  await write(repositoryRoot, 'a', 'first');
  await write(repositoryRoot, 'b', 'ambiguous');
  await expect(
    install({ items: [item('a', 'dest'), item('b', 'dest')] }),
  ).rejects.toThrow('supplies different files');
  await expect(
    install({ items: [item('a', 'project.emulsify.json')] }),
  ).rejects.toThrow('reserved project path');
  await expect(
    install({
      items: [item('a', 'package.json')],
      projectWrites: [
        { path: join(projectRoot, 'package.json'), contents: 'new' },
      ],
    }),
  ).rejects.toThrow('--skip-npm');
  await expect(install({ items: [item('a', '.git/config')] })).rejects.toThrow(
    'reserved project path',
  );
  await expect(install({ items: [item('a', '../external')] })).rejects.toThrow(
    'outside the expected root',
  );
  expect(await fs.readdir(projectRoot)).toEqual([]);
});

const posixOnly = process.platform === 'win32' ? it.skip : it;
posixOnly(
  'rejects a cached directory replaced by a link after discovery',
  async () => {
    await write(repositoryRoot, 'cta/file.txt', 'from cache');
    await write(fixture, 'outside/file.txt', 'outside');
    jest.mocked(fs.readdir).mockImplementationOnce(async (path, options) => {
      const entries = await realFs.readdir(path, options);
      const folder = join(repositoryRoot, 'cta');
      await realFs.rename(folder, join(repositoryRoot, 'original'));
      await realFs.symlink(join(fixture, 'outside'), folder);
      return entries;
    });
    await expect(install()).rejects.toThrow('symbolic link');
    expect(await fs.readdir(projectRoot)).toEqual([]);
  },
);

posixOnly(
  'keeps local symlinks and never follows links out of the cache or the project',
  async () => {
    const external = join(fixture, 'external');
    await write(fixture, 'external/secret.txt', 'outside');
    await write(repositoryRoot, 'cta/content.txt', 'source');
    await fs.symlink(external, join(projectRoot, 'cta'));
    await expect(install()).rejects.toThrow('symbolic link');
    expect(await fs.readdir(external)).toEqual(['secret.txt']);
    await fs.unlink(join(projectRoot, 'cta'));
    await fs.mkdir(join(projectRoot, 'cta'));
    await fs.symlink(
      join(external, 'secret.txt'),
      join(projectRoot, 'cta/content.txt'),
    );
    expect((await install()).files[0].action).toBe('keep');
    expect(await read('cta/content.txt')).toBe('outside');
    expect((await install({ discardChanges: true })).files[0].action).toBe(
      'replace',
    );
    expect(await read('cta/content.txt')).toBe('source');

    await fs.symlink('content.txt', join(repositoryRoot, 'cta/link.txt'));
    await install();
    expect(await read('cta/link.txt')).toBe('source');
    expect((await fs.lstat(join(projectRoot, 'cta/link.txt'))).isFile()).toBe(
      true,
    );

    await fs.symlink(
      join(external, 'secret.txt'),
      join(repositoryRoot, 'cta/leak.txt'),
    );
    await expect(install()).rejects.toThrow('outside the expected root');
    expect(await fs.readFile(join(external, 'secret.txt'), 'utf8')).toBe(
      'outside',
    );
  },
);

it('rejects a second system source for a shared destination, and allows updating the original source', async () => {
  await write(repositoryRoot, 'fonts/shared.woff2', 'shared font');
  await write(repositoryRoot, 'fonts/other.woff2', 'different font');
  const classic = item('fonts/shared.woff2', undefined, 'skin:classic');
  await install({ items: [classic] });
  const lock = await read(lockName);
  const collision = item(
    'fonts/other.woff2',
    'fonts/shared.woff2',
    'skin:other',
  );
  await expect(install({ items: [collision] })).rejects.toThrow(
    'already use a different system file',
  );
  expect(await read('fonts/shared.woff2')).toBe('shared font');
  expect(await read(lockName)).toBe(lock);
  await write(repositoryRoot, 'fonts/shared.woff2', 'updated font');
  await install({
    items: [item('fonts/shared.woff2', undefined, 'skin:other')],
  });
  expect(await read('fonts/shared.woff2')).toBe('updated font');
  expect(
    (await readInstallLock(projectRoot))?.files['fonts/shared.woff2'].owners,
  ).toEqual(['skin:classic', 'skin:other']);
});

it('retains the old baseline on an edited file from a retired owner for later explicit discard', async () => {
  await write(repositoryRoot, 'retired/code.twig', 'before edit');
  await install({ items: [item('retired', undefined, 'component:retired')] });
  const original = await readInstallLock(projectRoot);
  await write(projectRoot, 'retired/code.twig', 'after edit');
  const retire = { items: [], uninstallOwners: ['component:retired'] };
  expect((await install(retire)).files).toEqual([
    { path: 'retired/code.twig', action: 'keep' },
  ]);
  const current = await readInstallLock(projectRoot);
  expect(current?.installedOwners).toEqual([]);
  expect(current?.files['retired/code.twig']).toEqual(
    original?.files['retired/code.twig'],
  );
  await install({ ...retire, discardChanges: true });
  expect((await readInstallLock(projectRoot))?.files).toEqual({});
  expect(await fs.readdir(projectRoot)).toEqual([lockName]);
});

it('accepts a package.json guard only when the system import leaves the manifest as-is', async () => {
  const original = '{"name":"system-project"}';
  const edited = '{"name":"local-project"}';
  const updated = '{"name":"updated-project"}';
  const manifest = 'package.json';
  const items = [item(manifest, manifest, 'asset:package')];
  const protectManifest = (contents: string) => [
    {
      path: join(projectRoot, manifest),
      expectedContents: contents,
      contents,
    },
  ];

  await write(repositoryRoot, manifest, original);
  await write(projectRoot, manifest, original);
  expect(
    (await install({ items, projectWrites: protectManifest(original) }))
      .files[0].action,
  ).toBe('skip');
  await expect(
    install({
      items,
      projectWrites: [{ ...protectManifest(original)[0], contents: edited }],
    }),
  ).rejects.toThrow('--skip-npm');
  await write(repositoryRoot, manifest, updated);
  await expect(
    install({ items, projectWrites: protectManifest(original) }),
  ).rejects.toThrow('--skip-npm');
  expect(await read(manifest)).toBe(original);

  await write(projectRoot, manifest, edited);
  expect(
    (await install({ items, projectWrites: protectManifest(edited) })).files[0]
      .action,
  ).toBe('keep');
  expect(await read(manifest)).toBe(edited);

  await write(projectRoot, manifest, original);
  await expect(
    install({
      items: [],
      uninstallOwners: ['asset:package'],
      projectWrites: protectManifest(original),
    }),
  ).rejects.toThrow('--skip-npm');
  expect(await read(manifest)).toBe(original);
});

it('requires declared directories and files to match the cached source shape', async () => {
  await write(repositoryRoot, 'skin/skin.json', 'skin metadata');
  await expect(
    install({
      items: [{ ...item('skin/skin.json'), kind: 'directory' }],
    }),
  ).rejects.toThrow('to be a directory');
  await expect(
    install({
      items: [{ ...item('skin'), kind: 'file' }],
    }),
  ).rejects.toThrow('to be a file');
  expect(await fs.readdir(projectRoot)).toEqual([]);
  await expect(
    install({
      items: [{ ...item('skin'), kind: 'directory' }],
    }),
  ).resolves.toMatchObject({
    files: [{ action: 'add', path: 'skin/skin.json' }],
  });
});

it('keeps assets shared by a project skin while retiring the last system owner', async () => {
  await write(repositoryRoot, 'assets/shared/font.css', 'upstream');
  await write(repositoryRoot, 'assets/single/icon.svg', 'upstream');
  const owner = 'skin:classic';
  await install({ items: [item('assets', undefined, owner)] });
  const before = await readInstallLock(projectRoot);
  await write(projectRoot, 'assets/shared/font.css', 'edited font');
  await write(projectRoot, 'assets/shared/local.css', 'project asset');
  const result = await install({
    items: [],
    uninstallOwners: [owner],
    preservePaths: [join(projectRoot, 'assets/shared')],
    protectUntrackedAt: [join(projectRoot, 'assets')],
    refuseChanged: true,
  });
  expect(result.files).toEqual([
    { action: 'delete', path: 'assets/single/icon.svg' },
  ]);
  expect(await read('assets/shared/font.css')).toBe('edited font');
  expect(await read('assets/shared/local.css')).toBe('project asset');
  expect(await readInstallLock(projectRoot)).toMatchObject({
    installedOwners: [],
    files: {
      'assets/shared/font.css': {
        ...before?.files['assets/shared/font.css'],
        owners: [],
      },
    },
  });
});

it('warns on staging cleanup failure after an install has committed', async () => {
  await write(repositoryRoot, 'cta/file.txt', 'system version');
  rm.mockRejectedValueOnce(new Error('staging cleanup failed'));
  await expect(install()).resolves.toMatchObject({
    files: [{ action: 'add', path: 'cta/file.txt' }],
  });
  expect(await read('cta/file.txt')).toBe('system version');
  expect(await readInstallLock(projectRoot)).toBeDefined();
  expect(await fs.readdir(projectRoot)).not.toContain(
    '.emulsify-install-running',
  );
});

it('restores the entire project after failed writes across a large install', async () => {
  async function snapshot() {
    const names = await realFs.readdir(projectRoot, { recursive: true });
    return Promise.all(
      names.sort().map(async (name) => {
        const path = join(projectRoot, name);
        const stat = await realFs.lstat(path);
        return [
          name,
          stat.mode,
          stat.isFile() ? await realFs.readFile(path) : null,
        ];
      }),
    );
  }

  const files = Array.from(
    { length: 36 },
    (_, i) => `cta/group-${i % 4}/${i}.txt`,
  );
  const projectWrites = ['project.emulsify.json', 'package.json'].map(
    (path) => ({
      path,
      expectedContents: '{}\n',
      contents: '{"version":2}\n',
    }),
  );
  for (const { path, expectedContents } of projectWrites)
    await write(projectRoot, path, expectedContents);
  await Promise.all(
    files.map((file) => write(repositoryRoot, file, `old ${file}`)),
  );
  await write(repositoryRoot, 'cta/retired.txt', 'retired');
  await write(repositoryRoot, 'cta/local.txt', 'system');
  await install();
  await fs.chmod(join(projectRoot, files[0]), 0o755);
  await write(projectRoot, 'cta/local.txt', 'edited');
  await fs.unlink(join(repositoryRoot, 'cta/retired.txt'));
  await Promise.all(
    files.flatMap((file) => [
      write(repositoryRoot, file, `updated ${file}`),
      write(repositoryRoot, `cta/new/nested/${file}`, `added ${file}`),
    ]),
  );

  const before = await snapshot();
  const count = 2 * files.length;
  // Cross the 32-write boundary and fail each of the three metadata writes.
  for (const nth of [
    1,
    17,
    32,
    33,
    65,
    count,
    count + 1,
    count + 2,
    count + 3,
  ]) {
    const writes: string[] = [];
    const failure = new Error(`Injected failure at write ${nth}`);
    rename.mockImplementation(async (from, to) => {
      if (!String(to).startsWith(join(projectRoot, '.emulsify-install-'))) {
        writes.push(String(to));
        if (writes.length === nth) throw failure;
      }
      await realFs.rename(from, to);
    });
    await expect(install({ projectWrites })).rejects.toBe(failure);
    if (nth > count) {
      expect(writes.slice(count, nth)).toEqual(
        ['package.json', 'project.emulsify.json', lockName]
          .slice(0, nth - count)
          .map((path) => join(projectRoot, path)),
      );
    }
    expect(await snapshot()).toEqual(before);
  }

  rename.mockImplementation(realFs.rename);
  await install({ projectWrites });
  expect(await read(files[0])).toBe(`updated ${files[0]}`);
  expect(await read(`cta/new/nested/${files[0]}`)).toBe(`added ${files[0]}`);
  expect(await read('cta/local.txt')).toBe('edited');
  await expect(read('cta/retired.txt')).rejects.toMatchObject({
    code: 'ENOENT',
  });
  for (const { path, contents } of projectWrites)
    expect(await read(path)).toBe(contents);
}, 30_000);
