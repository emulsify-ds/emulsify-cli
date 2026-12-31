import { hash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import { readInstallLock, writeStarterLock } from './installTransaction.js';

jest.unmock('simple-git');
jest.unmock('child_process');
jest.unmock('fs');

const repository = 'https://example.test/starter.git';
const checkout = 'a'.repeat(40);
let root: string;
let git: SimpleGit;

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'emulsify-starter-'));
  git = simpleGit({ baseDir: root, trimmed: false });
  await git.init();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const record = () => writeStarterLock(root, repository, checkout, git);

it('hashes renamed and modified files as the hook left them, excluding ignored files and metadata', async () => {
  const ignore = 'ignored.txt\n';
  await fs.writeFile(join(root, '.gitignore'), ignore);
  await fs.writeFile(join(root, 'template.twig'), 'template');
  await git.add(['.gitignore', 'template.twig']);
  await fs.rename(join(root, 'template.twig'), join(root, 'my theme.twig'));
  const data = Buffer.from([0, 0xff, 0x0a]);
  await fs.writeFile(join(root, 'my theme.twig'), data);
  for (const file of [
    'ignored.txt',
    'project.emulsify.json',
    'package.json',
    'package-lock.json',
  ]) {
    await fs.writeFile(join(root, file), '{}');
  }

  await record();
  expect(await readInstallLock(root)).toEqual({
    repository,
    checkout,
    installedOwners: [],
    files: {
      '.gitignore': { sha256: hash('sha256', ignore), owners: [] },
      'my theme.twig': { sha256: hash('sha256', data), owners: [] },
    },
  });
});

it('excludes tracked and untracked node_modules without a .gitignore', async () => {
  for (const folder of ['node_modules', 'sub/node_modules']) {
    await fs.mkdir(join(root, folder), { recursive: true });
    await fs.writeFile(join(root, folder, 'dep.js'), 'dependency');
  }
  await git.add(['--force', 'sub/node_modules/dep.js']);
  await record();
  expect((await readInstallLock(root))?.files).toEqual({});
});

it('preserves a starter-provided lock byte for byte', async () => {
  const path = join(root, 'emulsify.lock.json');
  const original =
    '{"repository":"starter","checkout":"main","installedOwners":[],"files":{}}\n';
  await fs.writeFile(path, original);
  await git.add('emulsify.lock.json');
  await record();
  expect(await fs.readFile(path, 'utf8')).toBe(original);
});

const posixOnly = process.platform === 'win32' ? it.skip : it;
posixOnly(
  'skips links and indexed files beneath a directory replaced by a link',
  async () => {
    await fs.mkdir(join(root, 'folder'));
    await fs.writeFile(join(root, 'folder/file.txt'), 'text');
    await git.add('folder/file.txt');
    await fs.rename(join(root, 'folder'), join(root, 'moved'));
    await fs.symlink('moved', join(root, 'folder'));
    await fs.symlink('moved/file.txt', join(root, 'link.txt'));
    await record();
    expect(Object.keys((await readInstallLock(root))!.files)).toEqual([
      'moved/file.txt',
    ]);
  },
);
