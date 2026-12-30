import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { before, test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import {
  addExtraCheckouts,
  config,
  designFixtureContext,
  installSystem,
  put,
  read,
  run,
  writeProjectConfig,
} from './design-fixture.mjs';
import { hasPty, runPtyPrompt } from './pty-prompt.mjs';

const lockPath = 'emulsify.lock.json';
const first = 'src/base/tools/first/index.js';
const second = 'src/base/tools/second.stories.js';
const shared = 'src/base/tools/shared.js';
const cardTool = 'src/components/card/tool.stories.js';
const guide = 'src/base/guides/reference.mdx';
const guideDataSource = 'src/base/guides/data.txt';
const guideData = 'src/guides/guide-data.txt';
const carousel = 'src/components/carousel/carousel.twig';
const frame = 'src/components/frame/frame.twig';
const linenModule = 'src/components/carousel/skins/linen/_carousel-skin.scss';
const silkModule = 'src/components/carousel/skins/silk/_carousel-skin.scss';
const toolsSetup = 'Open the authoring tools in Storybook.';
const guidesSetup = 'Read the library guides in Storybook.';
const all = ['first-builder', 'second-builder', 'reference-guide'];
const extraFiles = [
  [first, ['first-builder']],
  [second, ['second-builder']],
  [shared, ['first-builder', 'second-builder']],
  [cardTool, ['first-builder']],
  [guide, ['reference-guide']],
  [guideData, ['reference-guide']],
];
const exists = (root, path) => existsSync(join(root, path));
const lock = (root) => JSON.parse(read(root, lockPath));
const detach = (root) => run(root, ['system', 'detach', '--yes']);

before(addExtraCheckouts);

function install(root, flags = [], status = 0, checkout = 'extras') {
  return installSystem(root, ['--skip-npm', ...flags], status, checkout);
}

function assertSelection(root, names) {
  const installed = lock(root);
  assert.deepEqual(
    installed.installedOwners.filter((owner) => owner.startsWith('extra:')),
    names.map((name) => `extra:${name}`).sort(),
  );
  for (const [path, possibleOwners] of extraFiles) {
    const owners = possibleOwners
      .filter((name) => names.includes(name))
      .map((name) => `extra:${name}`);
    assert.equal(exists(root, path), owners.length > 0, path);
    assert.deepEqual(
      installed.files[path]?.owners,
      owners.length ? owners : undefined,
      path,
    );
  }
  assert.equal(exists(root, guideDataSource), false);
  assert.equal(read(root, 'src/base/always.txt'), 'essential asset\n');
  assert.equal(
    read(root, 'src/components/card/card.twig'),
    '<article></article>\n',
  );
}

function projectSnapshot(root) {
  return Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true }).map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [
        relative(root, path),
        entry.isDirectory() ? null : readFileSync(path),
      ];
    }),
  );
}

for (const [name, flags, selected] of [
  ['default', [], []],
  ['one', ['--extras', 'first-builder'], ['first-builder']],
  [
    'mixed',
    ['--extras', 'guides,first-builder'],
    ['first-builder', 'reference-guide'],
  ],
  ['all', ['--extras', 'all'], all],
  ['none', ['--extras', 'none'], []],
  ['all-components', ['--all'], []],
]) {
  test(`installs the expected extras and their files for ${name}`, () => {
    const root = writeProjectConfig(`extras-${name}`);
    const output = install(root, flags);
    assertSelection(root, selected);
    if (flags.includes('--extras')) {
      assert.doesNotMatch(output, /Optional extras:/);
    } else {
      assert.equal(
        output.trimEnd().split('\n').at(-1),
        'Optional extras: Authoring tools (2), Library guides (1). Run "emulsify extra list".',
      );
    }

    const hasGuide = selected.includes('reference-guide');
    const needsCarousel = hasGuide || flags.includes('--all');
    for (const path of [carousel, frame, linenModule]) {
      assert.equal(exists(root, path), needsCarousel, path);
    }
    assert.equal(exists(root, silkModule), false);
    if (needsCarousel) {
      assert.match(output, /extra-fixture-package@\^1\.2\.3/);
      assert.deepEqual(lock(root).files[linenModule].owners, [
        'skin-module:linen:component:carousel',
      ]);
    }
    if (hasGuide) assert.equal(read(root, guideData), 'guide data\n');
    const hasTools = selected.some((extra) => extra.endsWith('-builder'));
    assert.equal(output.split(toolsSetup).length - 1, Number(hasTools));
    assert.equal(output.split(guidesSetup).length - 1, Number(hasGuide));
  });
}

