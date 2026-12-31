/**
 * @file Deliver a real signal at the first project write without racing the CLI.
 */
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';

const { rename } = fs;
const target = resolve(process.env.EMULSIFY_E2E_FIRST_FILE);
const signal = process.env.EMULSIFY_E2E_SIGNAL;

fs.rename = async (from, to) => {
  await rename(from, to);
  if (to !== target) return;

  // SIGINT also fires when rollback renames the backup over the new file.
  // Wait for delivery, but never install a handler for an unhandled signal.
  const delivered = process.listenerCount(signal)
    ? once(process, signal)
    : null;
  // Signal listeners alone do not keep Node's event loop alive.
  const timeout = setTimeout(() => {
    throw new Error(`Timed out waiting for ${signal}`);
  }, 5000);
  process.kill(process.pid, signal);
  await delivered;
  clearTimeout(timeout);
};
syncBuiltinESMExports();
