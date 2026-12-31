/**
 * @file Unit tests for the system install handler.
 */

jest.mock('../lib/log', () => jest.fn());
jest.mock('../util/system/getAvailableSystems', () => jest.fn());
jest.mock('../util/cache/cloneIntoCache', () => jest.fn());
jest.mock('../util/cache/getCachedItemCheckout', () => jest.fn());
jest.mock('../util/getRepositoryLatestTag', () => jest.fn());
jest.mock('node:fs/promises', () => ({ readFile: jest.fn() }));
jest.mock('../util/project/installTransaction', () => ({
  readInstallLock: jest.fn(),
  runInstallTransaction: jest.fn(),
}));
jest.mock('../util/project/installDependencies', () => jest.fn());
jest.mock('../util/cache/getJsonFromCachedFile', () => jest.fn());
jest.mock('../util/project/getEmulsifyConfig', () => jest.fn());
jest.mock('../util/fs/findFileInCurrentPath', () => jest.fn());
jest.mock('../util/fs/executeScript', () => jest.fn());
jest.mock('../lib/session', () => ({
  __esModule: true,
  markSessionMayHaveChanges: jest.fn(),
  note: jest.fn(),
  onAbort: jest.fn(() => () => undefined),
  spinner: jest.fn(),
}));
// The prompt library ships ESM only, so a factory keeps it out of the CommonJS
// test runtime while still exposing the cancellation helper prompts rely on.
jest.mock('@clack/prompts', () => {
  const CANCEL_SYMBOL = Symbol.for('clack:cancel');

  return {
    __esModule: true,
    CANCEL_SYMBOL,
    confirm: jest.fn(),
    groupMultiselect: jest.fn(),
    multiselect: jest.fn(),
    select: jest.fn(),
    text: jest.fn(),
    isCancel: (value: unknown) => value === CANCEL_SYMBOL,
  };
});

import { readFile as readProjectFile } from 'node:fs/promises';
import fs from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';
import type { EmulsifySystem, EmulsifyVariant } from '@emulsify-cli/config';
import {
  CANCEL_SYMBOL,
  confirm,
  groupMultiselect,
  multiselect,
  select,
  text,
} from '@clack/prompts';
import log from '../lib/log.js';
import { note, spinner } from '../lib/session.js';
import {
  EMULSIFY_PROJECT_CONFIG_FILE,
  EMULSIFY_PROJECT_HOOK_FOLDER,
  EMULSIFY_PROJECT_HOOK_SYSTEM_INSTALL,
} from '../lib/constants.js';
import getAvailableSystems from '../util/system/getAvailableSystems.js';
import cloneIntoCache from '../util/cache/cloneIntoCache.js';
import getCachedItemCheckout from '../util/cache/getCachedItemCheckout.js';
import getRepositoryLatestTag from '../util/getRepositoryLatestTag.js';
import { runInstallTransaction } from '../util/project/installTransaction.js';
import installDependencies from '../util/project/installDependencies.js';
import getJsonFromCachedFile from '../util/cache/getJsonFromCachedFile.js';
import getEmulsifyConfig from '../util/project/getEmulsifyConfig.js';
import findFileInCurrentPath from '../util/fs/findFileInCurrentPath.js';
import executeScript from '../util/fs/executeScript.js';
import { PromptCancelledError } from '../util/prompt/index.js';
import systemInstall, {
  formatSystemInstallReview,
  getSystemRepoInfo,
} from './systemInstall.js';

const logMock = log as jest.Mock;
const getAvailableSystemsMock = getAvailableSystems as jest.Mock;
const cloneIntoCacheMock = cloneIntoCache as jest.Mock;
const cloneSystemMock = jest.fn();
const getCachedItemCheckoutMock = getCachedItemCheckout as jest.Mock;
const getRepositoryLatestTagMock = getRepositoryLatestTag as jest.Mock;
const installMock = jest.mocked(runInstallTransaction);
const installDependenciesMock = jest.mocked(installDependencies);
const getJsonFromCachedFileMock = getJsonFromCachedFile as jest.Mock;
const getEmulsifyConfigMock = getEmulsifyConfig as jest.Mock;
const findFileInCurrentPathMock = findFileInCurrentPath as jest.Mock;
const executeScriptMock = executeScript as jest.Mock;
const existsSyncMock = fs.existsSync as jest.Mock;
const readFileMock = jest.mocked(fs.promises.readFile);
const noteMock = note as jest.Mock;
const spinnerMock = spinner as jest.Mock;
const progress = { start: jest.fn(), stop: jest.fn(), error: jest.fn() };
const confirmMock = confirm as unknown as jest.Mock;
const textMock = text as unknown as jest.Mock;
const selectMock = select as unknown as jest.Mock;
const originalStdinIsTTY = process.stdin.isTTY;
const projectRoot = resolve('/project');
const projectConfigPath = join(projectRoot, EMULSIFY_PROJECT_CONFIG_FILE);
const packagePath = join(projectRoot, 'package.json');
const systemInstallHookPath = join(
  projectRoot,
  EMULSIFY_PROJECT_HOOK_FOLDER,
  EMULSIFY_PROJECT_HOOK_SYSTEM_INSTALL,
);

function setStdinIsTTY(value: boolean | undefined) {
  Object.defineProperty(process.stdin, 'isTTY', {
    value,
    configurable: true,
  });
}

const projectConfig = {
  project: {
    platform: 'drupal',
    name: 'Cornflake',
    machineName: 'cornflake',
  },
  starter: {
    repository: 'https://github.com/emulsify-ds/emulsify-starter',
  },
};

