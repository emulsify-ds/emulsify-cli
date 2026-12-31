/**
 * @file Compare end-to-end CLI times with a published release on this machine.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { valid } from 'semver';
import { repositoryRoot, runCommand, runNpm } from './package-helpers.mjs';

const runs = 12;
const systems = [
  { name: 'compound', checkout: '2.2.0', component: 'buttons' },
  { name: 'emulsify-ui-kit', checkout: 'release-2.x', component: 'accordion' },
];
const version = process.argv[2];
const local = join(repositoryRoot, 'dist', 'index.js');
if (process.argv.length !== 3 || !version || valid(version) !== version) {
  console.error(
    'Usage: npm run bench -- <published version> (for example, 2.5.0)',
  );
  process.exit(1);
}
if (!existsSync(local)) {
  console.error('Run "npm run build" before benchmarking.');
  process.exit(1);
}

function installPublished(root) {
  const args = [
    'install',
    '--prefix',
    root,
    '--no-audit',
    '--no-fund',
    '--no-save',
    '--no-package-lock',
    '--ignore-scripts',
    `@emulsify/cli@${version}`,
  ];
  // Use the npm that launched the benchmark, including on Windows.
  if (process.env.npm_execpath) {
    runCommand(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: root,
    });
  } else {
    runNpm(args, { cwd: root });
  }
  return join(root, 'node_modules', '@emulsify', 'cli', 'dist', 'index.js');
}

function runner(cli, home) {
  mkdirSync(home);
  const env = { HOME: home, USERPROFILE: home, GIT_TERMINAL_PROMPT: '0' };
  return (args, project, reset) => {
    const cwd = join(home, project);
    if (reset) resetProject(cwd);
    const start = performance.now();
    runCommand(process.execPath, [cli, ...args], { cwd, env });
    return performance.now() - start;
  };
}

// The system cache key includes the absolute project path. Reset the contents
// outside the timer and keep the path so both versions reuse warm clones.
function resetProject(cwd) {
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, 'project.emulsify.json'),
    JSON.stringify({
      project: { name: 'Bench', machineName: 'bench', platform: 'drupal' },
      starter: { repository: 'https://example.test/starter.git' },
    }),
  );
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      name: 'bench',
      private: true,
      dependencies: { '@emulsify/core': '^5' },
    }),
  );
}

function median(samples) {
  samples.sort((a, b) => a - b);
  const middle = samples.length / 2;
  return (samples[middle - 1] + samples[middle]) / 2;
}

function benchmark(root) {
  const published = runner(installPublished(root), join(root, 'published'));
  const built = runner(local, join(root, 'local'));

  function compare(label, args, project = '.', reset = false) {
    // Warm both caches once. Each sample starts a new Node.js process.
    published(args, project, reset);
    built(args, project, reset);
    const before = [];
    const after = [];
    for (let i = 0; i < runs; i++) {
      before.push(published(args, project, reset));
      after.push(built(args, project, reset));
    }
    const a = median(before);
    const b = median(after);
    const delta = b - a;
    console.log(
      `| ${label} | ${a.toFixed(1)} | ${b.toFixed(1)} | ${delta > 0 ? '+' : ''}${delta.toFixed(1)} |`,
    );
  }

  console.log(
    `Node.js ${process.versions.node}, ${process.platform}/${process.arch}, ${runs} runs per version (median ms)`,
  );
  console.log(`| Command | ${version} | dist | dist − ${version} |`);
  console.log('| --- | ---: | ---: | ---: |');
  compare('--version', ['--version']);
  compare('--help', ['--help']);

  for (const { name, checkout, component } of systems) {
    // Both CLIs check the remote on system install. Keep GitHub latency out
    // of samples and give them the same commit even when a branch advances.
    const repository = join(root, `${name}.git`);
    runCommand(
      'git',
      [
        'clone',
        '--bare',
        '--depth',
        '1',
        '--single-branch',
        '--branch',
        checkout,
        `https://github.com/emulsify-ds/${name}.git`,
        repository,
      ],
      { cwd: root },
    );
    const system = `${name} ${checkout}`;
    compare(
      `system install (${system})`,
      [
        'system',
        'install',
        '--repository',
        repository,
        '--checkout',
        checkout,
        '--all',
        '--yes',
        '--skip-npm',
      ],
      name,
      true,
    );
    compare(`component list (${system})`, ['component', 'list'], name);
    compare(
      `component install ${component} (${system})`,
      ['component', 'install', component, '--force', '--skip-npm'],
      name,
    );
  }
}

const root = mkdtempSync(join(tmpdir(), 'emulsify-bench-'));
try {
  benchmark(root);
} finally {
  rmSync(root, { recursive: true, force: true });
}
