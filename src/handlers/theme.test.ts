jest.mock('../lib/log', () => jest.fn());
jest.mock('./designInstall', () => ({
  installDesignAssets: jest.fn(),
  loadDesignContext: jest.fn(),
  readDesignDirectory: jest.fn(),
  removeDesignAssets: jest.fn(),
}));

import type { EmulsifyVariant } from '@emulsify-cli/config';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import CliError from '../lib/CliError.js';
import log from '../lib/log.js';
import {
  installDesignAssets,
  loadDesignContext,
  readDesignDirectory,
  removeDesignAssets,
  type DesignContext,
} from './designInstall.js';
import { themeAdd, themeList, themeRemove } from './theme.js';

const mockContext = jest.mocked(loadDesignContext);
const mockReadDirectory = jest.mocked(readDesignDirectory);
const mockInstall = jest.mocked(installDesignAssets);
const mockRemove = jest.mocked(removeDesignAssets);
const mockLog = jest.mocked(log);
const projectRoot = join(tmpdir(), 'theme-command-project');
const themesDirectory = 'src/themes';
const paletteFile = `${themesDirectory}/palette.tokens.json`;
const lightFile = `${themesDirectory}/light.tokens.json`;
const darkFile = `${themesDirectory}/dark.tokens.json`;
const rebuild = 'Run npm run tokens:build';

function asset(path: string) {
  return { path, destinationPath: path };
}

const variantConf: EmulsifyVariant = {
  platform: 'none',
  structureImplementations: [],
  components: [],
  themes: {
    rebuild,
    files: [asset(paletteFile)],
    items: [
      {
        name: 'light',
        label: 'Light',
        description: 'Light colors',
        files: [asset(lightFile)],
      },
      {
        name: 'dark',
        label: 'Dark',
        description: 'Dark colors',
        files: [asset(darkFile)],
      },
      {
        name: 'ocean',
        label: 'Ocean',
        description: 'Ocean colors',
        files: [asset(`${themesDirectory}/packs/ocean/roles.json`)],
      },
      {
        name: 'custom-path',
        label: 'Custom path',
        description: 'Uses a filename unrelated to its name',
        files: [asset(`${themesDirectory}/generic/roles.json`)],
      },
    ],
  },
};

function setContext(owners: string[], variant = variantConf) {
  const context = {
    variantConf: variant,
    installedOwners: new Set(owners),
    transaction: { projectRoot },
  } as DesignContext;
  mockContext.mockResolvedValue(context);
  return context;
}

function entries(names: string[], isDirectory = false) {
  return names.map((name) => ({
    name,
    isDirectory: () => isDirectory,
    isFile: () => !isDirectory,
  })) as Awaited<ReturnType<typeof readDesignDirectory>>;
}