const variant: EmulsifyVariant = {
  platform: 'drupal',
  structureImplementations: [
    {
      name: 'base',
      directory: 'components/00-base',
    },
  ],
  components: [
    {
      name: 'button',
      structure: 'base',
      required: true,
    },
    {
      name: 'card',
      structure: 'base',
    },
  ],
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

const variantWithPackages: EmulsifyVariant = {
  ...variant,
  components: [
    { ...variant.components[0], npmDependencies: { swiper: '^11.2.0' } },
    { ...variant.components[1], npmDependencies: { 'focus-trap': '~7.6.0' } },
  ],
};
const systemWithPackages = { ...system, variants: [variantWithPackages] };
const explicitSystem = { repository: system.repository, checkout: 'main' };

const availableSystems = [
  {
    name: 'compound',
    label: 'Compound',
    description: 'Accessible, tested components. Drupal, WordPress, plain.',
    repository: 'https://github.com/emulsify-ds/compound.git',
    platforms: ['none', 'drupal', 'wordpress'],
  },
  {
    name: 'emulsify-ui-kit',
    label: 'Emulsify UI Kit',
    description: 'Broader design-system starter kit.',
    repository: 'https://github.com/emulsify-ds/emulsify-ui-kit.git',
    platforms: ['none', 'drupal', 'wordpress'],
  },
];

const builtInSource = {
  kind: 'built-in' as const,
  reference: availableSystems[0],
};
const customSource = { kind: 'custom' as const };
const cancelSource = { kind: 'cancel' as const };

function wizardStep(step: number, total?: number): string {
  return total ? `Step ${step} of ${total}` : `Step ${step}`;
}

function queueBuiltInWizard({
  variantIndex = 0,
  installAll = false,
  confirmed = true,
}: {
  variantIndex?: number;
  installAll?: boolean;
  confirmed?: boolean | typeof CANCEL_SYMBOL;
} = {}): void {
  selectMock
    .mockResolvedValueOnce(builtInSource)
    .mockResolvedValueOnce(variantIndex)
    .mockResolvedValueOnce(installAll);
  confirmMock.mockResolvedValueOnce(confirmed);
}

describe('getSystemRepoInfo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getAvailableSystemsMock.mockResolvedValue(availableSystems);
  });

  it('returns repository information from explicit repository options', async () => {
    await expect(
      getSystemRepoInfo(undefined, {
        repository: 'https://github.com/example/custom-system.git',
        checkout: 'v1.0.0',
      }),
    ).resolves.toEqual({
      name: 'custom-system',
      repository: 'https://github.com/example/custom-system.git',
      checkout: 'v1.0.0',
    });
  });

  it('returns repository information from a local path without a .git suffix', async () => {
    const repository = resolve('/fixtures/custom-system');

    await expect(
      getSystemRepoInfo(undefined, {
        repository,
        checkout: 'main',
      }),
    ).resolves.toEqual({
      name: 'custom-system',
      repository,
      checkout: 'main',
    });
  });

  it('throws invalid explicit repository URLs', async () => {
    await expect(
      getSystemRepoInfo(undefined, {
        repository: 'https://github.com/example/custom-system',
        checkout: 'v1.0.0',
      }),
    ).rejects.toThrow('The repository URL must end in .git.');
  });

  it('rejects a repository without a checkout instead of falling back to a named system', async () => {
    await expect(
      getSystemRepoInfo('compound', {
        repository: 'https://github.com/example/custom-system.git',
      }),
    ).rejects.toThrow(
      'The --repository option requires --checkout when installing a custom system.',
    );

    expect(getAvailableSystemsMock).not.toHaveBeenCalled();
  });

  it('rejects a checkout without a repository instead of falling back to a named system', async () => {
    await expect(
      getSystemRepoInfo('compound', {
        checkout: 'v1.0.0',
      }),
    ).rejects.toThrow(
      'The --checkout option requires --repository when installing a custom system.',
    );

    expect(getAvailableSystemsMock).not.toHaveBeenCalled();
  });

  it('returns nothing when an explicit repository has no parseable name', async () => {
    await expect(
      getSystemRepoInfo(undefined, {
        repository: 'file://%',
        checkout: 'v1.0.0',
      }),
    ).resolves.toBeUndefined();
  });

  it('returns repository information from an available system name', async () => {
    await expect(getSystemRepoInfo('compound', {})).resolves.toEqual({
      name: 'compound',
      repository: 'https://github.com/emulsify-ds/compound.git',
    });
  });

  it('returns repository information from the emulsify-ui-kit system name', async () => {
    await expect(getSystemRepoInfo('emulsify-ui-kit', {})).resolves.toEqual({
      name: 'emulsify-ui-kit',
      repository: 'https://github.com/emulsify-ds/emulsify-ui-kit.git',
    });
  });
});

describe('formatSystemInstallReview', () => {
  it('formats a local source, omitted checkout, zero components, and plural asset destinations', () => {
    expect(
      formatSystemInstallReview(
        'Local System',
        '/fixtures/local-system.git',
        undefined,
        { ...variant, platform: 'none' },
        {
          components: [],
          requiredComponentCount: 0,
          totalComponentCount: 2,
          componentParentDestinations: [],
          directoryAssetDestinations: ['assets/fonts/', 'assets/images/'],
          fileAssetDestinations: [],
          directoryAssetCount: 2,
          fileAssetCount: 0,
          totalAssetCount: 2,
        },
        false,
      ),
    ).toBe(`  System         Local System
  Source         /fixtures/local-system
  Component set  Platform-neutral
  Scope          Essentials only
  Will install   0 components  →  none
                 2 asset folders  →  assets/fonts/, assets/images/
  npm packages   none`);
  });

  it('preserves a root destination marker when formatting component directories', () => {
    expect(
      formatSystemInstallReview(
        'Local System',
        '/fixtures/local-system',
        'main',
        variant,
        {
          components: [variant.components[0]],
          requiredComponentCount: 1,
          totalComponentCount: 2,
          componentParentDestinations: ['.'],
          directoryAssetDestinations: [],
          fileAssetDestinations: [],
          directoryAssetCount: 0,
          fileAssetCount: 0,
          totalAssetCount: 0,
        },
        true,
      ),
    ).toContain('Will install   1 component  →  .');
  });

  it('decodes a file URL source and removes its Git suffix', () => {
    const repositoryPath = resolve('/fixtures/local system');
    const repository = pathToFileURL(`${repositoryPath}.git`).href;

    const review = formatSystemInstallReview(
      'Local System',
      repository,
      'main',
      variant,
      {
        components: [],
        requiredComponentCount: 0,
        totalComponentCount: 0,
        componentParentDestinations: [],
        directoryAssetDestinations: [],
        fileAssetDestinations: [],
        directoryAssetCount: 0,
        fileAssetCount: 0,
        totalAssetCount: 0,
      },
      false,
    );
    const sourceLine = review
      .split('\n')
      .find((line) => line.includes('Source'));

    expect(sourceLine).toContain('local system');
    expect(sourceLine).not.toContain('%20');
    expect(sourceLine).not.toContain('.git');
  });
});

function getProjectWrite(path: string) {
  return installMock.mock.calls[0]?.[0].projectWrites?.find(
    (write) => write.path === path,
  );
}

function plannedConfig() {
  const projectWrite = getProjectWrite(projectConfigPath);
  expect(projectWrite).toBeDefined();
  const { system, variant } = JSON.parse(projectWrite!.contents);
  return { system, variant };
}

function expectComponents(...names: string[]) {
  const { items, repositoryRoot } = installMock.mock.calls[0][0];
  expect(items.filter(({ owner }) => owner.startsWith('component:'))).toEqual(
    names.map((name) => ({
      owner: `component:${name}`,
      source: join(repositoryRoot, 'components', '00-base', name),
      destination: join(projectRoot, 'components', '00-base', name),
    })),
  );
}

