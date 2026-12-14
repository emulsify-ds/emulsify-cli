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
import { colorwayAdd, colorwayList, colorwayRemove } from './colorway.js';

const mockContext = jest.mocked(loadDesignContext);
const mockReadDirectory = jest.mocked(readDesignDirectory);
const mockInstall = jest.mocked(installDesignAssets);
const mockRemove = jest.mocked(removeDesignAssets);
const mockLog = jest.mocked(log);
const projectRoot = join(tmpdir(), 'colorway-command-project');
const colorwaysDirectory = 'src/colorways';
const paletteFile = `${colorwaysDirectory}/palette.tokens.json`;
const lightFile = `${colorwaysDirectory}/light.tokens.json`;
const darkFile = `${colorwaysDirectory}/dark.tokens.json`;
const rebuild = 'Run npm run tokens:build';

function asset(path: string) {
  return { path, destinationPath: path };
}

const variantConf: EmulsifyVariant = {
  platform: 'none',
  structureImplementations: [],
  components: [],
  colorways: {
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
        files: [asset(`${colorwaysDirectory}/packs/ocean/roles.json`)],
      },
      {
        name: 'custom-path',
        label: 'Custom path',
        description: 'Uses a filename unrelated to its name',
        files: [asset(`${colorwaysDirectory}/generic/roles.json`)],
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

describe('colorway commands', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    setContext([]);
    mockReadDirectory.mockResolvedValue([]);
    mockInstall.mockResolvedValue(true);
  });

  it('lists installed and available colorways, and discovers project-managed files and folders', async () => {
    setContext(['colorway:light', 'colorway-shared']);
    mockReadDirectory.mockImplementation(async (_root, folder) =>
      folder === normalize(colorwaysDirectory)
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

    await colorwayList();

    expect(mockReadDirectory.mock.calls).toEqual([
      [projectRoot, normalize(colorwaysDirectory)],
      [projectRoot, normalize(`${colorwaysDirectory}/packs`)],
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

  it('rejects commands for a variant without colorways', async () => {
    setContext([], { ...variantConf, colorways: undefined });
    await expect(colorwayList()).rejects.toThrow(
      'This system variant does not declare colorways.',
    );
    expect(mockReadDirectory).not.toHaveBeenCalled();
  });

  it('lists legacy manifest items alongside project files', async () => {
    setContext(['colorway:light'], {
      ...variantConf,
      themes: variantConf.colorways,
      colorways: undefined,
    });
    mockReadDirectory.mockResolvedValue(entries(['opal.tokens.json']));

    await colorwayList();

    expect(mockLog).toHaveBeenCalledWith(
      'info',
      'light (installed) · Light — Light colors',
    );
    expect(mockLog).toHaveBeenCalledWith('info', 'opal (project-managed)');
  });

  it('finds custom mappings in both layouts and deduplicates their names', async () => {
    setContext(['colorway:light'], {
      ...variantConf,
      colorways: {
        rebuild,
        files: [
          {
            ...asset(paletteFile),
            legacyDestinationPath: 'src/themes/palette.tokens.json',
          },
        ],
        items: [
          {
            name: 'light',
            label: 'Light',
            description: 'Light colors',
            files: [
              {
                ...asset(lightFile),
                legacyDestinationPath: 'src/themes/light.tokens.json',
              },
            ],
          },
        ],
      },
    });
    mockReadDirectory.mockImplementation(async (_root, folder) =>
      folder === normalize('src/themes')
        ? entries([
            'light.tokens.json',
            'palette.tokens.json',
            'opal.tokens.json',
            'ruby.tokens.json',
          ])
        : entries(['opal.tokens.json']),
    );

    await colorwayList();

    expect(mockLog.mock.calls.map(([, message]) => message)).toEqual([
      'light (installed) · Light — Light colors',
      'opal (project-managed)',
      'ruby (project-managed)',
    ]);
  });

  it('adds selected colorways in manifest order and installs shared files once', async () => {
    const context = setContext([]);
    const options = { discardChanges: true, yes: true };

    await expect(colorwayAdd(['dark', 'light'], options)).resolves.toBe(
      'Installed colorways: light, dark.',
    );

    expect(mockInstall).toHaveBeenCalledWith(
      expect.objectContaining(context),
      [
        { ...asset(paletteFile), kind: 'file', owner: 'colorway-shared' },
        { ...asset(lightFile), kind: 'file', owner: 'colorway:light' },
        { ...asset(darkFile), kind: 'file', owner: 'colorway:dark' },
      ],
      ['colorway-shared', 'colorway:light', 'colorway:dark'],
      options,
    );
    expect(mockLog).toHaveBeenCalledWith('info', rebuild);
  });

  it('omits the rebuild reminder when the install is cancelled', async () => {
    mockInstall.mockResolvedValue(false);
    await expect(colorwayAdd(['light'])).resolves.toBe(
      'Colorway install cancelled. No project files were changed.',
    );
    expect(mockLog).not.toHaveBeenCalled();
  });

  it('requires a declared name before adding a colorway', async () => {
    await expect(colorwayAdd([])).rejects.toThrow(
      'Pass the names of the colorways to install.',
    );
    await expect(colorwayAdd(['local'])).rejects.toThrow(
      'Unknown colorway "local".',
    );
    expect(mockInstall).not.toHaveBeenCalled();
  });

  it('keeps shared files while another system colorway is installed', async () => {
    const context = setContext([
      'colorway:light',
      'colorway:dark',
      'colorway-shared',
    ]);
    await expect(colorwayRemove(['light'])).resolves.toBe(
      'Removed colorways: light.',
    );
    expect(mockRemove).toHaveBeenCalledWith(
      expect.objectContaining(context),
      ['colorway:light'],
      [lightFile],
    );
    expect(mockLog).toHaveBeenCalledWith('info', rebuild);
  });

  it('removes shared files with the last system colorway', async () => {
    const context = setContext([
      'colorway:light',
      'colorway-shared',
      'skin:classic',
    ]);
    await expect(colorwayRemove([], { all: true })).resolves.toBe(
      'Removed colorways: light.',
    );
    expect(mockRemove).toHaveBeenCalledWith(
      expect.objectContaining(context),
      ['colorway:light', 'colorway-shared'],
      [lightFile, paletteFile],
    );
  });

  it('reports when none of the declared colorways are installed', async () => {
    await expect(colorwayRemove([], { all: true })).resolves.toBe(
      'No system colorways are installed.',
    );
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('requires names or --all and protects colorways outside the lock', async () => {
    await expect(colorwayRemove(['light'], { all: true })).rejects.toThrow(
      'Pass colorway names or --all, not both.',
    );
    await expect(colorwayRemove([])).rejects.toThrow(
      'Pass the names of the colorways to remove or use --all.',
    );
    await expect(colorwayRemove(['local'])).rejects.toThrow(
      'Unknown colorway "local".',
    );
    await expect(colorwayRemove(['light'])).rejects.toThrow(
      'Colorway "light" is not installed by this system.',
    );
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('propagates changed-file refusal without printing the rebuild reminder', async () => {
    setContext(['colorway:light', 'colorway-shared']);
    const failure = new CliError(
      `Cannot remove files changed or created by the project:\n  - ${lightFile}`,
    );
    mockRemove.mockRejectedValue(failure);
    await expect(colorwayRemove(['light'])).rejects.toBe(failure);
    expect(mockLog).not.toHaveBeenCalled();
  });
});