describe('theme commands', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    setContext([]);
    mockReadDirectory.mockResolvedValue([]);
    mockInstall.mockResolvedValue(true);
  });

  it('lists installed and available themes, and discovers project-managed files and folders', async () => {
    setContext(['theme:light', 'theme-shared']);
    mockReadDirectory.mockImplementation(async (_root, folder) =>
      folder === normalize(themesDirectory)
        ? [
            ...entries([
              'light.tokens.json',
              'palette.tokens.json',
              'zinc.tokens.json',
              'aqua.tokens.json',
              '.hidden.tokens.json',
              'README.md',
            ]),
            ...entries(['not-a-file.tokens.json'], true),
          ]
        : [
            ...entries(['ocean', 'coral', 'aqua'], true),
            ...entries(['README.md']),
          ],
    );

    await themeList();

    expect(mockReadDirectory.mock.calls).toEqual([
      [projectRoot, normalize(themesDirectory)],
      [projectRoot, normalize(`${themesDirectory}/packs`)],
    ]);
    expect(mockLog.mock.calls.map(([, message]) => message)).toEqual([
      'light (installed) · Light — Light colors',
      'dark (available) · Dark — Dark colors',
      'ocean (available) · Ocean — Ocean colors',
      'custom-path (available) · Custom path — Uses a filename unrelated to its name',
      'aqua (project-managed)',
      'coral (project-managed)',
      'zinc (project-managed)',
    ]);
  });

  it('rejects commands for a variant without themes', async () => {
    setContext([], { ...variantConf, themes: undefined });
    await expect(themeList()).rejects.toThrow(
      'This system variant does not declare themes.',
    );
    expect(mockReadDirectory).not.toHaveBeenCalled();
  });

  it('adds selected themes in manifest order and installs shared files once', async () => {
    const context = setContext([]);
    const options = { discardChanges: true, yes: true };

    await expect(themeAdd(['dark', 'light'], options)).resolves.toBe(
      'Installed themes: light, dark.',
    );

    expect(mockInstall).toHaveBeenCalledWith(
      expect.objectContaining(context),
      [
        { ...asset(paletteFile), kind: 'file', owner: 'theme-shared' },
        { ...asset(lightFile), kind: 'file', owner: 'theme:light' },
        { ...asset(darkFile), kind: 'file', owner: 'theme:dark' },
      ],
      ['theme-shared', 'theme:light', 'theme:dark'],
      options,
    );
    expect(mockLog).toHaveBeenCalledWith('info', rebuild);
  });

  it('omits the rebuild reminder when the install is cancelled', async () => {
    mockInstall.mockResolvedValue(false);
    await expect(themeAdd(['light'])).resolves.toBe(
      'Theme install cancelled. No project files were changed.',
    );
    expect(mockLog).not.toHaveBeenCalled();
  });

  it('requires a declared name before adding a theme', async () => {
    await expect(themeAdd([])).rejects.toThrow(
      'Pass the names of the themes to install.',
    );
    await expect(themeAdd(['local'])).rejects.toThrow('Unknown theme "local".');
    expect(mockInstall).not.toHaveBeenCalled();
  });

  it('keeps shared files while another system theme is installed', async () => {
    const context = setContext(['theme:light', 'theme:dark', 'theme-shared']);
    await expect(themeRemove(['light'])).resolves.toBe(
      'Removed themes: light.',
    );
    expect(mockRemove).toHaveBeenCalledWith(
      expect.objectContaining(context),
      ['theme:light'],
      [lightFile],
    );
    expect(mockLog).toHaveBeenCalledWith('info', rebuild);
  });

  it('removes shared files with the last system theme', async () => {
    const context = setContext(['theme:light', 'theme-shared', 'skin:classic']);
    await expect(themeRemove([], { all: true })).resolves.toBe(
      'Removed themes: light.',
    );
    expect(mockRemove).toHaveBeenCalledWith(
      expect.objectContaining(context),
      ['theme:light', 'theme-shared'],
      [lightFile, paletteFile],
    );
  });

  it('reports when none of the declared themes are installed', async () => {
    await expect(themeRemove([], { all: true })).resolves.toBe(
      'No system themes are installed.',
    );
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('requires names or --all and protects themes outside the lock', async () => {
    await expect(themeRemove(['light'], { all: true })).rejects.toThrow(
      'Pass theme names or --all, not both.',
    );
    await expect(themeRemove([])).rejects.toThrow(
      'Pass the names of the themes to remove or use --all.',
    );
    await expect(themeRemove(['local'])).rejects.toThrow(
      'Unknown theme "local".',
    );
    await expect(themeRemove(['light'])).rejects.toThrow(
      'Theme "light" is not installed by this system.',
    );
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('propagates changed-file refusal without printing the rebuild reminder', async () => {
    setContext(['theme:light', 'theme-shared']);
    const failure = new CliError(
      `Cannot remove files changed or created by the project:\n  - ${lightFile}`,
    );
    mockRemove.mockRejectedValue(failure);
    await expect(themeRemove(['light'])).rejects.toBe(failure);
    expect(mockLog).not.toHaveBeenCalled();
  });
});