describe('systemInstall', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    confirmMock.mockReset();
    textMock.mockReset();
    jest.mocked(multiselect).mockReset();
    selectMock.mockReset();
    setStdinIsTTY(false);
    // The handler clones systems through a higher-order cache helper.
    cloneIntoCacheMock.mockReturnValue(cloneSystemMock);
    cloneSystemMock.mockResolvedValue(undefined);
    getAvailableSystemsMock.mockResolvedValue(availableSystems);
    getCachedItemCheckoutMock.mockResolvedValue('main');
    getRepositoryLatestTagMock.mockResolvedValue('v1.0.0');
    installMock.mockResolvedValue({
      files: [],
      rewritten: 0,
      rewriteFiles: [],
    });
    installDependenciesMock.mockResolvedValue('npm installed packages');
    spinnerMock.mockReturnValue(progress);
    readFileMock.mockResolvedValue('{"name":"fixture"}');
    jest
      .mocked(readProjectFile)
      .mockImplementation(async () =>
        JSON.stringify(await getEmulsifyConfigMock.mock.results[0].value),
      );
    getJsonFromCachedFileMock.mockResolvedValue(system);
    getEmulsifyConfigMock.mockResolvedValue(projectConfig);
    // A found project config plus an existing hook covers the optional hook branch.
    findFileInCurrentPathMock.mockReturnValue(projectConfigPath);
    existsSyncMock.mockImplementation((path) => path === systemInstallHookPath);
    executeScriptMock.mockResolvedValue(undefined);
  });

  afterAll(() => {
    setStdinIsTTY(originalStdinIsTTY);
  });

  it('throws when no Emulsify project is detected', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce(undefined);

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'No Emulsify project detected. You must run this command within an existing Emulsify project. For more information about creating Emulsify projects, run "emulsify init --help"',
    );
  });

  it('throws when a system is already configured', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      system: {
        repository: 'https://github.com/emulsify-ds/compound.git',
        checkout: 'main',
      },
    });

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'This Emulsify project already has a component system configured. Run "emulsify component list" to see what is available. To choose a different system, run "emulsify system detach" first.',
    );
  });

  it('renders the step-one catalog and Cancel choice', async () => {
    setStdinIsTTY(true);
    selectMock.mockResolvedValueOnce(cancelSource);

    await expect(systemInstall(undefined, {})).resolves.toBe(
      'System install cancelled.',
    );

    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(selectMock).toHaveBeenCalledWith({
      message: 'Which system?',
      options: [
        {
          value: builtInSource,
          label: 'Compound',
          hint: 'Accessible, tested components. Drupal, WordPress, plain.',
        },
        {
          value: {
            kind: 'built-in',
            reference: availableSystems[1],
          },
          label: 'Emulsify UI Kit',
          hint: 'Broader design-system starter kit.',
        },
        {
          value: customSource,
          label: 'Bring your own',
          hint: 'Install from a git repository you control.',
        },
        {
          value: cancelSource,
          label: 'Cancel',
          hint: 'Leave this project unchanged.',
        },
      ],
    });
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(1));
    expect(cloneIntoCacheMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
  });

  it('walks a built-in system through all four guided steps and reviews Essentials', async () => {
    const guidedVariant = {
      ...variantWithPackages,
      directories: [
        {
          name: 'fonts',
          path: 'assets/fonts',
          destinationPath: 'assets/fonts',
        },
      ],
      files: [
        {
          name: 'tokens',
          path: 'assets/tokens.css',
          destinationPath: 'styles/tokens.css',
        },
      ],
    } as EmulsifyVariant;
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [guidedVariant],
    });
    setStdinIsTTY(true);
    queueBuiltInWizard();

    await expect(systemInstall(undefined, {})).resolves.toBe(
      'Compound installed  \u00b7  drupal component set  \u00b7  added 1 npm package',
    );

    expect(selectMock).toHaveBeenCalledTimes(3);
    expect(selectMock).toHaveBeenNthCalledWith(3, {
      message: 'How much do you want to install?',
      options: [
        {
          value: false,
          label: 'Essentials only',
          hint: '1 required component',
        },
        {
          value: true,
          label: 'Everything',
          hint: '2 components',
        },
      ],
      initialValue: false,
    });
    expect(confirmMock).toHaveBeenCalledWith({
      message: 'Install now?',
      initialValue: true,
    });
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(cloneIntoCacheMock).toHaveBeenCalledWith('systems', ['compound'], {
      refresh: true,
    });
    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: 'v1.0.0',
    });
    expect(plannedConfig()).toEqual({
      system: {
        repository: 'https://github.com/emulsify-ds/compound.git',
        checkout: 'v1.0.0',
      },
      variant: {
        platform: 'drupal',
        structureImplementations: variant.structureImplementations,
      },
    });
    expectComponents('button');
    expect(installMock.mock.calls[0][0].items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          owner: 'directory:fonts',
          destination: join(projectRoot, 'assets', 'fonts'),
        }),
        expect.objectContaining({
          owner: 'file:tokens',
          destination: join(projectRoot, 'styles', 'tokens.css'),
        }),
      ]),
    );
    expect(logMock).toHaveBeenCalledWith(
      'info',
      'Loading Compound from github.com/emulsify-ds/compound. This may take a moment…',
    );
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(1));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(2, 4));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(3, 4));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(4, 4));
    expect(noteMock).toHaveBeenCalledWith(
      `  System         Compound  ·  v1.0.0
  Source         github.com/emulsify-ds/compound
  Component set  Drupal
  Scope          Essentials only
  Will install   1 component  →  components/00-base/
                 1 asset folder  →  assets/fonts/
                 1 asset file  →  styles/tokens.css
  npm packages   swiper@^11.2.0 (needed by button)
                 Package manager: npm install --ignore-scripts`,
      'Review',
    );
    expect(readFileMock).toHaveBeenCalledWith(packagePath, 'utf8');
    expect(readFileMock.mock.invocationCallOrder[0]).toBeLessThan(
      confirmMock.mock.invocationCallOrder[0],
    );
    expect(confirmMock.mock.invocationCallOrder[0]).toBeLessThan(
      installMock.mock.invocationCallOrder[0],
    );
    expect(JSON.parse(getProjectWrite(packagePath)!.contents)).toEqual({
      name: 'fixture',
      dependencies: { swiper: '^11.2.0' },
    });
    expect(installMock.mock.invocationCallOrder[0]).toBeLessThan(
      installDependenciesMock.mock.invocationCallOrder[0],
    );
    expect(installDependenciesMock).toHaveBeenCalledTimes(1);
    expect(installDependenciesMock).toHaveBeenCalledWith(projectRoot, {
      ignoreScripts: true,
    });
    expect(installDependenciesMock.mock.invocationCallOrder[0]).toBeLessThan(
      executeScriptMock.mock.invocationCallOrder[0],
    );
    expect(executeScriptMock).toHaveBeenCalledWith(systemInstallHookPath);
  });

  it('declines the final review without mutating project files', async () => {
    setStdinIsTTY(true);
    queueBuiltInWizard({ confirmed: false });

    await expect(systemInstall(undefined, {})).resolves.toBe(
      'System install cancelled. No project files were changed.',
    );

    expect(cloneIntoCacheMock).toHaveBeenCalled();
    expect(getJsonFromCachedFileMock).toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('propagates final review cancellation without installing system files or packages', async () => {
    setStdinIsTTY(true);
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    queueBuiltInWizard({ confirmed: CANCEL_SYMBOL });

    const installation = systemInstall(undefined, {});

    await expect(installation).rejects.toBeInstanceOf(PromptCancelledError);
    await expect(installation).rejects.toHaveProperty('exitCode', 130);
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(installMock).not.toHaveBeenCalled();
    expect(getProjectWrite(packagePath)).toBeUndefined();
    expect(installDependenciesMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('accepts the final guided review with --yes without prompting for confirmation', async () => {
    setStdinIsTTY(true);
    queueBuiltInWizard();

    await systemInstall(undefined, { yes: true });

    expect(confirmMock).not.toHaveBeenCalled();
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(4, 4));
    expect(noteMock).toHaveBeenCalledWith(expect.any(String), 'Review');
    expect(getProjectWrite(projectConfigPath)).toBeDefined();
    expectComponents('button');
  });

  it('walks a bring-your-own repository through all six guided steps and installs Everything', async () => {
    const repository = 'git@github.com:example/custom-system.git';
    const customSystem = {
      ...system,
      name: 'custom-system',
      repository: 'https://github.com/example/custom-system.git',
    } as EmulsifySystem;
    getJsonFromCachedFileMock.mockResolvedValueOnce(customSystem);
    setStdinIsTTY(true);
    selectMock
      .mockResolvedValueOnce(customSource)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(true);
    textMock
      .mockResolvedValueOnce(` ${repository} `)
      .mockResolvedValueOnce(' release ');
    confirmMock.mockResolvedValueOnce(true);

    await expect(systemInstall(undefined, {})).resolves.toBe(
      'Custom System installed  \u00b7  drupal component set',
    );

    expect(textMock).toHaveBeenNthCalledWith(1, {
      message: 'Repository URL or local path',
      validate: expect.any(Function),
    });
    expect(textMock).toHaveBeenNthCalledWith(2, {
      message: 'Checkout (branch, tag, or commit)',
      validate: expect.any(Function),
    });
    const repositoryValidator = textMock.mock.calls[0][0].validate;
    expect(
      repositoryValidator('https://github.com/example/custom-system.git'),
    ).toBeUndefined();
    expect(
      repositoryValidator('https://github.com/example/custom-system'),
    ).toBe(
      'The repository URL must end in .git. Received "https://github.com/example/custom-system".',
    );
    expect(repositoryValidator('https://github.com/example/...git')).toBe(
      'Invalid repository name in "https://github.com/example/...git".',
    );
    expect(repositoryValidator('file://%')).toBe(
      'Enter a Git repository with a recognizable name.',
    );
    const checkoutValidator = textMock.mock.calls[1][0].validate;
    expect(checkoutValidator(' ')).toBe('Enter a branch, tag, or commit.');
    expect(checkoutValidator('main')).toBeUndefined();
    expect(cloneIntoCacheMock).toHaveBeenCalledWith(
      'systems',
      ['custom-system'],
      { refresh: true },
    );
    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository,
      checkout: 'release',
    });
    expectComponents('button', 'card');
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(1));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(2));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(3));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(4, 6));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(5, 6));
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(6, 6));
    expect(logMock).toHaveBeenCalledWith(
      'info',
      'Loading the component system from github.com/example/custom-system. This may take a moment…',
    );
    expect(noteMock).toHaveBeenCalledWith(
      `  System         Custom System  ·  release
  Source         github.com/example/custom-system
  Component set  Drupal
  Scope          Everything
  Will install   2 components  →  components/00-base/
  npm packages   none`,
      'Review',
    );
  });

  it('rejects a repository and declared system name mismatch before review or project mutation', async () => {
    const repository = 'https://github.com/example/custom-system.git';
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      name: 'declared-system',
    });
    setStdinIsTTY(true);
    selectMock.mockResolvedValueOnce(customSource);
    textMock.mockResolvedValueOnce(repository).mockResolvedValueOnce('main');

    await expect(systemInstall(undefined, {})).rejects.toThrow(
      'The repository was cached as "custom-system", but system.emulsify.json declares the system name "declared-system". These names must match so files can be installed safely. Rename the repository or update the system name, then retry.',
    );

    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository,
      checkout: 'main',
    });
    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).not.toHaveBeenCalled();
    expect(findFileInCurrentPathMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('orders guided component sets by recommendation and defaults to the best match', async () => {
    const genericVariant = { ...variant, platform: 'none' };
    const sharedVariant = {
      ...variant,
      platform: 'drupal || wordpress',
    };
    const exactVariant = { ...variant, platform: 'drupal' };
    const incompatibleVariant = { ...variant, platform: 'wordpress' };
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [
        genericVariant,
        sharedVariant,
        exactVariant,
        incompatibleVariant,
      ],
    });
    setStdinIsTTY(true);
    selectMock
      .mockResolvedValueOnce(builtInSource)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(false);
    confirmMock.mockResolvedValueOnce(false);

    await systemInstall(undefined, {});

    expect(selectMock).toHaveBeenNthCalledWith(2, {
      message: 'Which component set?',
      options: [
        {
          value: 2,
          label: 'Drupal (drupal)',
          hint: 'Recommended · 2 components, 1 required component',
        },
        {
          value: 1,
          label: 'Drupal and WordPress (drupal || wordpress)',
          hint: '2 components, 1 required component',
        },
        {
          value: 0,
          label: 'Platform-neutral (none)',
          hint: '2 components, 1 required component',
        },
        {
          value: 3,
          label: 'WordPress (wordpress)',
          hint: '2 components, 1 required component',
        },
      ],
      initialValue: 2,
    });
    expect(installMock).not.toHaveBeenCalled();
  });

  it('does not prompt when a system name is provided', async () => {
    setStdinIsTTY(true);

    await systemInstall('compound', {});

    expect(selectMock).not.toHaveBeenCalled();
  });

  it('rejects a repository without a checkout before installing a named system', async () => {
    await expect(
      systemInstall('compound', {
        repository: 'https://github.com/example/custom-system.git',
      }),
    ).rejects.toThrow(
      'The --repository option requires --checkout when installing a custom system.',
    );

    expect(getAvailableSystemsMock).not.toHaveBeenCalled();
    expect(getRepositoryLatestTagMock).not.toHaveBeenCalled();
    expect(cloneIntoCacheMock).not.toHaveBeenCalled();
    expect(cloneSystemMock).not.toHaveBeenCalled();
  });

  it('rejects a checkout without a repository before prompting for a system', async () => {
    setStdinIsTTY(true);

    await expect(
      systemInstall(undefined, {
        checkout: 'v1.0.0',
      }),
    ).rejects.toThrow(
      'The --checkout option requires --repository when installing a custom system.',
    );

    expect(selectMock).not.toHaveBeenCalled();
    expect(getAvailableSystemsMock).not.toHaveBeenCalled();
    expect(cloneIntoCacheMock).not.toHaveBeenCalled();
  });

  it('throws a helpful error in non-interactive mode when no system is provided', async () => {
    await expect(systemInstall(undefined, {})).rejects.toThrow(
      'No component system source was provided. Pass a built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.',
    );

    expect(selectMock).not.toHaveBeenCalled();
    expect(getAvailableSystemsMock).not.toHaveBeenCalled();
    expect(cloneIntoCacheMock).not.toHaveBeenCalled();
  });

  describe('guided prompt TTY guards', () => {
    it('rejects the custom repository prompt after stdin stops being interactive', async () => {
      setStdinIsTTY(true);
      selectMock.mockImplementationOnce(async () => {
        setStdinIsTTY(false);
        return customSource;
      });

      await expect(systemInstall(undefined, {})).rejects.toThrow(
        'A custom repository is required in non-interactive mode. Pass --repository <repository>.',
      );

      expect(textMock).not.toHaveBeenCalled();
      expect(cloneIntoCacheMock).not.toHaveBeenCalled();
    });

    it('rejects the custom checkout prompt after stdin stops being interactive', async () => {
      setStdinIsTTY(true);
      selectMock.mockResolvedValueOnce(customSource);
      textMock.mockImplementationOnce(async () => {
        setStdinIsTTY(false);
        return 'https://github.com/example/custom-system.git';
      });

      await expect(systemInstall(undefined, {})).rejects.toThrow(
        'A custom checkout is required in non-interactive mode. Pass --checkout <branch, tag, or commit>.',
      );

      expect(textMock).toHaveBeenCalledTimes(1);
      expect(cloneIntoCacheMock).not.toHaveBeenCalled();
    });

    it('rejects the component-set prompt after stdin stops being interactive', async () => {
      setStdinIsTTY(true);
      selectMock.mockImplementationOnce(async () => {
        setStdinIsTTY(false);
        return builtInSource;
      });

      await expect(systemInstall(undefined, {})).rejects.toThrow(
        'A component set choice is required in non-interactive mode. Pass --variant <platform-expression>. Available component sets: Drupal (drupal).',
      );

      expect(selectMock).toHaveBeenCalledTimes(1);
      expect(cloneIntoCacheMock).toHaveBeenCalled();
      expect(installMock).not.toHaveBeenCalled();
    });

    it('rejects the install-scope prompt after stdin stops being interactive', async () => {
      setStdinIsTTY(true);
      selectMock
        .mockResolvedValueOnce(builtInSource)
        .mockImplementationOnce(async () => {
          setStdinIsTTY(false);
          return 0;
        });

      await expect(systemInstall(undefined, {})).rejects.toThrow(
        'Install scope is required in non-interactive mode. Pass --all to install every component, or provide a system name to install required components only.',
      );

      expect(selectMock).toHaveBeenCalledTimes(2);
      expect(installMock).not.toHaveBeenCalled();
    });

    it('rejects final confirmation after stdin stops being interactive', async () => {
      setStdinIsTTY(true);
      selectMock
        .mockResolvedValueOnce(builtInSource)
        .mockResolvedValueOnce(0)
        .mockImplementationOnce(async () => {
          setStdinIsTTY(false);
          return false;
        });

      await expect(systemInstall(undefined, {})).rejects.toThrow(
        'Installation confirmation is required in non-interactive mode. Pass --yes to accept the reviewed installation.',
      );

      expect(confirmMock).not.toHaveBeenCalled();
      expect(installMock).not.toHaveBeenCalled();
    });
  });

  it('fails a guided install before prompting when no component set is compatible', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [{ ...variant, platform: 'wordpress' }],
    });
    setStdinIsTTY(true);
    selectMock.mockResolvedValueOnce(builtInSource);

    await expect(systemInstall(undefined, {})).rejects.toThrow(
      'The Compound system has no component set that works with this Drupal project. Available component sets: WordPress (wordpress). Pass --variant <platform-expression> to choose one explicitly.',
    );

    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(installMock).not.toHaveBeenCalled();
  });

  it('guards the guided review when the project configuration path cannot be found', async () => {
    setStdinIsTTY(true);
    queueBuiltInWizard();
    findFileInCurrentPathMock.mockReturnValueOnce(undefined);

    await expect(systemInstall(undefined, {})).rejects.toThrow(
      'Unable to find the Emulsify project configuration for the installation.',
    );

    expect(confirmMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
  });

  it('uses explicit variant, all, and yes options to shorten a guided install to two steps', async () => {
    setStdinIsTTY(true);
    selectMock.mockResolvedValueOnce(builtInSource);

    await systemInstall(undefined, {
      variant: 'drupal',
      all: true,
      yes: true,
    });

    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).not.toHaveBeenCalled();
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(2, 2));
    expectComponents('button', 'card');
    expect(getProjectWrite(projectConfigPath)).toBeDefined();
  });

  it('throws when no variant can be determined', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: '',
      },
    });

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'This project does not declare a supported platform. Set project.platform in project.emulsify.json to none, drupal, or wordpress before installing a component system.',
    );
  });

  it('rejects when the system is not clone-able', async () => {
    cloneSystemMock.mockRejectedValueOnce(new Error('clone failed'));

    await expect(systemInstall('compound', {})).rejects.toThrow('clone failed');
  });

  it('throws when the cached system configuration is invalid', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(undefined);

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'The system you attempted to install (compound) is invalid, as it does not contain a valid configuration file.',
    );
  });

  it('preserves install validation output after shared extraction', async () => {
    const consoleErrorMock = jest
      .spyOn(console, 'error')
      .mockImplementation(jest.fn());
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      homepage: 'not-a-uri',
    });

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'The system install failed due to the validation errors reported above. Please fix the errors in the "compound" configuration and try again.',
    );

    expect(consoleErrorMock).toHaveBeenCalledWith(
      'System configuration errors:',
      expect.arrayContaining([
        expect.objectContaining({
          instancePath: '/homepage',
          keyword: 'format',
        }),
      ]),
    );

    consoleErrorMock.mockRestore();
  });

  it('reports the upgrade error before installing an incompatible system', async () => {
    const { version }: { version: string } =
      jest.requireActual('../../package.json');
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      minimumCliVersion: '999.0.0',
    });

    await expect(systemInstall('compound', {})).rejects.toMatchObject({
      name: 'CliError',
      exitCode: 1,
      message: `The "compound" system requires Emulsify CLI 999.0.0 or newer. You are running ${version}. Upgrade with: npm i -g @emulsify/cli@latest`,
    });
    expect(installMock).not.toHaveBeenCalled();
  });

  it('checks required packages before selection, npm consent, writes and hooks', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...systemWithPackages,
      requires: { '@emulsify/core': '>=5.0.0' },
    });
    readFileMock.mockResolvedValueOnce('{"version":"4.9.1"}');
    await expect(
      systemInstall('compound', { yes: true, all: true }),
    ).rejects.toMatchObject({
      name: 'CliError',
      exitCode: 1,
      message: expect.stringContaining('requires @emulsify/core >=5.0.0'),
    });
    expect(selectMock).not.toHaveBeenCalled();
    expect(confirmMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
    expect(installDependenciesMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('throws validation errors from invalid system variant platform expressions', async () => {
    const consoleErrorMock = jest
      .spyOn(console, 'error')
      .mockImplementation(jest.fn());
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [
        {
          ...variant,
          platform: 'drupal && wordpress',
        },
      ],
    });

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'The system install failed due to the validation errors reported above. Please fix the errors in the "compound" configuration and try again.',
    );

    expect(consoleErrorMock).toHaveBeenCalled();

    consoleErrorMock.mockRestore();
  });

  it('throws when the requested variant is not found', async () => {
    await expect(
      systemInstall('compound', { variant: 'none' }),
    ).rejects.toThrow(
      'The Compound system has no component set matching --variant "none". Available component sets: Drupal (drupal).',
    );
  });

  it('rejects duplicate exact component sets instead of opening an unnumbered prompt', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [variant, { ...variant }],
    });

    await expect(
      systemInstall('compound', { variant: 'drupal' }),
    ).rejects.toThrow(
      'The Compound system defines more than one component set for --variant "drupal". Ask the system maintainer to give each component set a unique platform expression.',
    );
    expect(selectMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
  });

  it('throws when the system has no variants', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: undefined,
    });

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'The Compound system has no component set that works with this Drupal project. Available component sets: none. Pass --variant <platform-expression> to choose one explicitly.',
    );
  });

  it('installs the required components and global assets on the happy path', async () => {
    await expect(systemInstall('compound', {})).resolves.toBe(
      'Compound installed  \u00b7  drupal component set',
    );

    expect(plannedConfig()).toEqual({
      system: {
        repository: 'https://github.com/emulsify-ds/compound.git',
        checkout: 'v1.0.0',
      },
      variant: {
        platform: 'drupal',
        structureImplementations: variant.structureImplementations,
      },
    });
    expectComponents('button');

    expect(executeScriptMock).toHaveBeenCalledWith(systemInstallHookPath);
  });

  it('installs optional dependencies of required components', async () => {
    const variantWithDependency = {
      ...variant,
      components: [
        {
          ...variant.components[0],
          dependency: ['card'],
        },
        variant.components[1],
      ],
    };
    const systemWithDependency = {
      ...system,
      variants: [variantWithDependency],
    };
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithDependency);

    await systemInstall('compound', {});

    expectComponents('button', 'card');
  });

  it('rejects simultaneous canonical and legacy colorway flags', async () => {
    await expect(
      systemInstall('compound', { colorways: 'none', themes: 'all' }),
    ).rejects.toThrow(
      '--colorways and its legacy alias --themes cannot be used together',
    );
    expect(installMock).not.toHaveBeenCalled();
  });

  it('offers labelled skins, colorways, and extras and reviews the actual selection', async () => {
    const designedVariant: EmulsifyVariant = {
      ...variant,
      skins: {
        default: 'classic',
        items: [
          {
            name: 'classic',
            label: 'Classic',
            description: 'Original styling',
            path: 'styles/classic',
            destinationPath: 'styles/classic',
            assets: {},
          },
          {
            name: 'air',
            label: 'Air',
            description: 'Glass styling',
            extends: 'classic',
            path: 'styles/air',
            destinationPath: 'styles/air',
            assets: {},
          },
        ],
      },
      colorways: {
        files: [
          {
            path: 'colorways/palette.json',
            destinationPath: 'colorways/palette.json',
          },
        ],
        items: [
          {
            name: 'dawn',
            label: 'Dawn',
            description: 'Light palette',
            files: [
              {
                path: 'colorways/dawn.json',
                destinationPath: 'colorways/dawn.json',
              },
            ],
          },
          {
            name: 'night',
            label: 'Night',
            description: 'Dark palette',
            files: [
              {
                path: 'colorways/night.json',
                destinationPath: 'colorways/night.json',
              },
            ],
          },
        ],
        rebuild: 'Rebuild the colorway output.',
      },
      extras: {
        groups: [{ name: 'demos', label: 'Demos', setup: 'Open the demo.' }],
        items: [
          {
            name: 'demo',
            group: 'demos',
            label: 'Demo',
            description: 'Try the example',
            dependency: ['card'],
            files: [{ path: 'optional/demo.md' }],
          },
          {
            name: 'reference',
            group: 'demos',
            label: 'Reference',
            description: 'Read the reference',
            files: [{ path: 'optional/reference.md' }],
          },
        ],
      },
    };
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [designedVariant],
    });
    setStdinIsTTY(true);
    queueBuiltInWizard();
    selectMock.mockResolvedValueOnce('air');
    jest.mocked(multiselect).mockResolvedValueOnce(['night']);
    jest.mocked(groupMultiselect).mockResolvedValueOnce(['demo', 'reference']);

    await systemInstall(undefined, {});

    expect(selectMock).toHaveBeenNthCalledWith(4, {
      message: 'Which skin?',
      options: [
        { value: 'classic', label: 'Classic', hint: 'Original styling' },
        { value: 'air', label: 'Air', hint: 'Glass styling' },
        {
          value: 'none',
          label: 'None',
          hint: 'Install the structure without a skin.',
        },
      ],
      initialValue: 'classic',
    });
    expect(multiselect).toHaveBeenCalledWith({
      message: 'Which colorways?',
      options: [
        { value: 'dawn', label: 'Dawn', hint: 'Light palette' },
        { value: 'night', label: 'Night', hint: 'Dark palette' },
      ],
      initialValues: ['dawn', 'night'],
      required: false,
    });
    expect(groupMultiselect).toHaveBeenCalledWith({
      message: 'Which extras?',
      options: {
        Demos: [
          { value: 'demo', label: 'Demo', hint: 'Try the example' },
          {
            value: 'reference',
            label: 'Reference',
            hint: 'Read the reference',
          },
        ],
      },
      initialValues: [],
      required: false,
    });
    expect(noteMock).toHaveBeenCalledWith(
      expect.stringMatching(
        /Skin +Air \(extends Classic\)[\s\S]*Colorways +Night[\s\S]*Extras +Demo, Reference[\s\S]*2 components/u,
      ),
      'Review',
    );
    expect(logMock).toHaveBeenCalledWith('info', wizardStep(7, 7));
    expect(
      logMock.mock.calls.filter(([, message]) => message === 'Open the demo.'),
    ).toHaveLength(1);
    expect(
      noteMock.mock.calls.find(([, title]) => title === 'Review')?.[0],
    ).not.toContain('optional/demo.md');
    expect(logMock).toHaveBeenCalledWith(
      'info',
      'Rebuild the colorway output.',
    );
    expect(plannedConfig().system.skin).toBe('air');
    expect(
      installMock.mock.calls[0][0].items.map(({ owner }) => owner),
    ).toEqual([
      'component:button',
      'component:card',
      'skin:classic',
      'skin:air',
      'colorway-shared',
      'colorway:night',
      'extra:demo',
      'extra:reference',
    ]);
  });

  it('uses --yes to install all components and packages without prompting', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);

    await expect(
      systemInstall(undefined, { ...explicitSystem, all: true, yes: true }),
    ).resolves.toContain('added 2 npm packages');

    expect(confirmMock).not.toHaveBeenCalled();
    expectComponents('button', 'card');
    expect(
      JSON.parse(getProjectWrite(packagePath)!.contents).dependencies,
    ).toEqual({
      'focus-trap': '~7.6.0',
      swiper: '^11.2.0',
    });
    expect(installDependenciesMock).toHaveBeenCalledTimes(1);
    expect(installDependenciesMock).toHaveBeenCalledWith(projectRoot, {
      ignoreScripts: true,
    });
  });

  it('reviews exact packages and their requesting components before confirming a direct install', async () => {
    setStdinIsTTY(true);
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    confirmMock.mockResolvedValueOnce(true);

    await expect(systemInstall(undefined, explicitSystem)).resolves.toContain(
      'added 1 npm package',
    );

    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).toHaveBeenCalledWith({
      message: 'Add these npm packages?',
      initialValue: false,
    });
    const [confirmationOrder] = confirmMock.mock.invocationCallOrder;
    const [[review]] = noteMock.mock.calls;
    expect(review).toContain('swiper@^11.2.0 (needed by button)');
    expect(review).toContain('Package manager: npm install --ignore-scripts');
    expect(noteMock.mock.invocationCallOrder[0]).toBeLessThan(
      confirmationOrder,
    );
    expect(confirmationOrder).toBeLessThan(
      installMock.mock.invocationCallOrder[0],
    );
    expect(installMock.mock.invocationCallOrder[0]).toBeLessThan(
      installDependenciesMock.mock.invocationCallOrder[0],
    );
    expect(installDependenciesMock).toHaveBeenCalledWith(projectRoot, {
      ignoreScripts: true,
    });
  });

  it.each([
    ['declines at the prompt', false],
    ['passes --skip-npm', true],
  ])(
    'continues a direct install without npm packages when the user %s',
    async (_case, skipNpm) => {
      setStdinIsTTY(!skipNpm);
      getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
      if (!skipNpm) confirmMock.mockResolvedValueOnce(false);

      await expect(
        systemInstall(undefined, { ...explicitSystem, skipNpm }),
      ).resolves.toBe('Compound installed  ·  drupal component set');

      expect(confirmMock).toHaveBeenCalledTimes(skipNpm ? 0 : 1);
      expect(getProjectWrite(projectConfigPath)).toBeDefined();
      expectComponents('button');
      expect(noteMock).toHaveBeenCalledWith(
        expect.stringMatching(/swiper@\^11\.2\.0[^\n]*skipped/u),
        'npm packages',
      );
      expect(getProjectWrite(packagePath)).toBeUndefined();
      expect(installDependenciesMock).not.toHaveBeenCalled();
      expect(executeScriptMock).toHaveBeenCalledWith(systemInstallHookPath);
    },
  );

  it('requires --yes or --skip-npm before a non-interactive direct install', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);

    await expect(
      systemInstall(undefined, explicitSystem),
    ).rejects.toMatchObject({
      name: 'CliError',
      exitCode: 1,
      message: expect.stringMatching(
        /swiper@\^11\.2\.0[\s\S]*--yes[\s\S]*--skip-npm/u,
      ),
    });

    expect(confirmMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
    expect(getProjectWrite(packagePath)).toBeUndefined();
    expect(installDependenciesMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('requires a project package.json before confirming a guided install', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    readFileMock.mockRejectedValueOnce(
      Object.assign(new Error('missing'), { code: 'ENOENT' }),
    );
    setStdinIsTTY(true);
    queueBuiltInWizard();

    await expect(systemInstall(undefined, {})).rejects.toThrow(
      `button needs npm packages (swiper@^11.2.0), but ${packagePath} does not exist`,
    );
    expect(confirmMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
    expect(getProjectWrite(packagePath)).toBeUndefined();
  });

  it('reports a missing manifest but continues system install with --skip-npm', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    readFileMock.mockRejectedValueOnce(
      Object.assign(new Error('missing'), { code: 'ENOENT' }),
    );

    await expect(systemInstall('compound', { skipNpm: true })).resolves.toBe(
      'Compound installed  ·  drupal component set',
    );
    expect(noteMock).toHaveBeenCalledWith(
      expect.stringContaining('npm install "swiper@^11.2.0"'),
      'npm packages',
    );
    expect(getProjectWrite(packagePath)).toBeUndefined();
    expect(installDependenciesMock).not.toHaveBeenCalled();
    expect(executeScriptMock).toHaveBeenCalledWith(systemInstallHookPath);
  });

  it('reports npm failure and skips the hook after adding dependencies', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    installDependenciesMock.mockRejectedValueOnce(
      new Error('  install failed  '),
    );

    await expect(systemInstall('compound', { yes: true })).rejects.toThrow(
      `npm install failed:\ninstall failed\nThe new dependencies remain in package.json.\nRun npm install --ignore-scripts in ${projectRoot}`,
    );
    expect(
      JSON.parse(getProjectWrite(packagePath)!.contents).dependencies,
    ).toEqual({ swiper: '^11.2.0' });
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('guards the reviewed manifest even when no packages need to be added', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    const source = '{"dependencies":{"swiper":"^11.2.0"}}';
    readFileMock.mockResolvedValueOnce(source);
    installMock.mockRejectedValueOnce(
      new Error('package.json changed during installation'),
    );

    await expect(systemInstall('compound', {})).rejects.toThrow(
      /package.json changed during installation/u,
    );
    expect(getProjectWrite(packagePath)).toEqual({
      path: packagePath,
      contents: source,
      expectedContents: source,
    });
    expect(installDependenciesMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('uses an explicit variant on the happy path', async () => {
    await expect(
      systemInstall('compound', { variant: 'drupal' }),
    ).resolves.toBe('Compound installed  \u00b7  drupal component set');

    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'drupal',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it('installs a wordpress system variant for a wordpress project', async () => {
    const wordpressVariant = {
      ...variant,
      platform: 'wordpress',
    };
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: 'wordpress',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [wordpressVariant],
    });

    await systemInstall('compound', {});

    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'wordpress',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it('prefers an exact wordpress variant over shared or generic variants for a wordpress project', async () => {
    const genericVariant = {
      ...variant,
      platform: 'none',
    };
    const sharedVariant = {
      ...variant,
      platform: 'drupal || wordpress',
    };
    const wordpressVariant = {
      ...variant,
      platform: 'wordpress',
    };
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: 'wordpress',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [genericVariant, sharedVariant, wordpressVariant],
    });

    await systemInstall('compound', {});

    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'wordpress',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it('installs a shared system variant for a drupal project', async () => {
    const expressionVariant = {
      ...variant,
      platform: 'drupal || wordpress',
    };
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [expressionVariant],
    });

    await expect(systemInstall('compound', {})).resolves.toBe(
      'Compound installed  \u00b7  drupal || wordpress component set',
    );

    expect(plannedConfig()).toEqual({
      system: {
        repository: 'https://github.com/emulsify-ds/compound.git',
        checkout: 'v1.0.0',
      },
      variant: {
        platform: 'drupal || wordpress',
        structureImplementations: variant.structureImplementations,
      },
    });
  });

  it('installs a shared system variant for a wordpress project', async () => {
    const expressionVariant = {
      ...variant,
      platform: 'drupal || wordpress',
    };
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: 'wordpress',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [expressionVariant],
    });

    await systemInstall('compound', {});

    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'drupal || wordpress',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it('prefers a shared expression over a generic none variant for a concrete project', async () => {
    const genericVariant = {
      ...variant,
      platform: 'none',
    };
    const expressionVariant = {
      ...variant,
      platform: 'drupal || wordpress',
    };
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [genericVariant, expressionVariant],
    });

    await systemInstall('compound', {});

    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'drupal || wordpress',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it.each(['drupal', 'wordpress'] as const)(
    'allows a %s project platform to install a generic none variant',
    async (platform) => {
      const genericVariant = {
        ...variant,
        platform: 'none',
      };
      getEmulsifyConfigMock.mockResolvedValueOnce({
        ...projectConfig,
        project: {
          ...projectConfig.project,
          platform,
        },
      });
      getJsonFromCachedFileMock.mockResolvedValueOnce({
        ...system,
        variants: [genericVariant],
      });

      await systemInstall('compound', {});

      expect(plannedConfig()).toEqual(
        expect.objectContaining({
          variant: {
            platform: 'none',
            structureImplementations: variant.structureImplementations,
          },
        }),
      );
    },
  );

  it.each(['drupal', 'wordpress'] as const)(
    'allows a none project platform to install a %s-only system variant',
    async (platform) => {
      const platformVariant = {
        ...variant,
        platform,
      };
      getEmulsifyConfigMock.mockResolvedValueOnce({
        ...projectConfig,
        project: {
          ...projectConfig.project,
          platform: 'none',
        },
      });
      getJsonFromCachedFileMock.mockResolvedValueOnce({
        ...system,
        variants: [platformVariant],
      });

      await systemInstall('compound', {});

      expect(plannedConfig()).toEqual(
        expect.objectContaining({
          variant: {
            platform,
            structureImplementations: variant.structureImplementations,
          },
        }),
      );
    },
  );

  it('throws a clear error when a none project platform matches multiple variants in a non-interactive terminal', async () => {
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: 'none',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [
        {
          ...variant,
          platform: 'drupal',
        },
        {
          ...variant,
          platform: 'wordpress',
        },
      ],
    });

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'More than one Compound component set works equally well with this Platform-neutral project: Drupal (drupal), WordPress (wordpress). Run this command in an interactive terminal, or pass --variant <platform-expression>.',
    );
  });

  it('prompts when a none project platform matches multiple variants in an interactive terminal', async () => {
    setStdinIsTTY(true);
    selectMock.mockResolvedValueOnce(1);
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: 'none',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [
        {
          ...variant,
          platform: 'drupal',
        },
        {
          ...variant,
          platform: 'wordpress',
        },
      ],
    });

    await systemInstall('compound', {});

    expect(selectMock).toHaveBeenCalledWith({
      message: 'Which Compound component set should be used?',
      options: [
        {
          value: 0,
          label: 'Drupal (drupal)',
          hint: 'Recommended · 2 components, 1 required component',
        },
        {
          value: 1,
          label: 'WordPress (wordpress)',
          hint: 'Recommended · 2 components, 1 required component',
        },
      ],
      initialValue: 0,
    });
    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'wordpress',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it('allows a none project platform to prefer an exact none variant', async () => {
    const wordpressVariant = {
      ...variant,
      platform: 'wordpress',
    };
    const genericVariant = {
      ...variant,
      platform: 'none',
    };
    getEmulsifyConfigMock.mockResolvedValueOnce({
      ...projectConfig,
      project: {
        ...projectConfig.project,
        platform: 'none',
      },
    });
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [wordpressVariant, genericVariant],
    });

    await systemInstall('compound', {});

    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        variant: {
          platform: 'none',
          structureImplementations: variant.structureImplementations,
        },
      }),
    );
  });

  it('installs no required components when none are marked required', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      variants: [
        {
          ...variant,
          components: [
            {
              name: 'card',
              structure: 'base',
            },
          ],
        },
      ],
    });

    await systemInstall('compound', {});

    expectComponents();
    expect(installMock).toHaveBeenCalledTimes(1);
  });

  it('fetches the latest tag when a named system has no checkout', async () => {
    await systemInstall('compound', {});

    expect(getRepositoryLatestTagMock).toHaveBeenCalledWith(
      'https://github.com/emulsify-ds/compound.git',
    );
    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: 'v1.0.0',
    });
  });

  it('uses a configured system checkout without fetching the latest tag', async () => {
    getAvailableSystemsMock.mockResolvedValueOnce([
      {
        name: 'compound',
        repository: 'https://github.com/emulsify-ds/compound.git',
        checkout: 'main',
      },
    ]);

    await systemInstall('compound', {});

    expect(getRepositoryLatestTagMock).not.toHaveBeenCalled();
    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: 'main',
    });
  });

  it('throws when no matching system repository is found', async () => {
    await expect(systemInstall('missing', {})).rejects.toThrow(
      'Unable to resolve the requested component system source. Pass a valid built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.',
    );
  });

  it('throws when an explicit repository has no parseable system name', async () => {
    await expect(
      systemInstall(undefined, {
        repository: 'file://%',
        checkout: 'main',
      }),
    ).rejects.toThrow(
      'Unable to resolve the requested component system source. Pass a valid built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.',
    );
  });

  it('skips npm and the hook when any part of the project transaction fails', async () => {
    getJsonFromCachedFileMock.mockResolvedValueOnce(systemWithPackages);
    installMock.mockRejectedValueOnce(new Error('asset failed'));

    await expect(systemInstall('compound', { yes: true })).rejects.toThrow(
      'Unable to install system assets and/or required components: Error: asset failed',
    );
    expect(
      installMock.mock.calls[0][0].projectWrites?.map(({ path }) => path),
    ).toEqual([projectConfigPath, packagePath]);
    expect(installDependenciesMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('uses explicit repository options when provided', async () => {
    setStdinIsTTY(true);
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      name: 'custom-system',
    });

    await systemInstall(undefined, {
      repository: 'https://github.com/example/custom-system.git',
      checkout: 'release',
    });

    expect(selectMock).not.toHaveBeenCalled();
    expect(cloneIntoCacheMock).toHaveBeenCalledWith(
      'systems',
      ['custom-system'],
      { refresh: true },
    );
    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository: 'https://github.com/example/custom-system.git',
      checkout: 'release',
    });
  });

  it('clones an explicit local repository path without a .git suffix', async () => {
    const repository = resolve('/fixtures/custom-system');
    getJsonFromCachedFileMock.mockResolvedValueOnce({
      ...system,
      name: 'custom-system',
    });

    await systemInstall(undefined, {
      repository,
      checkout: 'main',
    });

    expect(cloneIntoCacheMock).toHaveBeenCalledWith(
      'systems',
      ['custom-system'],
      { refresh: true },
    );
    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository,
      checkout: 'main',
    });
  });

  it('uses a cached checkout when no checkout is available after installation', async () => {
    getRepositoryLatestTagMock.mockResolvedValueOnce(undefined);

    await systemInstall('compound', {});

    expect(getCachedItemCheckoutMock).toHaveBeenCalledWith({
      bucket: 'systems',
      itemPath: ['compound'],
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: undefined,
    });
    expect(plannedConfig()).toEqual(
      expect.objectContaining({
        system: {
          repository: 'https://github.com/emulsify-ds/compound.git',
          checkout: 'main',
        },
      }),
    );
  });

  it('throws when neither the latest tag nor cache identifies the loaded checkout', async () => {
    getRepositoryLatestTagMock.mockResolvedValueOnce(undefined);
    getCachedItemCheckoutMock.mockResolvedValueOnce(undefined);

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'Unable to determine which system checkout was loaded. Retry with --checkout <branch, tag, or commit>.',
    );

    expect(cloneSystemMock).toHaveBeenCalledWith({
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: undefined,
    });
    expect(installMock).not.toHaveBeenCalled();
  });

  it('fails before staging when the project config file disappeared', async () => {
    findFileInCurrentPathMock.mockReturnValueOnce(undefined);

    await expect(systemInstall('compound', {})).rejects.toThrow(
      'Unable to find the Emulsify project configuration for the installation.',
    );

    expect(executeScriptMock).not.toHaveBeenCalled();
    expect(installMock).not.toHaveBeenCalled();
  });

  it('skips the install hook when the hook file does not exist', async () => {
    existsSyncMock.mockReturnValueOnce(false);

    await systemInstall('compound', {});

    expect(executeScriptMock).not.toHaveBeenCalled();
  });
});
