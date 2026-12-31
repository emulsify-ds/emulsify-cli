import * as fs from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import log from '../../lib/log.js';
import {
  acquireInstallGuard,
  hasInterruptedSystemInstall,
  pendingSystemLock,
} from './installGuard.js';

jest.mock('../../lib/log', () => jest.fn());

let root: string;
let marker: string;
let staging: string;
const dead = JSON.stringify({ hostname: hostname(), pid: 1234 });
const busy = 'Another Emulsify install is running in this project.';

beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'emulsify-guard-'));
  marker = join(root, '.emulsify-install-running');
  staging = join(root, '.emulsify-install-old');
  jest.mocked(log).mockClear();
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

it('identifies the live installer and releases only its own marker', async () => {
  const guard = await acquireInstallGuard(root);
  const contents = await fs.readFile(marker, 'utf8');
  expect(JSON.parse(contents)).toEqual({
    pid: process.pid,
    hostname: hostname(),
  });
  await expect(acquireInstallGuard(root)).rejects.toThrow(busy);
  expect(await fs.readFile(marker, 'utf8')).toBe(contents);
  await guard.release();
  expect(await fs.readdir(root)).toEqual([]);
});

it.each([
  '',
  '{',
  'null',
  JSON.stringify({ hostname: hostname() + '-remote', pid: 1234 }),
  ...[null, -1, 0, 0.5, '1234', 2 ** 32].map((pid) =>
    JSON.stringify({ hostname: hostname(), pid }),
  ),
])(
  'leaves an unverifiable marker %j and its staging alone',
  async (contents) => {
    const kill = jest.spyOn(process, 'kill');
    await fs.writeFile(marker, contents);
    await fs.mkdir(staging);
    await expect(acquireInstallGuard(root)).rejects.toThrow(busy);
    expect(kill).not.toHaveBeenCalled();
    expect(await fs.readFile(marker, 'utf8')).toBe(contents);
    expect((await fs.stat(staging)).isDirectory()).toBe(true);
    expect(log).not.toHaveBeenCalled();
  },
);

function failProbe(code: string) {
  return jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (pid !== 1234 || signal !== 0) return true;
    throw Object.assign(new Error(code), { code });
  });
}

it('does not take over if the OS denies permission to check the PID', async () => {
  await fs.writeFile(marker, dead);
  const kill = failProbe('EPERM');
  await expect(acquireInstallGuard(root)).rejects.toThrow(busy);
  expect(kill).toHaveBeenCalledWith(1234, 0);
  expect(await fs.readFile(marker, 'utf8')).toBe(dead);
});

it('takes over a dead local install once, cleaning only staging directories', async () => {
  await fs.writeFile(marker, dead);
  await fs.mkdir(staging);
  await fs.writeFile(join(staging, 'new-lock'), 'partial');
  await fs.mkdir(staging + '2');
  await fs.writeFile(join(root, '.emulsify-install-note'), 'keep');
  await fs.mkdir(join(root, 'content'));
  failProbe('ESRCH');
  const contenders = await Promise.allSettled([
    acquireInstallGuard(root),
    acquireInstallGuard(root),
  ]);
  const winners = contenders.filter((result) => result.status === 'fulfilled');
  expect(winners).toHaveLength(1);
  expect(log).toHaveBeenCalledWith(
    'warn',
    expect.stringContaining('earlier install stopped before it finished'),
  );
  expect(JSON.parse(await fs.readFile(marker, 'utf8')).pid).toBe(process.pid);
  await winners[0].value.release();
  expect((await fs.readdir(root)).sort()).toEqual([
    '.emulsify-install-note',
    'content',
  ]);
});

it('only retries a configured system before a dead installer commits its lock', async () => {
  await fs.mkdir(staging);
  await fs.writeFile(marker, dead);
  failProbe('ESRCH');
  expect(await hasInterruptedSystemInstall(root)).toBe(false);
  await fs.writeFile(join(staging, pendingSystemLock), 'pending');
  expect(await hasInterruptedSystemInstall(root)).toBe(true);
  await fs.writeFile(
    marker,
    JSON.stringify({ pid: process.pid, hostname: hostname() }),
  );
  expect(await hasInterruptedSystemInstall(root)).toBe(false);
});

it('can retry a recovery process that was itself killed', async () => {
  await fs.writeFile(marker, dead);
  await fs.writeFile(marker + '.retry', dead);
  failProbe('ESRCH');
  const guard = await acquireInstallGuard(root);
  await guard.release();
  expect(await fs.readdir(root)).toEqual([]);
});
