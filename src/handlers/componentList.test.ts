/**
 * @file Unit tests for the component list handler.
 */

jest.mock('../lib/log', () => jest.fn());
jest.mock('../lib/session', () => ({ note: jest.fn() }));
jest.mock('../util/project/getEmulsifyConfig', () => jest.fn());
jest.mock('../util/fs/findFileInCurrentPath', () => jest.fn());
jest.mock('../util/project/installTransaction', () => ({
  readInstallLock: jest.fn(),
}));
jest.mock('../util/cache/getJsonFromCachedFile', () => jest.fn());
jest.mock('../util/cache/cloneIntoCache', () => jest.fn());

import type { EmulsifySystem } from '@emulsify-cli/config';
import { join, resolve } from 'node:path';
import log from '../lib/log.js';
import { note } from '../lib/session.js';
import { EMULSIFY_SYSTEM_CONFIG_FILE } from '../lib/constants.js';
import getEmulsifyConfig from '../util/project/getEmulsifyConfig.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import { readInstallLock } from '../util/project/installTransaction.js';
import getJsonFromCachedFile from '../util/cache/getJsonFromCachedFile.js';
import cloneIntoCache from '../util/cache/cloneIntoCache.js';
import componentList, { formatComponentList } from './componentList.js';

const logMock = log as jest.Mock;
const noteMock = note as jest.Mock;
const getEmulsifyConfigMock = getEmulsifyConfig as jest.Mock;
const getJsonFromCachedFileMock = getJsonFromCachedFile as jest.Mock;
const cloneIntoCacheMock = cloneIntoCache as jest.Mock;
const cloneSystemMock = jest.fn();
const root = resolve('component-list-project');

const projectConfig = {
  project: {
    platform: 'drupal',
    name: 'Cornflake',
    machineName: 'cornflake',
  },
  starter: {
    repository: 'https://github.com/emulsify-ds/emulsify-starter',
  },
  system: {
    repository: 'https://github.com/emulsify-ds/compound.git',
    checkout: 'main',
  },
  variant: {
    platform: 'drupal',
    structureImplementations: [
      {
        name: 'base',
        directory: 'components/00-base',
      },
    ],
  },
};

const variant = {
  platform: 'drupal',
  structureImplementations: projectConfig.variant.structureImplementations,
  components: [
    {
      name: 'button',
      structure: 'base',
    },
    {
      name: 'card',
      structure: 'base',
    },
  ],
};

const lock = {
  repository: projectConfig.system.repository + '/',
  checkout: 'previous',
  installedOwners: ['skin:button', 'component:card', 'component:retired'],
  files: {},
};

const system = {
  name: 'compound',
  homepage: 'https://example.com/compound',
  repository: 'https://github.com/emulsify-ds/compound.git',
  structure: [
    {
      name: 'base',
      description: 'Base components',
    },
  ],
  variants: [variant],
} as EmulsifySystem;