test('a later component install still excludes files owned by unselected extras', () => {
  const root = writeProjectConfig('extras-component-reinstall');
  install(root);
  run(root, ['component', 'install', 'card', '--force', '--yes']);
  assertSelection(root, []);
});

test('reports unknown extras and refuses explicit selections on variants without extras', () => {
  const root = writeProjectConfig('extras-invalid-selection');
  const beforeInstall = projectSnapshot(root);
  const unknown = install(
    root,
    ['--extras', 'first-builder,does-not-exist'],
    1,
  );
  assert.match(unknown, /does-not-exist/);
  assert.deepEqual(projectSnapshot(root), beforeInstall);

  const noDeclaration = install(
    root,
    ['--variant', 'drupal', '--extras', 'none'],
    1,
  );
  assert.match(noDeclaration, /does not declare extras/);
  assert.deepEqual(projectSnapshot(root), beforeInstall);
  assert.doesNotMatch(
    install(root, ['--variant', 'drupal']),
    /Optional extras:/,
  );
  assert.deepEqual(lock(root).files, {});
  assert.equal(config(root).variant.platform, 'drupal');
});

test('reviews transitive npm requirements and waits for consent before installing an extra', () => {
  const root = writeProjectConfig('extras-npm-consent');
  put(
    root,
    'package.json',
    JSON.stringify({ name: 'extras-test', packageManager: 'pnpm@10.0.0' }),
  );
  const beforeInstall = projectSnapshot(root);
  const { repository } = designFixtureContext();
  const args = [
    'system',
    'install',
    '--repository',
    repository,
    '--checkout',
    'extras',
    '--extras',
    'reference-guide',
  ];
  const withoutConsent = run(root, args, 1);
  assert.match(
    withoutConsent,
    /requires npm packages \(extra-fixture-package@\^1\.2\.3\)/,
  );
  assert.match(withoutConsent, /--yes/);
  assert.deepEqual(projectSnapshot(root), beforeInstall);

  const consent = run(root, [...args, '--yes']);
  assert.match(consent, /pnpm install/);
  assert.deepEqual(JSON.parse(read(root, 'package.json')).dependencies, {
    'extra-fixture-package': '^1.2.3',
  });
  assertSelection(root, ['reference-guide']);
});

test('reinstall updates the selected extra without inferring a sibling from a shared file', () => {
  const root = writeProjectConfig('extras-reinstall');
  install(root, ['--extras', 'first-builder']);
  assert.equal(read(root, first), 'first builder\n');
  detach(root);

  assert.doesNotMatch(
    install(root, [], 0, 'extras-upgrade'),
    /Optional extras:/,
  );
  assertSelection(root, ['first-builder']);
  assert.equal(read(root, first), 'updated first builder\n');
  assert.equal(config(root).system.checkout, 'extras-upgrade');
});

test('installs a system without extras as before and adopts its old lock on reinstall', () => {
  const root = writeProjectConfig('extras-historical-lock');
  install(root, [], 0, 'before-extras');
  assert.equal(read(root, first), 'first builder\n');
  assert.equal(read(root, guide), 'reference guide\n');
  assert.equal(read(root, guideDataSource), 'guide data\n');
  assert.equal(exists(root, guideData), false);
  assert.equal(exists(root, carousel), false);
  const original = lock(root);
  for (const path of [first, second, shared, guide, guideDataSource]) {
    assert.deepEqual(original.files[path].owners, ['directory:base']);
  }
  assert.deepEqual(original.files[cardTool].owners, ['component:card']);

  detach(root);
  install(root);
  assertSelection(root, all);
  assert.equal(read(root, guideData), 'guide data\n');
  assert.equal(exists(root, carousel), true);
  assert.equal(exists(root, frame), true);
  assert.equal(exists(root, linenModule), true);
});

