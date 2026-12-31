jest.mock('../lib/log', () => jest.fn());
jest.mock('../lib/session', () => ({ note: jest.fn() }));

import { CANCEL_SYMBOL, confirm } from '@clack/prompts';
import log from '../lib/log.js';
import { note } from '../lib/session.js';
import type { InstallFileChange } from '../util/project/installTransaction.js';
import { PromptCancelledError } from '../util/prompt/index.js';
import { confirmDiscardFiles, logInstallReport } from './installReport.js';

const files: InstallFileChange[] = [
  { action: 'add', path: 'components/cta/new.scss' },
  { action: 'replace', path: 'components/cta/cta.scss' },
  {
    action: 'keep',
    path: 'components/cta/cta.twig',
    source: '/cache/components/cta/cta.twig',
  },
  { action: 'keep', path: 'components/cta/old-local.css' },
  { action: 'restore', path: 'components/cta/cta.js' },
  { action: 'skip', path: 'components/cta/README.md' },
  { action: 'delete', path: 'components/cta/retired.scss' },
];
const kept = files.filter(({ action }) => action === 'keep');
const summary =
  'Files: 1 added, 1 updated, 2 kept, 1 restored, 1 unchanged, 1 deleted.';
const keepWithSource =
  'Keep components/cta/cta.twig (system copy: /cache/components/cta/cta.twig)';
const keepWithoutSource =
  'Keep components/cta/old-local.css (no incoming system copy)';

describe('install reports', () => {
  const originalIsTTY = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const setTTY = (value: boolean) =>
    Object.defineProperty(process.stdin, 'isTTY', {
      value,
      configurable: true,
    });

  beforeEach(() => {
    jest.resetAllMocks();
    setTTY(false);
  });

  afterAll(() => {
    if (originalIsTTY)
      Object.defineProperty(process.stdin, 'isTTY', originalIsTTY);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
  });

  it('prints the totals and cache paths for kept files', () => {
    logInstallReport(files);
    expect(jest.mocked(log).mock.calls).toEqual([
      ['info', keepWithSource],
      ['info', keepWithoutSource],
      ['info', summary],
    ]);
  });

  it('prints every planned action in dry runs', () => {
    logInstallReport(files, { dryRun: true });
    expect(jest.mocked(log).mock.calls.map(([, message]) => message)).toEqual([
      'Add components/cta/new.scss',
      'Update components/cta/cta.scss',
      keepWithSource,
      keepWithoutSource,
      'Restore components/cta/cta.js',
      'Unchanged components/cta/README.md',
      'Delete components/cta/retired.scss',
      summary,
    ]);
  });

  it('lists changed files and accepts --yes without prompting', async () => {
    await expect(confirmDiscardFiles(kept, true)).resolves.toBe(true);
    expect(note).toHaveBeenCalledWith(
      'components/cta/cta.twig\ncomponents/cta/old-local.css',
      'Changed project files',
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it('requires --yes to discard in a non-interactive terminal', async () => {
    await expect(confirmDiscardFiles(kept)).rejects.toThrow(
      'Discarding project changes requires confirmation. Pass --yes to accept.',
    );
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'returns the interactive choice %s',
    async (answer) => {
      setTTY(true);
      jest.mocked(confirm).mockResolvedValueOnce(answer);

      await expect(confirmDiscardFiles(kept)).resolves.toBe(answer);
      expect(confirm).toHaveBeenCalledWith({
        message: 'Discard the project changes in these files?',
        initialValue: false,
      });
    },
  );

  it('propagates cancellation from the discard prompt', async () => {
    setTTY(true);
    jest.mocked(confirm).mockResolvedValueOnce(CANCEL_SYMBOL);
    await expect(confirmDiscardFiles(kept)).rejects.toBeInstanceOf(
      PromptCancelledError,
    );
  });
});