describe('componentList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The handler clones systems through a higher-order cache helper.
    cloneIntoCacheMock.mockReturnValue(cloneSystemMock);
    cloneSystemMock.mockResolvedValue(undefined);
    getEmulsifyConfigMock.mockResolvedValue(projectConfig);
    jest
      .mocked(findFileInCurrentPath)
      .mockReturnValue(join(root, 'project.emulsify.json'));
    getJsonFromCachedFileMock.mockResolvedValue(system);
  });

  it('throws when no Emulsify project is detected', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce(undefined);

    await expect(componentList()).rejects.toThrow(
      'No Emulsify project detected. You must run this command within an existing Emulsify project. For more information about creating Emulsify projects, run "emulsify init --help"',
    );
  });

  it('shows no installed components for a new project with a starter lock', async () => {
    getEmulsifyConfigMock.mockResolvedValue({
      project: projectConfig.project,
      starter: projectConfig.starter,
    });
    const starterLock = {
      repository: projectConfig.starter.repository,
      checkout: 'a'.repeat(40),
      installedOwners: [],
      files: { 'button.twig': { sha256: 'b'.repeat(64), owners: [] } },
    };
    jest
      .mocked(readInstallLock)
      .mockResolvedValueOnce(starterLock)
      .mockResolvedValueOnce(starterLock)
      .mockResolvedValueOnce(starterLock);

    await expect(componentList()).resolves.toBe('No components are installed.');
    await expect(componentList({ installed: true })).resolves.toBe(
      'No components are installed.',
    );
    expect(JSON.parse(await componentList({ json: true }))).toEqual({
      available: [],
      installed: [],
    });
    expect(cloneIntoCacheMock).not.toHaveBeenCalled();
  });

  it('throws when no system is configured', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      system: undefined,
    });

    await expect(componentList()).rejects.toThrow(
      'You must select and install a system before you can list components. To see a list of out-of-the-box systems, run "emulsify system list". You can install a system by running "emulsify system install [name]"',
    );
  });

  it('still asks for a system when a detached project has a different lock', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      project: projectConfig.project,
      starter: projectConfig.starter,
    });
    jest.mocked(readInstallLock).mockResolvedValueOnce({
      ...lock,
      installedOwners: [],
    });
    await expect(componentList()).rejects.toThrow(
      'You must select and install a system before you can list components.',
    );
  });

  it('throws when no variant is configured', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      variant: undefined,
    });

    await expect(componentList()).rejects.toThrow(
      'You must select and install a system before you can list components. To see a list of out-of-the-box systems, run "emulsify system list". You can install a system by running "emulsify system install [name]"',
    );
  });

  it('throws when the configured system repository is invalid', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      system: {
        repository: 'not-a-git-url',
        checkout: 'main',
      },
    });

    await expect(componentList()).rejects.toThrow(
      'The repository URL must end in .git.',
    );
  });

  it('throws when the configured system repository has no parseable name', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      system: {
        repository: 'file://%',
        checkout: 'main',
      },
    });

    await expect(componentList()).rejects.toThrow(
      'The system specified in your project configuration is not valid. Please make sure your project.emulsify.json file contains a system.repository value that is a valid git url',
    );
  });

  it('throws when the system is not clone-able', async () => {
    cloneSystemMock.mockRejectedValueOnce(new Error('clone failed'));

    await expect(componentList()).rejects.toThrow(
      'The system specified in your project configuration is not clone-able, or has an invalid checkout value.',
    );
  });

  it('throws when the cached system configuration is invalid', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(undefined);

    await expect(componentList()).rejects.toThrow(
      'Unable to load configuration for the compound system. Please make sure the system is installed.',
    );

    expect(getJsonFromCachedFileMock).toHaveBeenCalledWith({
      bucket: 'systems',
      itemPath: ['compound'],
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: 'main',
      fileName: EMULSIFY_SYSTEM_CONFIG_FILE,
    });
  });

  it('throws when the configured variant is not found', async () => {
    const wordpressVariant = {
      ...variant,
      platform: 'wordpress',
    };
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      variant: {
        ...projectConfig.variant,
        platform: 'none',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [wordpressVariant],
    });

    await expect(componentList()).rejects.toThrow(
      'Unable to find configuration for the variant none within the system compound.',
    );
  });

  it('lists each component from the configured variant on the happy path', async () => {
    await componentList();

    expect(noteMock).toHaveBeenCalledTimes(1);
    const [body, title] = noteMock.mock.calls[0];
    expect(title).toBe('Available components');
    expect(body).toContain('button');
    expect(body).toContain('card');
  });

  it('summarizes what the variant offers', async () => {
    await expect(componentList()).resolves.toBe(
      '2 components across 1 structure',
    );
  });

  it('marks only component owners from the configured system and variant', async () => {
    jest.mocked(readInstallLock).mockResolvedValueOnce(lock);
    await componentList();
    expect(readInstallLock).toHaveBeenCalledWith(root);
    expect(noteMock).toHaveBeenCalledWith(
      'base  ·  2 components\n  button\n  card    installed',
      'Available components',
    );
  });

  it('filters the displayed rows and summary with --installed', async () => {
    jest.mocked(readInstallLock).mockResolvedValueOnce(lock);
    await expect(componentList({ installed: true })).resolves.toBe(
      '1 component across 1 structure',
    );
    expect(noteMock).toHaveBeenCalledWith(
      'base  ·  1 component\n  card  installed',
      'Installed components',
    );
  });

  it('treats missing and foreign locks as having no installed components', async () => {
    jest
      .mocked(readInstallLock)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        ...lock,
        repository: 'https://example.com/other.git',
      });
    await expect(componentList({ installed: true })).resolves.toBe(
      'No components are installed.',
    );
    expect(JSON.parse(await componentList({ json: true }))).toEqual({
      available: ['button', 'card'],
      installed: [],
    });
    expect(noteMock).not.toHaveBeenCalled();
  });

  it('returns both lists in manifest order without rendering a note for --json', async () => {
    jest.mocked(readInstallLock).mockResolvedValueOnce({
      ...lock,
      installedOwners: [...lock.installedOwners, 'component:button'],
    });
    const output = await componentList({ json: true, refresh: true });
    expect(JSON.parse(output)).toEqual({
      available: ['button', 'card'],
      installed: ['button', 'card'],
    });
    expect(noteMock).not.toHaveBeenCalled();
    expect(logMock).not.toHaveBeenCalled();
    expect(cloneIntoCacheMock).toHaveBeenCalledWith('systems', ['compound'], {
      refresh: true,
    });
  });

  it('does not write one loose line per component', async () => {
    await componentList();

    expect(logMock).not.toHaveBeenCalled();
  });

  it('requests a remote freshness check when refresh is enabled', async () => {
    await componentList({ refresh: true });

    expect(cloneIntoCacheMock).toHaveBeenCalledWith('systems', ['compound'], {
      refresh: true,
    });
  });
});

describe('formatComponentList', () => {
  it('shows component and npm dependencies in the same notes', () => {
    const block = formatComponentList([
      {
        name: 'slider',
        structure: 'molecules',
        dependency: ['button', 'icons'],
        npmDependencies: { swiper: '^11.2.0', '@fixture/slider': '~1.0.0' },
      },
    ]);

    expect(block).toContain(
      'slider  needs button, icons  ·  npm swiper, @fixture/slider',
    );
  });

  it('groups components by structure and counts the required ones', () => {
    const block = formatComponentList([
      { name: 'buttons', structure: 'atoms', required: true },
      { name: 'tooltip', structure: 'atoms' },
      { name: 'card', structure: 'molecules', dependency: ['buttons', 'text'] },
    ]);

    expect(block).toBe(
      [
        'atoms  \u00b7  2 components  \u00b7  1 required',
        '  buttons  required',
        '  tooltip',
        '',
        'molecules  \u00b7  1 component',
        '  card     needs buttons, text',
      ].join('\n'),
    );
  });

  it('surfaces what each component drags in with it', () => {
    const block = formatComponentList([
      {
        name: 'accordion',
        structure: 'molecules',
        dependency: ['buttons', 'images', 'text', 'links', 'lists'],
      },
    ]);

    expect(block).toContain('needs buttons, images, text, links, lists');
  });

  it('reports an empty variant plainly', () => {
    expect(formatComponentList([])).toBe('This variant offers no components.');
  });
});
