import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import CliError from '../../lib/CliError.js';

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

export async function acquireInstallGuard(root: string) {
  const path = join(root, '.emulsify-install-running');
  const marker = await fs
    .open(path, 'wx')
    .catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
      throw new CliError(
        `Another Emulsify install is running in this project. If it has stopped, remove "${path}" and retry.`,
      );
    });
  return {
    path,
    async release() {
      await marker.close();
      await fs.unlink(path);
    },
  };
}
