import { confirm } from '@clack/prompts';
import log from '../lib/log.js';
import { note } from '../lib/session.js';
import type { InstallFileChange } from '../util/project/installTransaction.js';
import { runPrompt } from '../util/prompt/index.js';

export async function confirmDiscardFiles(
  files: InstallFileChange[],
  yes = false,
  signal?: AbortSignal,
): Promise<boolean> {
  note(files.map(({ path }) => path).join('\n'), 'Changed project files');
  return runPrompt({
    prompt: () =>
      confirm({
        message: 'Discard the project changes in these files?',
        initialValue: false,
        signal,
      }),
    nonInteractive: {
      error:
        'Discarding project changes requires confirmation. Pass --yes to accept.',
    },
    accept: { when: yes, value: true },
  }).catch((error: unknown) => {
    signal?.throwIfAborted();
    throw error;
  });
}

export function logInstallReport(
  files: InstallFileChange[],
  { dryRun = false }: { dryRun?: boolean } = {},
): void {
  const counts = {
    add: 0,
    replace: 0,
    keep: 0,
    restore: 0,
    skip: 0,
    delete: 0,
  };
  const labels = {
    add: 'Add',
    replace: 'Update',
    keep: 'Keep',
    restore: 'Restore',
    skip: 'Unchanged',
    delete: 'Delete',
  };
  for (const { action, path, source, migration } of files) {
    counts[action]++;
    if (migration) {
      const kind = migration.kind ?? 'colorway';
      const title = kind.charAt(0).toUpperCase() + kind.slice(1);
      log(
        'info',
        migration.collision
          ? `${title} migration collision from "${migration.from}" to "${path}". Resolve the paths and retry.`
          : `Migrated ${kind} file "${migration.from}" to "${path}".`,
      );
    }
    if (dryRun || action === 'keep') {
      const comparison =
        action === 'keep'
          ? source
            ? ` (system copy: ${source})`
            : ' (no incoming system copy)'
          : '';
      log('info', `${labels[action]} ${path}${comparison}`);
    }
  }
  log(
    'info',
    `Files: ${counts.add} added, ${counts.replace} updated, ${counts.keep} kept, ${counts.restore} restored, ${counts.skip} unchanged, ${counts.delete} deleted.`,
  );
}