test('drops an extra but keeps the shared helper while another selected extra owns it', () => {
  const root = writeProjectConfig('extras-drop-shared');
  install(root, ['--extras', 'tools']);
  const original = read(root, shared);
  put(root, shared, 'project edits to a shared helper\n');
  detach(root);

  install(root, ['--extras', 'first-builder']);
  assertSelection(root, ['first-builder']);
  assert.equal(read(root, shared), 'project edits to a shared helper\n');

  put(root, shared, original);
  detach(root);
  install(root, ['--extras', 'none']);
  assertSelection(root, []);
});

for (const checkout of ['extras', 'before-extras']) {
  test(`refuses to drop edited files from ${checkout} unless changes may be discarded`, () => {
    const root = writeProjectConfig(`extras-edited-drop-${checkout}`);
    const flags = checkout === 'extras' ? ['--extras', 'tools'] : [];
    install(root, flags, 0, checkout);
    put(root, first, '// first builder edited by the project\n');
    put(root, second, '// second builder edited by the project\n');
    detach(root);
    const beforeInstall = projectSnapshot(root);

    const refused = install(root, ['--extras', 'none'], 1);
    assert.match(refused, /Cannot remove extras with edited files/);
    assert.ok(refused.includes(first), refused);
    assert.ok(refused.includes(second), refused);
    assert.match(refused, /--discard-changes/);
    assert.deepEqual(projectSnapshot(root), beforeInstall);

    install(root, ['--extras', 'none', '--discard-changes']);
    assertSelection(root, []);
  });
}

function guidedInstall(
  root,
  { checkout = 'extras', flags = [], extrasPrompt = true } = {},
) {
  const { cli, environment, repository } = designFixtureContext();
  const down = '\u001b[B';
  const result = runPtyPrompt(
    [
      process.execPath,
      cli,
      'system',
      'install',
      '--variant',
      'none',
      '--skip-npm',
      ...flags,
    ],
    [
      ['Bring your own', `${down}${down}\r`],
      ['Repository URL or local path', `${repository}\r`],
      ['Checkout (branch, tag, or commit)', `${checkout}\r`],
      ['How much do you want to install?', '\r'],
      ['Which skin?', '\r'],
      ['Which colorways?', '\r'],
      ...(extrasPrompt ? [['Which extras?', `${down}\r`]] : []),
      ['Install now?', '\r'],
    ],
    { cwd: root, env: environment },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  return stripVTControlCharacters(result.stdout);
}

const needsPty = { skip: hasPty ? false : 'Requires python3 and a POSIX PTY' };

test(
  'guided install groups extras, accepts an empty choice, and preselects installed extras',
  needsPty,
  () => {
    const root = writeProjectConfig('extras-guided');
    const fresh = guidedInstall(root);
    assert.doesNotMatch(fresh, /Optional extras:/);
    assert.match(
      fresh,
      /Which colorways\?[\s\S]*Step 7 of 8[\s\S]*Which extras\?/,
    );
    assert.match(fresh, /Authoring tools/);
    assert.match(fresh, /Library guides/);
    assert.match(
      fresh,
      /Browse samples for the card\.|Preview a second builder\./,
    );
    assert.match(fresh, /Step 8 of 8[\s\S]*Extras\s+None/);
    assertSelection(root, []);

    detach(root);
    install(root, ['--extras', 'first-builder']);
    detach(root);
    const reinstalled = guidedInstall(root);
    assert.match(reinstalled, /Step 8 of 8[\s\S]*Extras\s+First Builder/);
    for (const path of [first, shared, cardTool]) {
      assert.equal(reinstalled.includes(path), false, reinstalled);
    }
    assertSelection(root, ['first-builder']);
  },
);

test(
  'guided install omits the extras step when selection is explicit or unavailable',
  needsPty,
  () => {
    const root = writeProjectConfig('extras-guided-explicit');
    const explicit = guidedInstall(root, {
      flags: ['--extras', 'second-builder'],
      extrasPrompt: false,
    });
    assert.doesNotMatch(explicit, /Which extras\?/);
    assert.match(explicit, /Step 7 of 7[\s\S]*Extras\s+Second Builder/);
    assertSelection(root, ['second-builder']);

    const legacy = writeProjectConfig('no-extras-guided');
    const unavailable = guidedInstall(legacy, {
      checkout: 'before-extras',
      extrasPrompt: false,
    });
    assert.doesNotMatch(unavailable, /Which extras\?/);
    assert.match(unavailable, /Step 7 of 7/);
    assert.equal(read(legacy, first), 'first builder\n');
  },
);
