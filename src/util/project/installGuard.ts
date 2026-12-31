import * as fs from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import CliError from '../../lib/CliError.js';
import log from '../../lib/log.js';

export const stagePrefix = '.emulsify-install-';

export class InstallInterrupted extends CliError {
  constructor(exitCode: number) {
    super(
      'Stopped before the install finished. Your project is unchanged.',
      exitCode,
    );
  }
}

/** Keep listening through rollback and cleanup. Only the first signal wins. */
export function watchInstallSignals() {
  const controller = new AbortController();
  const interrupt = () => controller.abort(new InstallInterrupted(130));
  const terminate = () => controller.abort(new InstallInterrupted(143));
  const hangup = () => controller.abort(new InstallInterrupted(129));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  process.on('SIGHUP', hangup);
  return {
    signal: controller.signal,
    dispose() {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
      process.off('SIGHUP', hangup);
    },
  };
}

const markerName = '.emulsify-install-running';

function busy(path: string) {
  return new CliError(
    `Another Emulsify install is running in this project. If it has stopped, remove "${path}" and retry.`,
  );
}

/** Only ESRCH on this host proves the owner has stopped. */
async function abandoned(path: string): Promise<boolean> {
  try {
    if (!(await fs.lstat(path)).isFile()) return false;
    const marker = JSON.parse(await fs.readFile(path, 'utf8'));
    if (
      marker?.hostname !== hostname() ||
      !Number.isSafeInteger(marker.pid) ||
      marker.pid <= 0 ||
      marker.pid > 0x7fffffff
    )
      return false;
    try {
      process.kill(marker.pid, 0);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ESRCH';
    }
  } catch {
    // Empty, unreadable, or malformed markers are never safe to take over.
  }
  return false;
}

async function createMarker(path: string): Promise<void> {
  const handle = await fs.open(path, 'wx');
  try {
    try {
      await handle.writeFile(
        JSON.stringify({ pid: process.pid, hostname: hostname() }) + '\n',
      );
    } finally {
      await handle.close();
    }
  } catch (error) {
    await fs.unlink(path);
    throw error;
  }
}

async function claim(path: string, markerPath = path): Promise<boolean> {
  try {
    await createMarker(path);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!(await abandoned(path))) throw busy(markerPath);
  }

  // Serialize competing retries. Recheck under the claim, then replace the
  // dead marker atomically. A killed retry can itself be reclaimed.
  const retry = path + '.retry';
  await claim(retry, markerPath);
  try {
    if (!(await abandoned(path))) throw busy(markerPath);
    await fs.rename(retry, path);
    return true;
  } catch (error) {
    await fs.unlink(retry);
    throw error;
  }
}

// This staged file disappears at the commit point. A hard kill between the
// config and lock renames must not make the retry look like a second system.
export const pendingSystemLock = 'new-system-lock';

export async function hasInterruptedSystemInstall(root: string) {
  if (!(await abandoned(join(root, markerName)))) return false;
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(stagePrefix)) continue;
    const pending = join(root, entry.name, pendingSystemLock);
    const stat = await fs.lstat(pending).catch(() => undefined);
    if (stat?.isFile()) return true;
  }
  return false;
}

export async function acquireInstallGuard(root: string) {
  const path = join(root, markerName);
  const recovered = await claim(path);
  const release = () => fs.unlink(path);
  if (recovered) {
    try {
      log(
        'warn',
        'An earlier install stopped before it finished. Cleaning up and retrying.',
      );
      for (const entry of await fs.readdir(root, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith(stagePrefix)) {
          await fs.rm(join(root, entry.name), { recursive: true, force: true });
        }
      }
    } catch (error) {
      await release();
      throw error;
    }
  }
  return { path, release };
}
