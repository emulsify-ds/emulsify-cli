/**
 * @file End-to-end tests for the real, built Emulsify CLI.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { hasPty, runPtyPrompt } from './pty-prompt.mjs';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));
const cliPath = join(repositoryRoot, 'dist', 'index.js');
const unsupportedHardLinksHookPath = join(
  repositoryRoot,
  'test',
  'e2e',
  'unsupported-hard-links.cjs',
);
const packageInfo = JSON.parse(
  readFileSync(join(repositoryRoot, 'package.json'), 'utf8'),
);
const expectedRootHelp = readFileSync(
  new URL('./root-help.txt', import.meta.url),
  'utf8',
)
  .replaceAll('\r\n', '\n')
  .replace('{{version}}', packageInfo.version);

let tempRoot;
let isolatedHome;
let projectsRoot;
let projectRoot;
let nonInteractiveInstallProjectRoot;
let starterRepository;
let systemRepository;
let systemHookSentinel;

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function isolatedEnvironment() {
  const env = {
    ...process.env,
    HOME: isolatedHome,
    USERPROFILE: isolatedHome,
    GIT_CONFIG_GLOBAL: join(isolatedHome, '.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    NODE_NO_WARNINGS: '1',
    NO_COLOR: '1',
    npm_config_audit: 'false',
    npm_config_cache: join(tempRoot, 'npm-cache'),
    npm_config_fund: 'false',
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false',
  };

  delete env.CLICOLOR_FORCE;
  delete env.FORCE_COLOR;
  return env;
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: isolatedEnvironment(),
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function createGitRepository(directory, files) {
  mkdirSync(directory, { recursive: true });
  git(directory, ['init', '--initial-branch=main']);

  for (const [relativePath, contents] of Object.entries(files)) {
    const destination = join(directory, relativePath);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, contents);
  }

  writeFileSync(join(directory, '.gitattributes'), '* text eol=lf\n');
  git(directory, ['add', '.']);
  git(directory, [
    '-c',
    'user.email=e2e@example.test',
    '-c',
    'user.name=Emulsify E2E',
    'commit',
    '-m',
    'test: create e2e fixture',
  ]);
}

function snapshotFiles(directory, excludedRelativePaths = new Set()) {
  const files = {};

  function visit(currentDirectory, relativeDirectory = '') {
    const entries = readdirSync(currentDirectory, {
      withFileTypes: true,
    }).sort((first, second) => first.name.localeCompare(second.name));

    for (const entry of entries) {
      const relativePath = relativeDirectory
        ? join(relativeDirectory, entry.name)
        : entry.name;
      if (excludedRelativePaths.has(relativePath)) {
        continue;
      }

      const absolutePath = join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        visit(absolutePath, relativePath);
      } else {
        files[relativePath] = readFileSync(absolutePath).toString('base64');
      }
    }
  }

  if (existsSync(directory)) {
    visit(directory);
  }

  return files;
}

function runCli(cwd, args, environment = isolatedEnvironment(), execArgv = []) {
  const result = spawnSync(process.execPath, [...execArgv, cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: environment,
    shell: false,
    timeout: 15_000,
    windowsHide: true,
  });

  if (result.error) {
    throw result.error;
  }
  assert.equal(result.signal, null, `CLI terminated with ${result.signal}`);

  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
  };
}

function commandFailure(label, result) {
  return [
    `${label} failed with status ${result.status}.`,
    `stdout:\n${result.stdout}`,
    `stderr:\n${result.stderr}`,
  ].join('\n');
}

function createComponentPackageProject(name, packageContents) {
  const root = join(projectsRoot, name);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, 'project.emulsify.json'),
    json({
      project: { platform: 'none', name, machineName: name },
      starter: { repository: starterRepository },
      system: { repository: systemRepository, checkout: 'main' },
      variant: {
        platform: 'none',
        structureImplementations: [
          { name: 'components', directory: 'components' },
        ],
      },
    }),
  );
  writeFileSync(join(root, 'package.json'), packageContents);
  return root;
}

function createTwigStory(root, name, type) {
  const result = runCli(root, [
    'component',
    'create',
    name,
    '--type',
    type,
    '--directory',
    'components',
  ]);
  assert.equal(result.status, 0, commandFailure(`create ${type}`, result));
  return readFileSync(
    join(root, 'components', name, `${name}.stories.js`),
    'utf8',
  );
}

function recordNpmInvocations(exitCode = 0) {
  const bin = mkdtempSync(join(tempRoot, 'fake-npm-'));
  const recorder = join(bin, 'record-npm.cjs');
  const log = join(bin, 'invocations.jsonl');
  writeFileSync(
    recorder,
    [
      "const { appendFileSync } = require('node:fs');",
      'const invocation = { cwd: process.cwd(), args: process.argv.slice(2) };',
      'appendFileSync(process.env.EMULSIFY_E2E_NPM_LOG, JSON.stringify(invocation) + "\\n");',
      `process.exitCode = ${exitCode};`,
    ].join('\n'),
  );
  writeFileSync(
    join(bin, 'npm'),
    '#!/bin/sh\nexec "$EMULSIFY_E2E_NODE" "$EMULSIFY_E2E_NPM_RECORDER" "$@"\n',
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'npm.cmd'),
    '@echo off\r\n"%EMULSIFY_E2E_NODE%" "%EMULSIFY_E2E_NPM_RECORDER%" %*\r\nexit /b %errorlevel%\r\n',
  );

  const env = isolatedEnvironment();
  const pathKey =
    Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = [bin, env[pathKey]].filter(Boolean).join(delimiter);
  env.EMULSIFY_E2E_NPM_LOG = log;
  env.EMULSIFY_E2E_NODE = process.execPath;
  env.EMULSIFY_E2E_NPM_RECORDER = recorder;
  delete env.NO_COLOR;
  return { env, log };
}

describe('built Emulsify CLI', { concurrency: false }, () => {
  before(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'emulsify-cli-e2e-'));
    isolatedHome = join(tempRoot, 'home');
    projectsRoot = join(tempRoot, 'projects');
    projectRoot = join(projectsRoot, 'fixture-project');
    systemHookSentinel = join(projectRoot, 'system-install-hook-ran.txt');
    mkdirSync(isolatedHome, { recursive: true });
    mkdirSync(projectsRoot, { recursive: true });

    const starterPath = join(tempRoot, 'starter.git');
    createGitRepository(starterPath, {
      'package.json': json({
        name: 'emulsify-e2e-starter',
        version: '1.0.0',
        private: true,
        type: 'module',
      }),
      'package-lock.json': json({
        name: 'emulsify-e2e-starter',
        version: '1.0.0',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': {
            name: 'emulsify-e2e-starter',
            version: '1.0.0',
          },
        },
      }),
      '.cli/init.js': [
        "import { readFileSync, writeFileSync } from 'node:fs';",
        "const configUrl = new URL('../project.emulsify.json', import.meta.url);",
        "const config = JSON.parse(readFileSync(configUrl, 'utf8'));",
        "config.project.generatedFrom = 'emulsify-wordpress';",
        "config.project.generatedFromVersion = '2.0.0';",
        "config.project.description = 'A generated WordPress child theme.';",
        'writeFileSync(configUrl, `${JSON.stringify(config, null, 2)}\\n`);',
        '',
      ].join('\n'),
      '.cli/systemInstall.js': [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync(new URL('../system-install-hook-ran.txt', import.meta.url), 'ran\\n');",
        '',
      ].join('\n'),
    });
    starterRepository = pathToFileURL(starterPath).href;

    nonInteractiveInstallProjectRoot = join(
      projectsRoot,
      'non-interactive-install-project',
    );
    mkdirSync(nonInteractiveInstallProjectRoot, { recursive: true });
    writeFileSync(
      join(nonInteractiveInstallProjectRoot, 'project.emulsify.json'),
      json({
        project: {
          platform: 'none',
          name: 'Non-interactive Install Project',
          machineName: 'non-interactive-install-project',
        },
        starter: {
          repository: starterRepository,
        },
      }),
    );

    const structureImplementations = [
      {
        name: 'components',
        directory: 'components',
      },
    ];
    const systemPath = join(tempRoot, 'fixture-system.git');
    createGitRepository(systemPath, {
      'system.emulsify.json': json({
        name: 'fixture-system',
        homepage: 'https://example.test/fixture-system',
        repository: 'https://example.test/fixture-system.git',
        structure: [
          {
            name: 'components',
            description: 'Fixture components',
          },
        ],
        variants: [
          {
            platform: 'none',
            structureImplementations,
            components: [
              {
                name: 'button',
                structure: 'components',
                required: true,
              },
              {
                name: 'slider',
                structure: 'components',
                npmDependencies: { swiper: '^11.2.0' },
              },
              {
                name: 'slider-story',
                structure: 'components',
                dependency: ['slider'],
              },
            ],
          },
          {
            platform: 'wordpress',
            structureImplementations,
            components: [
              {
                name: 'card',
                structure: 'components',
                required: true,
              },
              {
                name: 'missing',
                structure: 'components',
              },
            ],
          },
        ],
      }),
      'components/button/fixture.txt': 'button fixture\n',
      'components/card/fixture.txt': 'card fixture\n',
      'components/slider/fixture.txt': 'slider fixture\n',
      'components/slider-story/fixture.txt': 'slider story fixture\n',
    });
    systemRepository = pathToFileURL(systemPath).href;
  });

  after(() => {
    if (tempRoot) {
      rmSync(tempRoot, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100,
      });
    }
  });

  test('explains the minimum Node version before loading a command', () => {
    const preload = `Object.defineProperty(process.versions, 'node', { value: '22.0.0' });`;
    const result = runCli(
      tempRoot,
      ['system', 'install'],
      isolatedEnvironment(),
      ['--import', `data:text/javascript,${encodeURIComponent(preload)}`],
    );

    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(
      result.stderr,
      "Emulsify CLI needs Node.js 24 or later. You're running 22.0.0.\n",
    );
  });

  test('prints the complete root help for every root help spelling', () => {
    for (const args of [[], ['--help'], ['-h'], ['help']]) {
      const result = runCli(tempRoot, args);
      assert.equal(result.status, 0, commandFailure(args.join(' '), result));
      assert.equal(result.stderr, '');
      assert.equal(result.stdout, expectedRootHelp);
    }
  });

  test('does not emit ANSI escapes when root help is piped', () => {
    const environment = isolatedEnvironment();
    delete environment.NO_COLOR;
    const result = runCli(tempRoot, [], environment);

    assert.equal(result.status, 0, commandFailure('piped root help', result));
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /\u001b\[/u);
  });

  for (const [command, prompt] of [
    ['init', 'Project name'],
    ['system create', 'Platform targets'],
    ['system install', 'Add these npm packages?'],
    ['system detach', 'Detach the'],
    ['component create', 'Component name'],
    [
      'component eject-templates',
      'Which component template types should be ejected?',
    ],
  ]) {
    test(
      `returns exit 130 without project changes when ${command} is cancelled`,
      { skip: hasPty ? false : 'Requires python3 and a POSIX PTY' },
      () => {
        const name = `cancel-${command.replaceAll(' ', '-')}`;
        const root = join(projectsRoot, name);
        const args = command.split(' ');
        if (command === 'init' || command === 'system create') {
          mkdirSync(root);
        } else {
          createComponentPackageProject(name, json({ name }));
        }
        if (command === 'init') {
          args.push('--starter', starterRepository);
        } else if (command === 'system create') {
          args.push('Example', '--directory', '.');
        } else if (command === 'system install') {
          const configPath = join(root, 'project.emulsify.json');
          const config = JSON.parse(readFileSync(configPath, 'utf8'));
          delete config.system;
          delete config.variant;
          writeFileSync(configPath, json(config));
          args.push(
            '--repository',
            systemRepository,
            '--checkout',
            'main',
            '--all',
          );
        }

        const before = snapshotFiles(root);
        const entries = readdirSync(root, { recursive: true }).sort();
        const { env, log } = recordNpmInvocations();
        const result = runPtyPrompt(
          [process.execPath, cliPath, ...args],
          [[prompt, '\u0003']],
          { cwd: root, env },
        );

        assert.equal(result.status, 130, commandFailure(command, result));
        assert.match(result.stdout, /Cancelled\. Nothing was changed\./u);
        assert.deepEqual(snapshotFiles(root), before);
        assert.deepEqual(
          readdirSync(root, { recursive: true }).sort(),
          entries,
        );
        assert.equal(existsSync(log), false);
      },
    );
  }

  test('uses canonical type values and marks format as deprecated in detailed component create help', () => {
    const result = runCli(tempRoot, ['component', 'create', '--help']);

    assert.equal(
      result.status,
      0,
      commandFailure('component create --help', result),
    );
    assert.equal(result.stderr, '');
    assert.match(
      result.stdout,
      /--type <twig\|twig-sdc\|react\|web-component>/u,
    );
    assert.match(result.stdout, /^ +--format <default\|sdc>/mu);
    assert.match(result.stdout, /Deprecated alias/u);
    assert.match(result.stdout, /^ +-f, --force\b/mu);
    assert.match(result.stdout, /-y, --yes/u);
    assert.match(result.stdout, /Compatibility alias for --force/u);
    assert.match(result.stdout, /--tag-name <tag-name>/u);
  });

  test('advertises all-types template ejection in detailed help', () => {
    const result = runCli(tempRoot, ['component', 'eject-templates', '--help']);

    assert.equal(
      result.status,
      0,
      commandFailure('component eject-templates --help', result),
    );
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /-a, --all/u);
  });

  test('advertises system scaffold dry runs in detailed help', () => {
    const result = runCli(tempRoot, ['system', 'create', '--help']);

    assert.equal(
      result.status,
      0,
      commandFailure('system create --help', result),
    );
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /--dry-run/u);
    assert.match(
      result.stdout,
      /Preview the system scaffold without\s+creating files or initializing Git/u,
    );
  });

  test('prints the package version as one plain line', () => {
    for (const flag of ['--version', '-V']) {
      const result = runCli(tempRoot, [flag]);
      assert.equal(result.status, 0, commandFailure(flag, result));
      assert.equal(result.stderr, '');
      assert.equal(result.stdout, `${packageInfo.version}\n`);
    }
  });

  test('fails fast when component create has no name outside a TTY', () => {
    const result = runCli(tempRoot, ['component', 'create']);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /Please specify a name for the new component\./,
    );
  });

  test('fails fast when component create has no type outside a TTY', () => {
    const result = runCli(tempRoot, [
      'component',
      'create',
      'card',
      '--directory',
      'components',
    ]);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /Pass --type <twig\|twig-sdc\|react\|web-component>/u,
    );
  });

  test('fails fast when component create has no directory outside a TTY', () => {
    const result = runCli(tempRoot, [
      'component',
      'create',
      'card',
      '--type',
      'twig',
    ]);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Pass --directory <directory>/u);
  });

  test('requires an explicit overwrite flag to replace an existing component outside a TTY', () => {
    const name = 'component-overwrite-project';
    const root = createComponentPackageProject(name, json({ name }));
    const destination = join(root, 'components', 'card');
    const template = join(destination, 'card.twig');
    const notes = join(destination, 'notes.md');
    const originalTemplate = '{# Hand-edited template #}\n';
    mkdirSync(destination, { recursive: true });
    writeFileSync(template, originalTemplate);
    writeFileSync(notes, 'Project-specific notes\n');
    const before = snapshotFiles(destination);
    const command = ['component', 'create', 'card'];
    const options = ['--directory', 'components', '--type', 'twig'];

    const declined = runCli(root, [...command, ...options]);
    assert.equal(
      declined.status,
      1,
      commandFailure('component create', declined),
    );
    assert.match(
      declined.stderr,
      /The component "Card" already exists in components\. Pass --force to replace it in non-interactive mode\./u,
    );
    assert.deepEqual(snapshotFiles(destination), before);

    for (const flag of ['-f', '--force', '-y']) {
      writeFileSync(template, originalTemplate);
      writeFileSync(notes, 'Project-specific notes\n');
      const forced = runCli(root, [...command, flag, ...options]);
      assert.equal(
        forced.status,
        0,
        commandFailure(`component create ${flag}`, forced),
      );
      assert.notEqual(readFileSync(template, 'utf8'), originalTemplate);
      assert.equal(existsSync(notes), false);
    }
  });

  test('accepts --format default as Twig and prints a deprecation warning', () => {
    const name = 'component-format-project';
    const root = createComponentPackageProject(name, json({ name }));
    const result = runCli(root, [
      'component',
      'create',
      'card',
      '--directory',
      'components',
      '--format',
      'default',
    ]);

    assert.equal(
      result.status,
      0,
      commandFailure('component create --format default', result),
    );
    assert.match(
      result.stderr,
      /The --format option is deprecated; use --type twig instead\./u,
    );
    assert.deepEqual(readdirSync(join(root, 'components', 'card')).sort(), [
      'card.scss',
      'card.stories.js',
      'card.twig',
      'card.yml',
    ]);
  });

  test('fails fast when component install has no target outside a TTY', () => {
    const result = runCli(tempRoot, ['component', 'install']);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /Please specify a component to install, or pass --all to install all available components\./,
    );
    assert.match(result.stderr, /^No changes were made\.$/mu);
  });

  test('fails fast when system create has no values outside a TTY', () => {
    const result = runCli(tempRoot, ['system', 'create']);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /Pass the \[name\] positional argument or use --yes/,
    );
    assert.equal(existsSync(join(tempRoot, 'custom-system')), false);
  });

  test('previews a complete system scaffold without writing files or Git metadata', () => {
    const systemName = 'dry-run-system';
    const target = join(tempRoot, systemName);
    const result = runCli(tempRoot, [
      'system',
      'create',
      systemName,
      '--directory',
      tempRoot,
      '--platform',
      'none',
      '--git',
      '--dry-run',
    ]);

    assert.equal(
      result.status,
      0,
      commandFailure('system create --dry-run', result),
    );
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /Dry run: system create/u);
    assert.match(result.stdout, /dry-run-system \(would be created\)/u);
    assert.match(
      result.stdout,
      /Git: would initialize a repository on branch main/u,
    );
    assert.match(result.stdout, /system\.emulsify\.json/u);
    assert.match(
      result.stdout,
      /components[/\\]example-card[/\\]example-card\.twig/u,
    );
    assert.match(
      result.stdout,
      /No directories or files were written, and Git was not initialized\./u,
    );
    assert.equal(existsSync(target), false);
  });

  test('fails fast without changing the project when system install has no source outside a TTY', () => {
    const projectConfigPath = join(
      nonInteractiveInstallProjectRoot,
      'project.emulsify.json',
    );
    const configBefore = readFileSync(projectConfigPath, 'utf8');
    const result = runCli(nonInteractiveInstallProjectRoot, [
      'system',
      'install',
    ]);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /positional argument/);
    assert.match(result.stderr, /--repository/);
    assert.match(result.stderr, /--checkout/);
    assert.equal(readFileSync(projectConfigPath, 'utf8'), configBefore);
  });

  test('requires npm consent for an explicit system install outside a TTY', () => {
    const root = nonInteractiveInstallProjectRoot;
    const packagePath = join(root, 'package.json');
    writeFileSync(
      packagePath,
      json({ name: 'non-interactive-install-project' }),
    );
    const before = snapshotFiles(root);
    const { env, log } = recordNpmInvocations();
    const args = [
      'system',
      'install',
      '--repository',
      systemRepository,
      '--checkout',
      'main',
      '--variant',
      'none',
      '--all',
    ];
    const withoutConsent = runCli(root, args, env);

    assert.notEqual(withoutConsent.status, 0);
    assert.match(withoutConsent.stderr, /swiper@\^11\.2\.0/u);
    assert.match(withoutConsent.stderr, /--yes/u);
    assert.match(withoutConsent.stderr, /--skip-npm/u);
    assert.deepEqual(snapshotFiles(root), before);
    assert.equal(existsSync(log), false);

    const accepted = runCli(root, [...args, '-y'], env);
    assert.equal(
      accepted.status,
      0,
      commandFailure('system install -y', accepted),
    );
    assert.deepEqual(
      JSON.parse(readFileSync(packagePath, 'utf8')).dependencies,
      {
        swiper: '^11.2.0',
      },
    );
    assert.deepEqual(JSON.parse(readFileSync(log, 'utf8')).args, [
      'install',
      '--ignore-scripts',
    ]);
  });

  test('creates a standalone system and installs it from a local path', () => {
    const systemName = 'round-trip-system';
    const generatedSystemRoot = join(tempRoot, systemName);
    const generatedProjectRoot = join(projectsRoot, 'round-trip-project');
    const createResult = runCli(tempRoot, [
      'system',
      'create',
      'Round Trip System',
      '--directory',
      tempRoot,
      '--platform',
      'drupal || wordpress',
      '--git',
    ]);

    assert.equal(
      createResult.status,
      0,
      commandFailure('system create', createResult),
    );
    assert.equal(createResult.stderr, '');
    assert.match(createResult.stdout, /Created the round-trip-system system/);
    assert.equal(existsSync(join(generatedSystemRoot, '.git')), true);
    assert.equal(existsSync(join(generatedSystemRoot, 'README.md')), true);
    assert.equal(existsSync(join(generatedSystemRoot, '.gitignore')), true);
    assert.equal(existsSync(join(generatedSystemRoot, 'LICENSE')), true);

    const systemConfig = JSON.parse(
      readFileSync(join(generatedSystemRoot, 'system.emulsify.json'), 'utf8'),
    );
    assert.equal(systemConfig.name, systemName);
    assert.equal(
      systemConfig.homepage,
      'https://TODO.invalid/round-trip-system',
    );
    assert.equal(
      systemConfig.repository,
      'https://TODO.invalid/round-trip-system.git',
    );
    assert.equal(systemConfig.variants[0].platform, 'drupal || wordpress');
    assert.deepEqual(systemConfig.variants[0].components, [
      {
        name: 'example-card',
        structure: 'components',
        description: 'Example card included with the generated system',
        required: true,
      },
    ]);

    git(generatedSystemRoot, ['add', '.']);
    git(generatedSystemRoot, [
      '-c',
      'user.email=e2e@example.test',
      '-c',
      'user.name=Emulsify E2E',
      'commit',
      '-m',
      'test: commit generated system',
    ]);

    const initResult = runCli(tempRoot, [
      'init',
      'Round Trip Project',
      projectsRoot,
      '--machineName',
      'round-trip-project',
      '--starter',
      starterRepository,
      '--checkout',
      'main',
      '--platform',
      'wordpress',
      '--yes',
    ]);
    assert.equal(
      initResult.status,
      0,
      commandFailure('round-trip init', initResult),
    );

    const installResult = runCli(generatedProjectRoot, [
      'system',
      'install',
      '--repository',
      generatedSystemRoot,
      '--checkout',
      'main',
    ]);
    assert.equal(
      installResult.status,
      0,
      commandFailure('round-trip system install', installResult),
    );
    assert.match(
      installResult.stdout,
      /Round Trip System installed\s+·\s+drupal \|\| wordpress component set/,
    );

    const installedComponentRoot = join(
      generatedProjectRoot,
      'components',
      'example-card',
    );
    for (const extension of ['twig', 'scss', 'yml', 'stories.js']) {
      assert.equal(
        existsSync(join(installedComponentRoot, `example-card.${extension}`)),
        true,
        `generated example-card.${extension} should install`,
      );
    }
  });

  test('detaches a system without changing component files and permits the next system workflow', () => {
    const detachProjectRoot = join(projectsRoot, 'detach-project');
    const projectConfigPath = join(detachProjectRoot, 'project.emulsify.json');
    const refinedComponentPath = join(
      detachProjectRoot,
      'components',
      'card',
      'fixture.txt',
    );
    const cacheRoot = join(isolatedHome, '.emulsify', 'cache');
    const generatedSystemName = 'detached-project-system';
    const generatedSystemRoot = join(tempRoot, generatedSystemName);

    mkdirSync(detachProjectRoot, { recursive: true });
    writeFileSync(
      projectConfigPath,
      json({
        project: {
          platform: 'wordpress',
          name: 'Detach Project',
          machineName: 'detach-project',
        },
        starter: {
          repository: starterRepository,
        },
      }),
    );

    const installResult = runCli(detachProjectRoot, [
      'system',
      'install',
      '--repository',
      systemRepository,
      '--checkout',
      'main',
      '--variant',
      'wordpress',
    ]);
    assert.equal(
      installResult.status,
      0,
      commandFailure('detach fixture system install', installResult),
    );
    assert.equal(readFileSync(refinedComponentPath, 'utf8'), 'card fixture\n');

    const refinedComponent = Buffer.from(
      'locally refined card\nwith project-specific changes\n',
      'utf8',
    );
    writeFileSync(refinedComponentPath, refinedComponent);
    mkdirSync(join(detachProjectRoot, 'notes'), { recursive: true });
    writeFileSync(
      join(detachProjectRoot, 'notes', 'unrelated.bin'),
      Buffer.from([0, 1, 2, 127, 128, 254, 255]),
    );

    const installedConfigContents = readFileSync(projectConfigPath, 'utf8');
    const installedConfig = JSON.parse(installedConfigContents);
    const projectFilesBefore = snapshotFiles(
      detachProjectRoot,
      new Set(['project.emulsify.json']),
    );
    const cacheFilesBefore = snapshotFiles(cacheRoot);
    assert.ok(
      Object.keys(cacheFilesBefore).length > 0,
      'system install should populate the isolated cache',
    );

    const rejectedResult = runCli(detachProjectRoot, ['system', 'detach']);
    assert.notEqual(rejectedResult.status, 0);
    assert.equal(rejectedResult.stdout, '');
    assert.match(rejectedResult.stderr, /--yes/u);
    assert.equal(
      readFileSync(projectConfigPath, 'utf8'),
      installedConfigContents,
    );
    assert.deepEqual(
      snapshotFiles(detachProjectRoot, new Set(['project.emulsify.json'])),
      projectFilesBefore,
    );
    assert.deepEqual(snapshotFiles(cacheRoot), cacheFilesBefore);

    const detachResult = runCli(detachProjectRoot, [
      'system',
      'detach',
      '--yes',
    ]);
    assert.equal(
      detachResult.status,
      0,
      commandFailure('system detach', detachResult),
    );
    assert.equal(detachResult.stderr, '');
    assert.match(detachResult.stdout, /Detached the fixture-system system/u);
    assert.match(
      detachResult.stdout,
      /All component files were left in place/u,
    );

    const detachedConfig = JSON.parse(readFileSync(projectConfigPath, 'utf8'));
    const {
      system: _installedSystem,
      variant: _installedVariant,
      ...expectedDetachedConfig
    } = installedConfig;
    assert.deepEqual(detachedConfig, expectedDetachedConfig);
    assert.equal(Object.hasOwn(detachedConfig, 'system'), false);
    assert.equal(Object.hasOwn(detachedConfig, 'variant'), false);
    assert.deepEqual(
      snapshotFiles(detachProjectRoot, new Set(['project.emulsify.json'])),
      projectFilesBefore,
      'detach must not write or remove any project file except project.emulsify.json',
    );
    assert.deepEqual(
      snapshotFiles(cacheRoot),
      cacheFilesBefore,
      'detach must leave the cached clone intact',
    );
    assert.deepEqual(readFileSync(refinedComponentPath), refinedComponent);

    const createResult = runCli(detachProjectRoot, [
      'system',
      'create',
      generatedSystemName,
      '--directory',
      tempRoot,
      '--platform',
      'wordpress',
      '--no-git',
    ]);
    assert.equal(
      createResult.status,
      0,
      commandFailure('system create from detached project', createResult),
    );
    const generatedSystemConfig = JSON.parse(
      readFileSync(join(generatedSystemRoot, 'system.emulsify.json'), 'utf8'),
    );
    assert.deepEqual(
      generatedSystemConfig.variants[0].components.map(({ name }) => name),
      ['example-card'],
      'system create should make a fresh scaffold rather than importing project components',
    );
    assert.equal(
      existsSync(join(generatedSystemRoot, 'components', 'card')),
      false,
    );
    assert.deepEqual(
      snapshotFiles(detachProjectRoot, new Set(['project.emulsify.json'])),
      projectFilesBefore,
    );

    const reinstallResult = runCli(detachProjectRoot, [
      'system',
      'install',
      '--repository',
      systemRepository,
      '--checkout',
      'main',
      '--variant',
      'none',
    ]);
    assert.equal(
      reinstallResult.status,
      0,
      commandFailure('system reinstall after detach', reinstallResult),
    );
    const reinstalledConfig = JSON.parse(
      readFileSync(projectConfigPath, 'utf8'),
    );
    assert.deepEqual(reinstalledConfig.system, {
      repository: systemRepository,
      checkout: 'main',
    });
    assert.equal(reinstalledConfig.variant.platform, 'none');
    assert.deepEqual(readFileSync(refinedComponentPath), refinedComponent);
    assert.equal(
      readFileSync(
        join(detachProjectRoot, 'components', 'button', 'fixture.txt'),
        'utf8',
      ),
      'button fixture\n',
    );
  });

  test('system install replaces untouched starter files after init and keeps project edits', () => {
    const source = join(tempRoot, 'component-starter.git');
    const repository = pathToFileURL(source).href;
    const untouched = 'components/button/fixture.txt';
    const edited = 'components/slider/fixture.txt';
    createGitRepository(source, {
      'package.json': json({ name: 'component-starter', private: true }),
      'components/button/original.txt': 'starter button\n',
      [edited]: 'starter slider\n',
      '.cli/init.js': [
        "const { renameSync } = require('node:fs');",
        "renameSync('../components/button/original.txt', '../components/button/fixture.txt');",
      ].join('\n'),
    });

    const init = runCli(projectsRoot, [
      'init',
      'Starter Files',
      '--starter',
      repository,
      '--platform',
      'none',
      '--yes',
    ]);
    assert.equal(init.status, 0, commandFailure('init', init));
    const root = join(projectsRoot, 'starter-files');
    const read = (path) => readFileSync(join(root, path), 'utf8');
    assert.match(read('project.emulsify.json'), /\}\n$/u);
    const starter = JSON.parse(read('emulsify.lock.json'));
    assert.equal(starter.repository, repository);
    assert.equal(starter.checkout, git(source, ['rev-parse', 'HEAD']));
    assert.deepEqual(starter.installedOwners, []);
    assert.equal(starter.files['components/button/original.txt'], undefined);
    for (const path of [untouched, edited, '.cli/init.js']) {
      assert.deepEqual(starter.files[path], {
        sha256: hash('sha256', read(path)),
        owners: [],
      });
    }
    const list = runCli(root, ['component', 'list', '--json']);
    assert.equal(list.status, 0, commandFailure('component list --json', list));
    assert.deepEqual(JSON.parse(list.stdout), { available: [], installed: [] });

    writeFileSync(join(root, edited), 'project slider\n');
    const install = runCli(root, [
      'system',
      'install',
      '--repository',
      systemRepository,
      '--checkout',
      'main',
      '--all',
      '--skip-npm',
    ]);
    assert.equal(install.status, 0, commandFailure('system install', install));
    assert.match(
      install.stdout,
      /Files: 1 added, 1 updated, 1 kept, 0 restored, 0 unchanged, 0 deleted\./u,
    );
    assert.equal(read(untouched), 'button fixture\n');
    assert.equal(read(edited), 'project slider\n');
    const installed = JSON.parse(read('emulsify.lock.json'));
    assert.equal(installed.repository, systemRepository);
    assert.deepEqual(installed.files[untouched].owners, ['component:button']);
    assert.equal(installed.files[edited].sha256, starter.files[edited].sha256);
    assert.deepEqual(
      installed.files['.cli/init.js'],
      starter.files['.cli/init.js'],
    );
  });

  test('initializes a WordPress project with starter hook metadata', () => {
    const { env, log } = recordNpmInvocations();
    const result = runCli(
      tempRoot,
      [
        'init',
        'Fixture Project',
        projectsRoot,
        '--machineName',
        'fixture-project',
        '--starter',
        starterRepository,
        '--checkout',
        'main',
        '--platform',
        'wordpress',
        '--yes',
      ],
      env,
    );

    assert.equal(result.status, 0, commandFailure('init', result));
    assert.equal(result.stderr.trim(), '');
    assert.match(result.stdout, /Created fixture-project in /);
    assert.deepEqual(
      JSON.parse(
        readFileSync(join(projectRoot, 'project.emulsify.json'), 'utf8'),
      ),
      {
        project: {
          platform: 'wordpress',
          name: 'Fixture Project',
          machineName: 'fixture-project',
          generatedFrom: 'emulsify-wordpress',
          generatedFromVersion: '2.0.0',
          description: 'A generated WordPress child theme.',
        },
        starter: {
          repository: starterRepository,
        },
      },
    );
    assert.equal(existsSync(join(projectRoot, 'package-lock.json')), true);
    assert.equal(
      existsSync(join(projectRoot, '.cli', 'systemInstall.js')),
      true,
    );
    assert.equal(existsSync(join(projectRoot, '.git')), false);
    const invocation = JSON.parse(readFileSync(log, 'utf8'));
    assert.deepEqual(invocation.args, ['install']);
    assert.equal(realpathSync(invocation.cwd), realpathSync(projectRoot));
  });

  test('loads starter hook metadata when installing a system', () => {
    const result = runCli(projectRoot, [
      'system',
      'install',
      '--repository',
      systemRepository,
      '--checkout',
      'main',
      '--variant',
      'wordpress',
    ]);

    assert.equal(result.status, 0, commandFailure('system install', result));
    assert.equal(result.stderr, '');
    assert.match(
      result.stdout,
      /Fixture System installed\s+·\s+wordpress component set/,
    );

    const projectConfig = JSON.parse(
      readFileSync(join(projectRoot, 'project.emulsify.json'), 'utf8'),
    );
    assert.deepEqual(projectConfig.system, {
      repository: systemRepository,
      checkout: 'main',
    });
    assert.equal(projectConfig.variant.platform, 'wordpress');
    assert.equal(
      readFileSync(
        join(projectRoot, 'components', 'card', 'fixture.txt'),
        'utf8',
      ),
      'card fixture\n',
    );
    assert.equal(existsSync(join(isolatedHome, '.emulsify', 'cache')), true);
  });

  test('rewrites component IDs when installing a system or component', async (t) => {
    const systemName = 'emulsify-ui-kit';
    const systemPath = join(tempRoot, `${systemName}.git`);
    const twig = `{{ include('${systemName}:cta') }}\n`;
    const docs = `Use \`{{ include("${systemName}:cta") }}\`.\n`;
    const componentTwig = join('components', 'card', 'card.twig');
    const componentDocs = join('components', 'card', 'README.md');
    const installedFiles = {
      [componentTwig]: twig,
      [componentDocs]: docs,
      [join('shared', 'layouts', 'layout.twig')]: twig,
      'usage.mdx': docs,
    };
    createGitRepository(systemPath, {
      'system.emulsify.json': json({
        name: systemName,
        homepage: 'https://example.test/emulsify-ui-kit',
        repository: 'https://example.test/emulsify-ui-kit.git',
        structure: [{ name: 'components', description: 'Components' }],
        variants: [
          {
            platform: 'drupal || wordpress',
            structureImplementations: [
              { name: 'components', directory: 'components' },
            ],
            components: [
              { name: 'card', structure: 'components', required: true },
            ],
            directories: [
              {
                name: 'Shared templates',
                path: 'assets/shared',
                destinationPath: 'shared',
              },
            ],
            files: [
              {
                name: 'Usage guide',
                path: 'assets/usage.mdx',
                destinationPath: 'usage.mdx',
              },
            ],
          },
        ],
      }),
      [componentTwig]: twig,
      [componentDocs]: docs,
      'assets/shared/layouts/layout.twig': twig,
      'assets/usage.mdx': docs,
    });

    for (const [platform, machineName] of [
      ['drupal', 'my_theme'],
      ['wordpress', 'my-theme'],
      ['none', 'craft-project'],
    ]) {
      await t.test(platform, () => {
        const root = join(projectsRoot, machineName);
        mkdirSync(root);
        writeFileSync(
          join(root, 'project.emulsify.json'),
          json({
            project: { platform, name: 'My Theme', machineName },
            starter: { repository: starterRepository },
          }),
        );

        const systemInstall = runCli(root, [
          'system',
          'install',
          '--repository',
          pathToFileURL(systemPath).href,
          '--checkout',
          'main',
        ]);
        assert.equal(
          systemInstall.status,
          0,
          commandFailure('system install', systemInstall),
        );
        for (const [file, original] of Object.entries(installedFiles)) {
          assert.equal(
            readFileSync(join(root, file), 'utf8'),
            original.replace(`${systemName}:`, `${machineName}:`),
            `rewritten content of ${file}`,
          );
        }
        assert.match(
          systemInstall.stdout,
          /Rewrote 4 component ID references\./u,
        );
        const installed = snapshotFiles(root);

        writeFileSync(join(root, componentTwig), 'Local project content\n');
        writeFileSync(
          join(root, componentDocs),
          'Local project documentation\n',
        );
        rmSync(join(root, componentDocs));
        const before = snapshotFiles(root);
        const args = ['component', 'install', 'card', '--force'];
        const preview = runCli(root, [...args, '--dry-run']);
        assert.equal(
          preview.status,
          0,
          commandFailure('component install --dry-run', preview),
        );
        assert.match(
          preview.stdout,
          /Keep components\/card\/card\.twig.*system copy/u,
        );
        assert.match(preview.stdout, /Restore components\/card\/README\.md/u);
        assert.match(preview.stdout, /Component ID rewrites:/u);
        assert.match(preview.stdout, /components[/\\]card[/\\]card\.twig/u);
        assert.match(preview.stdout, /components[/\\]card[/\\]README\.md/u);
        assert.deepEqual(snapshotFiles(root), before);

        const componentInstall = runCli(root, args);
        assert.equal(
          componentInstall.status,
          0,
          commandFailure('component install --force', componentInstall),
        );
        assert.match(
          componentInstall.stdout,
          /Rewrote 1 component ID reference\./u,
        );
        assert.match(
          componentInstall.stdout,
          /0 added, 0 updated, 1 kept, 1 restored, 0 unchanged/u,
        );
        assert.equal(
          readFileSync(join(root, componentTwig), 'utf8'),
          'Local project content\n',
        );
        assert.equal(
          readFileSync(join(root, componentDocs), 'utf8'),
          docs.replace(`${systemName}:`, `${machineName}:`),
        );

        const discard = runCli(root, [...args, '--discard-changes', '--yes']);
        assert.equal(
          discard.status,
          0,
          commandFailure('explicit discard', discard),
        );
        assert.deepEqual(snapshotFiles(root), installed);
      });
    }
  });

  test('clones a system with a non-interactive Git environment', () => {
    const name = 'non-interactive-git-project';
    const root = createComponentPackageProject(name, json({ name }));
    const home = mkdtempSync(join(tempRoot, 'clone-home-'));
    const cloneEnvironmentPath = join(home, 'clone-environment.json');
    const result = runCli(
      root,
      ['component', 'list'],
      {
        ...isolatedEnvironment(),
        HOME: home,
        USERPROFILE: home,
        GIT_ASKPASS: 'unexpected-git-askpass',
        GIT_SSH_COMMAND: 'ssh -oConnectTimeout=10',
        GIT_TERMINAL_PROMPT: '1',
        SSH_ASKPASS: 'unexpected-ssh-askpass',
        EMULSIFY_E2E_GIT_CLONE_ENV: cloneEnvironmentPath,
      },
      [
        '--require',
        fileURLToPath(new URL('./record-git-clone.cjs', import.meta.url)),
      ],
    );

    assert.equal(result.status, 0, commandFailure('component list', result));
    assert.match(result.stdout, /button/u);
    assert.deepEqual(JSON.parse(readFileSync(cloneEnvironmentPath, 'utf8')), {
      GIT_SSH_COMMAND: 'ssh -oConnectTimeout=10 -oBatchMode=yes',
      GIT_TERMINAL_PROMPT: '0',
    });
  });

  test('refreshes a cached system when its remote branch advances', () => {
    const remotePath = join(tempRoot, 'refresh-system.git');
    const refreshProjectRoot = join(projectsRoot, 'refresh-project');
    git(tempRoot, ['clone', systemRepository, remotePath]);
    mkdirSync(refreshProjectRoot, { recursive: true });
    writeFileSync(
      join(refreshProjectRoot, 'project.emulsify.json'),
      json({
        project: {
          platform: 'none',
          name: 'Refresh Project',
          machineName: 'refresh-project',
        },
        starter: { repository: starterRepository },
        system: {
          repository: pathToFileURL(remotePath).href,
          checkout: 'main',
        },
        variant: {
          platform: 'none',
          structureImplementations: [
            { name: 'components', directory: 'components' },
          ],
        },
      }),
    );

    const initialList = runCli(refreshProjectRoot, ['component', 'list']);
    assert.equal(
      initialList.status,
      0,
      commandFailure('component list', initialList),
    );
    assert.match(initialList.stdout, /button/u);

    const systemConfigPath = join(remotePath, 'system.emulsify.json');
    const systemConfig = JSON.parse(readFileSync(systemConfigPath, 'utf8'));
    const variant = systemConfig.variants.find(
      ({ platform }) => platform === 'none',
    );
    variant.components.push({
      name: 'refresh-fixture',
      structure: 'components',
    });
    writeFileSync(systemConfigPath, json(systemConfig));
    git(remotePath, ['add', 'system.emulsify.json']);
    git(remotePath, [
      '-c',
      'user.email=e2e@example.test',
      '-c',
      'user.name=Emulsify E2E',
      'commit',
      '-m',
      'test: advance the system fixture',
    ]);

    const refreshedList = runCli(refreshProjectRoot, [
      'component',
      'list',
      '--refresh',
    ]);
    assert.equal(
      refreshedList.status,
      0,
      commandFailure('component list --refresh', refreshedList),
    );
    assert.match(refreshedList.stdout, /refresh-fixture/u);
  });

  test('previews npm packages for a named component and --all without writing project files', () => {
    const root = createComponentPackageProject(
      'package-dry-run',
      json({ name: 'package-dry-run', private: true }),
    );
    const before = snapshotFiles(root);

    for (const target of ['slider-story', '--all']) {
      const result = runCli(root, [
        'component',
        'install',
        target,
        '--dry-run',
      ]);
      assert.equal(
        result.status,
        0,
        commandFailure(`component install ${target} --dry-run`, result),
      );
      assert.match(result.stdout, /swiper.*\^11\.2\.0/u);
      assert.match(result.stdout, /would add/u);
      assert.deepEqual(snapshotFiles(root), before);
    }
  });

  test('requires npm consent outside a TTY and allows --skip-npm', () => {
    const packageContents = json({ name: 'skip-package', private: true });
    const root = createComponentPackageProject('skip-package', packageContents);
    const before = snapshotFiles(root);
    const { env, log } = recordNpmInvocations();
    const args = ['component', 'install', 'slider'];
    const withoutConsent = runCli(root, args, env);

    assert.notEqual(withoutConsent.status, 0);
    assert.match(withoutConsent.stderr, /swiper@\^11\.2\.0/u);
    assert.match(withoutConsent.stderr, /--yes/u);
    assert.match(withoutConsent.stderr, /--skip-npm/u);
    assert.match(withoutConsent.stderr, /^No changes were made\.$/mu);
    assert.deepEqual(snapshotFiles(root), before);
    assert.equal(existsSync(log), false);

    const result = runCli(root, [...args, '--skip-npm'], env);

    assert.equal(
      result.status,
      0,
      commandFailure('component install slider --skip-npm', result),
    );
    assert.match(result.stdout, /npm install "swiper@\^11\.2\.0"/u);
    assert.equal(existsSync(log), false);
    assert.equal(
      readFileSync(join(root, 'package.json'), 'utf8'),
      packageContents,
    );
    assert.equal(
      readFileSync(join(root, 'components', 'slider', 'fixture.txt'), 'utf8'),
      'slider fixture\n',
    );
  });

  test(
    'preserves both component directories when the second overwrite is cancelled',
    { skip: hasPty ? false : 'Requires python3 and a POSIX PTY' },
    () => {
      const root = createComponentPackageProject(
        'cancel-overwrites',
        json({ name: 'cancel-overwrites' }),
      );
      for (const [index, component] of ['slider-story', 'slider'].entries()) {
        const destination = join(root, 'components', component);
        mkdirSync(destination, { recursive: true });
        writeFileSync(
          join(destination, 'local.bin'),
          Buffer.from([0, index, 255]),
        );
      }
      const before = snapshotFiles(root);
      const entries = readdirSync(root, { recursive: true }).sort();
      const result = runPtyPrompt(
        [
          process.execPath,
          cliPath,
          'component',
          'install',
          'slider-story',
          '--skip-npm',
        ],
        [
          ['The component "slider-story"', 'y\r'],
          ['The component "slider"', '\u0003'],
        ],
        { cwd: root, env: isolatedEnvironment() },
      );

      assert.equal(
        result.status,
        130,
        commandFailure('cancel overwrite', result),
      );
      assert.match(result.stdout, /Cancelled\. Nothing was changed\./u);
      assert.deepEqual(snapshotFiles(root), before);
      assert.deepEqual(readdirSync(root, { recursive: true }).sort(), entries);
    },
  );

  test(
    'declining the only component requiring npm leaves its files and manifest intact',
    { skip: hasPty ? false : 'Requires python3 and a POSIX PTY' },
    () => {
      const packageContents = json({ name: 'decline-npm-component' });
      const root = createComponentPackageProject(
        'decline-npm-component',
        packageContents,
      );
      const slider = join(root, 'components', 'slider');
      mkdirSync(slider, { recursive: true });
      writeFileSync(join(slider, 'local.txt'), 'local edits\n');
      const sliderBefore = snapshotFiles(slider);
      const { env, log } = recordNpmInvocations();
      const result = runPtyPrompt(
        [
          process.execPath,
          cliPath,
          'component',
          'install',
          'slider-story',
          '--yes',
        ],
        [['The component "slider"', 'n\r']],
        { cwd: root, env },
      );

      assert.equal(result.status, 0, commandFailure('decline slider', result));
      assert.deepEqual(snapshotFiles(slider), sliderBefore);
      assert.equal(existsSync(log), false);
      assert.equal(
        readFileSync(join(root, 'package.json'), 'utf8'),
        packageContents,
      );
      assert.equal(
        readFileSync(
          join(root, 'components', 'slider-story', 'fixture.txt'),
          'utf8',
        ),
        'slider story fixture\n',
      );
    },
  );

  test('reports retained dependencies after npm install fails', () => {
    const root = createComponentPackageProject(
      'failed-npm',
      json({ name: 'failed-npm' }),
    );
    const { env, log } = recordNpmInvocations(1);
    const result = runCli(
      root,
      ['component', 'install', 'slider', '--yes'],
      env,
    );

    assert.equal(
      result.status,
      1,
      commandFailure('npm install failure', result),
    );
    assert.match(
      result.stderr,
      /The new dependencies remain in package\.json\./u,
    );
    assert.match(
      result.stderr,
      /Run npm install --ignore-scripts in .* to finish installing the packages\./u,
    );
    assert.match(result.stderr, /^Command failed\.$/mu);
    assert.doesNotMatch(result.stderr, /No changes were made\./u);
    assert.deepEqual(
      JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies,
      { swiper: '^11.2.0' },
    );
    assert.equal(existsSync(log), true);
    const lock = JSON.parse(
      readFileSync(join(root, 'emulsify.lock.json'), 'utf8'),
    );
    assert.match(
      lock.files['components/slider/fixture.txt'].sha256,
      /^[a-f0-9]{64}$/u,
    );
    assert.equal(
      readFileSync(join(root, 'components', 'slider', 'fixture.txt'), 'utf8'),
      'slider fixture\n',
    );
  });

  test('keeps system files, config, lock and dependencies when npm fails', () => {
    const name = 'system-npm-failure';
    const root = createComponentPackageProject(name, json({ name }));
    const configPath = join(root, 'project.emulsify.json');
    const { project, starter } = JSON.parse(readFileSync(configPath, 'utf8'));
    writeFileSync(configPath, json({ project, starter }));
    const { env, log } = recordNpmInvocations(1);
    const result = runCli(
      root,
      [
        'system',
        'install',
        '--repository',
        systemRepository,
        '--checkout',
        'main',
        '--all',
        '--yes',
      ],
      env,
    );

    assert.equal(
      result.status,
      1,
      commandFailure('system install npm failure', result),
    );
    assert.match(
      result.stderr,
      /Run npm install --ignore-scripts in .* to finish installing the packages\./u,
    );
    assert.equal(existsSync(log), true);
    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).system, {
      repository: systemRepository,
      checkout: 'main',
    });
    assert.deepEqual(
      JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies,
      { swiper: '^11.2.0' },
    );
    const lock = JSON.parse(
      readFileSync(join(root, 'emulsify.lock.json'), 'utf8'),
    );
    assert.match(
      lock.files['components/slider/fixture.txt'].sha256,
      /^[a-f0-9]{64}$/u,
    );
    assert.equal(
      readFileSync(join(root, 'components', 'slider', 'fixture.txt'), 'utf8'),
      'slider fixture\n',
    );
    const retry = runCli(
      root,
      ['component', 'install', 'slider', '--force', '--yes'],
      env,
    );
    assert.equal(
      retry.status,
      0,
      commandFailure('reinstall after npm failure', retry),
    );
    assert.match(
      retry.stdout,
      /0 added, 0 updated, 0 kept, 0 restored, 1 unchanged/u,
    );
  });

  test('adds sorted npm packages and invokes npm once from the project root', () => {
    const manifest = {
      private: true,
      name: 'install-packages',
      dependencies: { zod: '^4.0.0', ajv: '^8.0.0' },
      version: '1.0.0',
    };
    const serialize = (value) =>
      JSON.stringify(value, null, 4).replaceAll('\n', '\r\n');
    const root = createComponentPackageProject(
      'install-packages',
      serialize(manifest),
    );
    const packagePath = join(root, 'package.json');
    const childDirectory = join(root, 'child-directory');
    mkdirSync(childDirectory);
    const { env, log } = recordNpmInvocations();
    const args = ['component', 'install', 'slider-story', '--yes'];
    const result = runCli(childDirectory, args, env);

    assert.equal(result.status, 0, commandFailure(args.join(' '), result));
    assert.equal(result.stderr, '');
    assert.doesNotMatch(result.stdout, /\u001b\[/u);
    assert.match(result.stdout, /^Installing npm packages$/mu);
    assert.match(result.stdout, /^Installed 1 npm package with npm$/mu);
    assert.match(result.stdout, /Lifecycle scripts were not run.*npm rebuild/u);
    assert.match(result.stdout, /added 1 npm package/u);

    const expectedContents = serialize({
      ...manifest,
      dependencies: { ajv: '^8.0.0', swiper: '^11.2.0', zod: '^4.0.0' },
    });
    assert.equal(readFileSync(packagePath, 'utf8'), expectedContents);
    const invocations = readFileSync(log, 'utf8');
    const records = invocations.trim().split('\n').map(JSON.parse);
    assert.equal(records.length, 1);
    assert.deepEqual(records[0].args, ['install', '--ignore-scripts']);
    assert.equal(realpathSync(records[0].cwd), realpathSync(root));

    const repeat = runCli(childDirectory, [...args, '--force'], env);
    assert.equal(
      repeat.status,
      0,
      commandFailure('repeat component install', repeat),
    );
    assert.match(repeat.stdout, /already in package\.json/u);
    assert.equal(readFileSync(log, 'utf8'), invocations);
    assert.equal(readFileSync(packagePath, 'utf8'), expectedContents);
  });

  test('creates a component through the plural command alias', () => {
    const componentName = 'plural-alias-example';
    const componentRoot = join(projectRoot, 'components', componentName);
    const templatePath = join(componentRoot, `${componentName}.twig`);
    const result = runCli(projectRoot, [
      'components',
      'create',
      componentName,
      '--type',
      'twig',
      '--directory',
      'components',
    ]);

    assert.equal(result.status, 0, commandFailure('components create', result));
    assert.equal(result.stderr, '');
    assert.equal(existsSync(templatePath), true);
  });

  test('requires an explicit template type outside a TTY without writing files', () => {
    const templatesRoot = join(projectRoot, '.cli', 'templates');
    const before = snapshotFiles(templatesRoot);
    const result = runCli(projectRoot, ['component', 'eject-templates']);

    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /\[type\] positional argument/u);
    assert.match(result.stderr, /--all/u);
    assert.deepEqual(snapshotFiles(templatesRoot), before);
  });

  test('ejects every component template type with --all', () => {
    const templatesRoot = join(projectRoot, '.cli', 'templates');
    const result = runCli(projectRoot, [
      'component',
      'eject-templates',
      '--all',
    ]);

    assert.equal(
      result.status,
      0,
      commandFailure('component eject-templates --all', result),
    );
    assert.equal(result.stderr, '');
    assert.deepEqual(
      Object.keys(snapshotFiles(templatesRoot)).sort(),
      [
        join('react', 'component.jsx'),
        join('react', 'component.scss'),
        join('react', 'component.stories.jsx'),
        join('twig', 'component.scss'),
        join('twig', 'component.stories.js'),
        join('twig', 'component.twig'),
        join('twig', 'component.yml'),
        join('twig-sdc', 'component.component.yml'),
        join('twig-sdc', 'component.js'),
        join('twig-sdc', 'component.scss'),
        join('twig-sdc', 'component.stories.js'),
        join('twig-sdc', 'component.twig'),
        join('web-component', 'component.js'),
        join('web-component', 'component.scss'),
        join('web-component', 'component.stories.js'),
      ].sort(),
    );
  });

  test('matches hard-link results when publish and backup links are unsupported', () => {
    const linkedProjectRoot = join(projectsRoot, 'linked-template-project');
    const fallbackProjectRoot = join(projectsRoot, 'fallback-template-project');
    for (const [root, name] of [
      [linkedProjectRoot, 'Linked Template Project'],
      [fallbackProjectRoot, 'Fallback Template Project'],
    ]) {
      mkdirSync(root, { recursive: true });
      writeFileSync(
        join(root, 'project.emulsify.json'),
        json({
          project: {
            platform: 'none',
            name,
            machineName: name.toLowerCase().replaceAll(' ', '-'),
          },
        }),
      );
    }

    const fallbackEnvironment = isolatedEnvironment();
    const linkTracePath = join(tempRoot, 'unsupported-hard-link-calls.log');
    fallbackEnvironment.EMULSIFY_E2E_LINK_ERROR = 'EPERM';
    fallbackEnvironment.EMULSIFY_E2E_LINK_TRACE = linkTracePath;
    const execArgv = ['--require', unsupportedHardLinksHookPath];
    const args = ['component', 'eject-templates', 'react'];
    const linkedResult = runCli(linkedProjectRoot, args);
    const fallbackResult = runCli(
      fallbackProjectRoot,
      args,
      fallbackEnvironment,
      execArgv,
    );
    assert.equal(
      linkedResult.status,
      0,
      commandFailure('linked template publish', linkedResult),
    );
    assert.equal(
      fallbackResult.status,
      0,
      commandFailure('fallback template publish', fallbackResult),
    );

    const linkedTemplatesRoot = join(linkedProjectRoot, '.cli', 'templates');
    const fallbackTemplatesRoot = join(
      fallbackProjectRoot,
      '.cli',
      'templates',
    );
    assert.deepEqual(
      snapshotFiles(fallbackTemplatesRoot),
      snapshotFiles(linkedTemplatesRoot),
    );
    assert.match(readFileSync(linkTracePath, 'utf8'), /^EPERM$/mu);

    const relativeOverridePath = join('react', 'component.jsx');
    const sentinel = 'custom contents before --force\n';
    writeFileSync(join(linkedTemplatesRoot, relativeOverridePath), sentinel);
    writeFileSync(join(fallbackTemplatesRoot, relativeOverridePath), sentinel);
    fallbackEnvironment.EMULSIFY_E2E_LINK_ERROR = 'ENOTSUP';

    const linkedForceResult = runCli(linkedProjectRoot, [...args, '--force']);
    const fallbackForceResult = runCli(
      fallbackProjectRoot,
      [...args, '--force'],
      fallbackEnvironment,
      execArgv,
    );
    assert.equal(
      linkedForceResult.status,
      0,
      commandFailure('linked template replacement', linkedForceResult),
    );
    assert.equal(
      fallbackForceResult.status,
      0,
      commandFailure('fallback template replacement', fallbackForceResult),
    );
    assert.deepEqual(
      snapshotFiles(fallbackTemplatesRoot),
      snapshotFiles(linkedTemplatesRoot),
    );
    assert.notEqual(
      readFileSync(join(fallbackTemplatesRoot, relativeOverridePath), 'utf8'),
      sentinel,
    );
    assert.match(readFileSync(linkTracePath, 'utf8'), /^ENOTSUP$/mu);
  });

  test('uses a customized ejected template during component creation', () => {
    const ejectResult = runCli(projectRoot, [
      'component',
      'eject-templates',
      'twig',
      '--force',
    ]);
    assert.equal(
      ejectResult.status,
      0,
      commandFailure('component eject-templates twig', ejectResult),
    );
    assert.equal(ejectResult.stderr, '');

    const templatePath = join(
      projectRoot,
      '.cli',
      'templates',
      'twig',
      'component.twig',
    );
    const template = readFileSync(templatePath, 'utf8');
    writeFileSync(
      templatePath,
      `${template}\n{# Ejected override for __EMULSIFY_humanName__ #}\n{% set type = 'promo' %}<span>{{ type }}</span>\n`,
    );

    const createResult = runCli(projectRoot, [
      'component',
      'create',
      'ejected-card',
      '--type',
      'twig',
      '--directory',
      'components',
    ]);
    assert.equal(
      createResult.status,
      0,
      commandFailure('component create with ejected template', createResult),
    );
    assert.equal(createResult.stderr, '');
    const generatedTemplate = readFileSync(
      join(projectRoot, 'components', 'ejected-card', 'ejected-card.twig'),
      'utf8',
    );
    assert.match(generatedTemplate, /Ejected override for Ejected Card/u);
    assert.ok(generatedTemplate.includes('<span>{{ type }}</span>'));
  });

  for (const [name, declared, installed, modern] of [
    ['installed-core-five', '^3', '5.0.0', true],
    ['declared-core-four', '^4.0.0', undefined, true],
    ['older-core-allowed', '^3 || ^5', undefined, false],
    ['no-core', undefined, undefined, false],
  ]) {
    test(`selects Twig and SDC stories for ${name}`, () => {
      const root = createComponentPackageProject(
        name,
        json({ name, devDependencies: { '@emulsify/core': declared } }),
      );
      if (installed) {
        const core = join(root, 'node_modules', '@emulsify', 'core');
        mkdirSync(core, { recursive: true });
        writeFileSync(join(core, 'package.json'), json({ version: installed }));
      }

      const twig = createTwigStory(root, 'card', 'twig');
      const sdc = createTwigStory(root, 'promo-card', 'twig-sdc');
      if (!modern) {
        assert.doesNotMatch(twig + sdc, /renderTwig/);
        assert.match(twig, /export const card = \(\) => cardTwig\(cardData\)/);
        assert.match(sdc, /export const promoCard = .*=>\s*promoCardTwig\(/);
        return;
      }

      for (const story of [twig, sdc]) {
        assert.match(
          story,
          /import \{\s*renderTwig\s*\} from ['"]@emulsify\/core\/storybook['"]/,
        );
        assert.match(story, /export const Default\s*=\s*\{\s*\}/);
      }
      assert.match(twig, /args:\s*cardData/);
      assert.match(twig, /render:\s*renderTwig\(cardTwig\)/);
      assert.match(sdc, /render:\s*renderTwig\(promoCardTwig,\s*\{\s*context:/);
      for (const prop of ['heading', 'content']) {
        assert.ok(sdc.includes(`promo_card__${prop}.data`));
        assert.ok(sdc.includes(`promo_card__${prop}: ${prop}`));
      }
    });
  }

  test('keeps existing Twig stories and ejected overrides when Core is upgraded', () => {
    const name = 'story-upgrade';
    const root = createComponentPackageProject(name, json({ name }));
    const original = createTwigStory(root, 'card', 'twig');
    const templates = join(root, '.cli', 'templates');
    const eject = (type) => {
      const result = runCli(root, ['component', 'eject-templates', type]);
      assert.equal(result.status, 0, commandFailure(`eject ${type}`, result));
      return join(templates, type, 'component.stories.js');
    };
    const override = eject('twig');
    const custom = readFileSync(override, 'utf8') + '// Project override\n';
    writeFileSync(override, custom);
    writeFileSync(
      join(root, 'package.json'),
      json({ name, dependencies: { '@emulsify/core': '^5' } }),
    );

    const story = createTwigStory(root, 'tile', 'twig');
    assert.match(story, /Project override/);
    assert.doesNotMatch(story, /renderTwig/);
    assert.equal(readFileSync(override, 'utf8'), custom);
    assert.equal(
      readFileSync(join(root, 'components', 'card', 'card.stories.js'), 'utf8'),
      original,
    );
    assert.match(readFileSync(eject('twig-sdc'), 'utf8'), /renderTwig/);
  });

  test('scaffolds the exact artifact set for every component type', () => {
    const componentCases = [
      {
        name: 'twig-example',
        type: 'twig',
        files: [
          'twig-example.scss',
          'twig-example.stories.js',
          'twig-example.twig',
          'twig-example.yml',
        ],
      },
      {
        name: 'twig-sdc-example',
        type: 'twig-sdc',
        files: [
          'twig-sdc-example.component.yml',
          'twig-sdc-example.js',
          'twig-sdc-example.scss',
          'twig-sdc-example.stories.js',
          'twig-sdc-example.twig',
        ],
      },
      {
        name: 'react-example',
        type: 'react',
        files: [
          'react-example.jsx',
          'react-example.scss',
          'react-example.stories.jsx',
        ],
      },
      {
        name: 'web-component-example',
        type: 'web-component',
        files: [
          'web-component-example.js',
          'web-component-example.scss',
          'web-component-example.stories.js',
        ],
      },
    ];

    for (const componentCase of componentCases) {
      const result = runCli(projectRoot, [
        'component',
        'create',
        componentCase.name,
        '--type',
        componentCase.type,
        '--directory',
        'components',
      ]);

      assert.equal(
        result.status,
        0,
        commandFailure(`component create --type ${componentCase.type}`, result),
      );
      assert.deepEqual(
        readdirSync(join(projectRoot, 'components', componentCase.name)).sort(),
        componentCase.files,
        `${componentCase.type} should create only its documented artifacts`,
      );
    }
  });

  test('uses an explicit custom element tag name non-interactively', () => {
    const result = runCli(projectRoot, [
      'component',
      'create',
      'tag-override-example',
      '--type',
      'web-component',
      '--tag-name',
      'custom-tag-override',
      '--directory',
      'components',
    ]);

    assert.equal(
      result.status,
      0,
      commandFailure('component create --tag-name', result),
    );
    assert.match(result.stderr, /@emulsify\/core was not detected/u);
    const componentSource = readFileSync(
      join(
        projectRoot,
        'components',
        'tag-override-example',
        'tag-override-example.js',
      ),
      'utf8',
    );
    assert.match(
      componentSource,
      /customElements\.define\('custom-tag-override'/u,
    );
  });

  test('executes the project system-install hook', () => {
    assert.equal(
      existsSync(systemHookSentinel),
      true,
      'system install must execute the project hook',
    );
    assert.equal(readFileSync(systemHookSentinel, 'utf8'), 'ran\n');
  });

  test('returns a non-zero exit when a requested component cannot be copied', () => {
    const result = runCli(projectRoot, ['component', 'install', 'missing']);

    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Cannot find cached install source .*missing/);
    assert.equal(existsSync(join(projectRoot, 'components', 'missing')), false);

    assert.notEqual(
      result.status,
      0,
      'component install must fail when its requested component is not copied',
    );
  });

  test('leaves the project untouched when a component in --all cannot be staged', () => {
    const root = createComponentPackageProject(
      'partial-component-install',
      json({ name: 'partial-component-install' }),
    );
    const configPath = join(root, 'project.emulsify.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.project.platform = 'wordpress';
    config.variant.platform = 'wordpress';
    writeFileSync(configPath, json(config));
    const before = snapshotFiles(root);
    const result = runCli(root, ['component', 'install', '--all']);

    assert.equal(result.status, 1, commandFailure('failed install', result));
    assert.match(result.stderr, /Cannot find cached install source .*missing/u);
    assert.deepEqual(snapshotFiles(root), before);
  });
});
