import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import type { SimpleGit } from 'simple-git';

import CliError from '../../lib/CliError.js';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../../lib/constants.js';
import log from '../../lib/log.js';
import normalizeRepositoryUrl from '../cache/normalizeRepositoryUrl.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';
import type { DesignAsset, SkinItem } from '../system/variantDesign.js';
import {
  isExtraOwner,
  isLegacyExtraFile,
  matchesExtraAsset,
} from '../system/variantExtras.js';
import {
  getInstallItemOwners,
  skinModuleOwnerPrefix,
} from './planCachedInstall.js';
import mapLimit from '../mapLimit.js';
import { createComponentIdRewriter } from './rewriteComponentIds.js';

import {
  acquireInstallGuard,
  pendingSystemLock,
  stagePrefix,
  watchInstallSignals,
} from './installGuard.js';

const concurrency = 32;
const maxBufferedSize = 32 * 1024;
const lockName = 'emulsify.lock.json';

export type InstallLock = {
  repository: string;
  checkout: string;
  installedOwners: string[];
  files: Record<string, { sha256: string; owners: string[]; source?: string }>;
};

export type InstallItem = {
  source: string;
  destination: string;
  owner: string;
  kind?: 'directory' | 'file';
  excludeExtras?: DesignAsset[];
  skinModules?: {
    directory: string;
    skins: SkinItem[];
    only: boolean;
  };
};

export type InstallFileChange = {
  action: 'add' | 'replace' | 'keep' | 'restore' | 'skip' | 'delete';
  path: string;
  source?: string;
  migration?: { from: string; collision?: true; kind?: 'skin module' };
};

type ColorwayMigrationAsset = {
  destinationPath: string;
  legacyDestinationPath?: string;
  owner: string;
};

export type ProjectWrite = {
  path: string;
  contents: string;
  expectedContents?: string;
};

type InstallOptions = {
  projectRoot: string;
  repositoryRoot: string;
  repository: string;
  checkout: string;
  systemName: string;
  machineName: string;
  items: InstallItem[];
  installOwners?: string[];
  reconcileOwners?: string[];
  uninstallOwners?: string[];
  expectedLock?: InstallLock | null;
  refuseChanged?: boolean;
  protectUntrackedAt?: string[];
  preservePaths?: string[];
  dryRun?: boolean;
  discardChanges?: boolean;
  confirmDiscard?: (
    files: InstallFileChange[],
    signal: AbortSignal,
  ) => Promise<boolean>;
  projectWrites?: ProjectWrite[];
  /** Distinguish a system install from incremental component and design edits. */
  systemInstall?: boolean;
  colorwayMigration?: ColorwayMigrationAsset[];
  /** Reconcile all files made optional on system installation. */
  extraAssets?: DesignAsset[];
  /** Recognize historical ownership only for extras being added or removed. */
  adoptExtraAssets?: DesignAsset[];
};

type InstallResult = {
  files: InstallFileChange[];
  rewritten: number;
  rewriteFiles: string[];
  cancelled?: true;
};

type FileContent = {
  sha256: string;
  mode: number;
  bytes?: Buffer;
  copyFrom: string;
  copyRoot: string;
  originalHash?: string;
};

type IncomingFile = FileContent & {
  source: string;
  sourceKey: string;
  owners: Set<string>;
  rewritten: number;
  skinMove?: { legacy: string; owner: string; legacyOwner: string };
};

type Snapshot = {
  kind: 'file' | 'link' | 'directory' | 'special';
  signature: string;
  mode: number;
};

type Mutation = {
  path: string;
  before: Snapshot | undefined;
  content?: FileContent;
  staged?: string;
  renameFrom?: string;
};

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function pathKey(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

function isReservedPath(key: string): boolean {
  const first = key.split('/')[0].toLowerCase();
  return (
    first === lockName ||
    first === EMULSIFY_PROJECT_CONFIG_FILE ||
    first === '.git' ||
    first.startsWith(stagePrefix)
  );
}

async function lstatIfPresent(path: string): Promise<Stats | undefined> {
  try {
    return await fs.lstat(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/** Resolve from a trusted root without following links in its descendants. */
async function blockingParent(
  root: string,
  path: string,
): Promise<string | undefined> {
  safeResolveWithin(root, path, 'Install path');
  let parent = root;
  for (const name of relative(root, dirname(path)).split(sep).filter(Boolean)) {
    parent = join(parent, name);
    const stat = await lstatIfPresent(parent);
    if (!stat) return;
    if (!stat.isDirectory()) return parent;
  }
}

async function checkParents(root: string, path: string): Promise<void> {
  const parent = await blockingParent(root, path);
  if (parent) {
    throw new CliError(
      `Install path "${path}" is blocked by "${parent}", which is not a directory or is a symbolic link.`,
    );
  }
}

// Each phase gets a fresh cache. Siblings share the in-flight check (and
// creation, during writes) so none can race ahead of a parent or a symlink.
function parentCheck(
  root: string,
  create?: { created: string[]; signal: AbortSignal },
) {
  root = resolve(root);
  const checked = new Map<string, Promise<boolean>>();
  function directory(path: string): Promise<boolean> {
    if (path === root) return Promise.resolve(true);
    const pending = checked.get(path);
    if (pending) return pending;
    const check = directory(dirname(path)).then(async (present) => {
      if (!present) return false;
      let stat = await lstatIfPresent(path);
      if (!stat) {
        if (!create) return false;
        create.signal.throwIfAborted();
        try {
          await fs.mkdir(path);
          create.created.push(path);
          return true;
        } catch (error) {
          if (errorCode(error) !== 'EEXIST') throw error;
          stat = await fs.lstat(path);
        }
      }
      if (!stat.isDirectory()) {
        throw new CliError(
          `Install path is blocked by "${path}", which is not a directory or is a symbolic link.`,
        );
      }
      return true;
    });
    checked.set(path, check);
    return check;
  }

  return (path: string) => {
    const target = safeResolveWithin(root, path, 'Install path');
    // Windows accepts alternate casing of the root. Keep the recursion
    // anchored to its original spelling.
    return directory(
      dirname(
        process.platform === 'win32'
          ? join(root, relative(root, target))
          : target,
      ),
    );
  };
}

async function snapshot(
  root: string,
  path: string,
  parents?: ReturnType<typeof parentCheck>,
): Promise<Snapshot | undefined> {
  if (parents) {
    if (!(await parents(path))) return;
  } else await checkParents(root, path);
  const stat = await lstatIfPresent(path);
  if (!stat) return undefined;

  const mode = stat.mode & 0o777;
  if (stat.isFile())
    return { kind: 'file', signature: sha256(await fs.readFile(path)), mode };
  if (stat.isSymbolicLink()) {
    return { kind: 'link', signature: await fs.readlink(path), mode };
  }
  return {
    kind: stat.isDirectory() ? 'directory' : 'special',
    signature: '',
    mode,
  };
}

function sameSnapshot(
  left: Snapshot | undefined,
  right: Snapshot | undefined,
): boolean {
  return (
    left?.kind === right?.kind &&
    left?.signature === right?.signature &&
    left?.mode === right?.mode
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isNames(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((name: unknown) => typeof name === 'string' && name.length > 0)
  );
}

function isLockPath(path: string, projectRoot: string): boolean {
  try {
    return (
      !path.includes('\\') &&
      !isReservedPath(path) &&
      pathKey(
        projectRoot,
        safeResolveWithin(projectRoot, path, 'Lock file path'),
      ) === path
    );
  } catch {
    return false;
  }
}

function canonicalOwner(owner: string): string {
  if (owner === 'theme-shared') return 'colorway-shared';
  return owner.replace(/^theme:/, 'colorway:');
}

/** A malformed lock must never grant permission to remove project content. */
export async function readInstallLock(
  projectRoot: string,
): Promise<InstallLock | undefined> {
  const path = join(projectRoot, lockName);
  const stat = await lstatIfPresent(path);
  if (!stat) return undefined;

  try {
    if (!stat.isFile()) throw new Error('expected a regular file');
    const value: unknown = JSON.parse(await fs.readFile(path, 'utf8'));
    if (
      !isRecord(value) ||
      typeof value.repository !== 'string' ||
      typeof value.checkout !== 'string' ||
      !isNames(value.installedOwners) ||
      !isRecord(value.files)
    ) {
      throw new Error(
        'expected repository, checkout, installedOwners, and files',
      );
    }
    for (const [key, entry] of Object.entries(value.files)) {
      if (
        !isLockPath(key, projectRoot) ||
        !isRecord(entry) ||
        typeof entry.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(entry.sha256) ||
        !isNames(entry.owners) ||
        (entry.source !== undefined && typeof entry.source !== 'string')
      ) {
        throw new Error(`invalid file record for "${key}"`);
      }
    }
    const lock = value as InstallLock;
    return {
      ...lock,
      installedOwners: lock.installedOwners.map(canonicalOwner),
      files: Object.fromEntries(
        Object.entries(lock.files).map(([key, entry]) => [
          key,
          { ...entry, owners: entry.owners.map(canonicalOwner) },
        ]),
      ),
    };
  } catch (error) {
    throw new CliError(
      `Invalid install lock at "${path}": ${(error as Error).message}`,
    );
  }
}

function serializeLock(lock: InstallLock): string {
  const files = Object.fromEntries(
    Object.keys(lock.files)
      .sort()
      .map((path) => {
        const { sha256, owners, source } = lock.files[path];
        return [path, { sha256, owners: [...new Set(owners)].sort(), source }];
      }),
  );
  return (
    JSON.stringify(
      {
        repository: lock.repository,
        checkout: lock.checkout,
        installedOwners: [...new Set(lock.installedOwners)].sort(),
        files,
      },
      null,
      2,
    ) + '\n'
  );
}

const starterMetadata = new Set([
  EMULSIFY_PROJECT_CONFIG_FILE,
  lockName,
  'package.json',
  'package-lock.json',
]);

/** Record the post-hook starter files without claiming any system assets. */
export async function writeStarterLock(
  projectRoot: string,
  repository: string,
  checkout: string,
  git: SimpleGit,
): Promise<void> {
  const root = resolve(projectRoot);
  const lockPath = join(root, lockName);
  if (await lstatIfPresent(lockPath)) return;

  // A hook can leave both the old name in the index and a new, untracked file.
  const paths = await git.raw([
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '--exclude=node_modules/',
    '-z',
  ]);
  const files = new Map<string, InstallLock['files'][string]>();
  for (const key of paths.split('\0')) {
    if (
      !key ||
      key.split('/').includes('node_modules') ||
      starterMetadata.has(basename(key)) ||
      !isLockPath(key, root)
    ) {
      continue;
    }

    const path = join(root, key);
    if (await blockingParent(root, path)) continue;
    if (!(await lstatIfPresent(path))?.isFile()) continue;
    files.set(key, { sha256: sha256(await fs.readFile(path)), owners: [] });
  }

  const contents = serializeLock({
    repository,
    checkout,
    installedOwners: [],
    files: Object.fromEntries(files),
  });
  await fs.writeFile(lockPath, contents, { flag: 'wx' });
}

async function visitFiles(
  path: string,
  visit: (file: string) => Promise<void>,
  entry?: Pick<Stats, 'isDirectory'>,
): Promise<void> {
  const stat = entry ?? (await lstatIfPresent(path));
  if (!stat) return;
  if (!stat.isDirectory()) return visit(path);
  const children = await fs.readdir(path, { withFileTypes: true });
  children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const child of children) {
    await visitFiles(join(path, child.name), visit, child);
  }
}

function installFileScope(
  item: InstallItem,
  source: string,
  projectRoot: string,
): { owner: string; skinMove?: IncomingFile['skinMove'] } | undefined {
  const modules = item.skinModules;
  if (!modules) return { owner: item.owner };
  const parts = relative(item.source, source).split(sep);
  const index = parts.indexOf(modules.directory);
  // A parent component copies its descendants too. Scope a nested module to
  // its skin even when the parent reaches it before the child component.
  if (index === -1) {
    return modules.only ? undefined : { owner: item.owner };
  }
  const skin = modules.skins.find(({ name }) => name === parts[index + 1]);
  if (!skin || parts.length <= index + 2) return undefined;

  const owner = skinModuleOwnerPrefix(skin.name) + item.owner;
  const packagePath = safeResolveWithin(
    projectRoot,
    skin.destinationPath,
    'Skin package',
  );
  if (dirname(packagePath) === projectRoot) return { owner };
  const slotDirectory = join(item.destination, ...parts.slice(0, index));
  // Package modules mirror a slot's path relative to the source root.
  const fromSourceRoot = relative(dirname(dirname(packagePath)), slotDirectory);
  if (
    fromSourceRoot === '..' ||
    fromSourceRoot.startsWith(`..${sep}`) ||
    isAbsolute(fromSourceRoot)
  ) {
    return { owner };
  }
  const legacy = pathKey(
    projectRoot,
    join(packagePath, fromSourceRoot, ...parts.slice(index + 2)),
  );
  return {
    owner,
    ...(isLockPath(legacy, projectRoot) && {
      skinMove: { legacy, owner, legacyOwner: `skin:${skin.name}` },
    }),
  };
}

type SourceFile = {
  source: string;
  sourceKey: string;
  key: string;
  owner: string;
  skinMove?: IncomingFile['skinMove'];
};

async function listSources(
  { items, repositoryRoot, projectRoot }: InstallOptions,
  signal: AbortSignal,
) {
  const parents = parentCheck(repositoryRoot);
  const groups = await mapLimit(
    items,
    concurrency,
    async (item) => {
      const files: SourceFile[] = [];
      await parents(item.source);
      if (
        pathKey(repositoryRoot, item.source).split('/')[0].toLowerCase() ===
        '.git'
      ) {
        throw new CliError(
          `Cannot install files from Git metadata "${item.source}".`,
        );
      }
      const stat = await lstatIfPresent(item.source);
      if (!stat) {
        throw new CliError(
          `Cannot find cached install source "${item.source}".`,
        );
      }
      if (
        (item.kind === 'directory' && !stat.isDirectory()) ||
        (item.kind === 'file' && !stat.isFile() && !stat.isSymbolicLink())
      ) {
        throw new CliError(
          `Expected cached install source "${item.source}" to be a ${item.kind}.`,
        );
      }

      const destination = safeResolveWithin(
        projectRoot,
        item.destination,
        'Install destination',
      );
      await visitFiles(
        item.source,
        async (source) => {
          signal.throwIfAborted();
          const scope = installFileScope(item, source, projectRoot);
          if (!scope) return;
          const { owner, skinMove } = scope;
          const target = safeResolveWithin(
            projectRoot,
            join(destination, relative(item.source, source)),
            'Install destination',
          );
          const key = pathKey(projectRoot, target);
          const sourceKey = pathKey(repositoryRoot, source);
          if (
            item.excludeExtras?.some((asset) =>
              matchesExtraAsset(asset, key, sourceKey),
            )
          )
            return;
          if (isReservedPath(key)) {
            throw new CliError(
              `The system cannot install files at reserved project path "${key}".`,
            );
          }
          if (key.includes('\\')) {
            throw new CliError(
              `The install path "${key}" must use forward slashes.`,
            );
          }

          files.push({ source, sourceKey, key, owner, skinMove });
        },
        stat,
      );
      return files;
    },
    signal,
  );
  return groups.flat();
}

async function stageContent(
  input: FileContent,
  staged: string,
  target: string,
  rewrite: ReturnType<typeof createComponentIdRewriter>,
  signal: AbortSignal,
) {
  const { bytes, mode, copyFrom, copyRoot } = input;
  signal.throwIfAborted();
  if (bytes) {
    await fs.writeFile(staged, bytes, { mode, flag: 'wx' });
    if (mode & process.umask()) await fs.chmod(staged, mode);
    return;
  }

  // A large file may have changed after planning, e.g. during confirmation.
  await checkParents(copyRoot, copyFrom);
  const stat = await fs.lstat(copyFrom);
  const changed = () =>
    new CliError(
      `"${copyFrom}" changed while preparing the install. Retry the command.`,
    );
  if (!stat.isFile() || (stat.mode & 0o777) !== mode) throw changed();
  signal.throwIfAborted();
  await fs.copyFile(copyFrom, staged);
  const copied = await fs.readFile(staged);
  if (sha256(copied) !== (input.originalHash ?? input.sha256)) throw changed();
  if (input.originalHash) {
    const output = rewrite(target, copied);
    if (sha256(output.bytes) !== input.sha256) throw changed();
    signal.throwIfAborted();
    if (!(mode & 0o200)) await fs.chmod(staged, mode | 0o200);
    await fs.writeFile(staged, output.bytes);
  }
  await fs.chmod(staged, mode);
}

async function readFiles(
  options: InstallOptions,
  signal: AbortSignal,
): Promise<Map<string, IncomingFile>> {
  const { repositoryRoot, systemName, machineName } = options;
  const rewrite = createComponentIdRewriter(systemName, machineName);
  const sources = await listSources(options, signal);
  // Discovery and reading are separate passes. Recheck the parents before
  // opening files in case a cached directory was replaced by a link.
  const parents = parentCheck(repositoryRoot);
  const incoming = new Map<string, IncomingFile>();
  // Overlapping directories and shared assets can select a file more than once.
  const groups = Map.groupBy(sources, (file) => file.source);
  let realRepositoryRoot: Promise<string> | undefined;
  await mapLimit(
    [...groups.values()],
    concurrency,
    async (group) => {
      const { source, sourceKey } = group[0];
      if (!(await parents(source))) {
        throw new CliError(`Cannot find cached install source "${source}".`);
      }
      let copyFrom = source;
      let copyRoot = repositoryRoot;
      let sourceStat = await fs.lstat(source);
      if (sourceStat.isSymbolicLink()) {
        copyRoot = await (realRepositoryRoot ??= fs.realpath(repositoryRoot));
        copyFrom = safeResolveWithin(
          copyRoot,
          await fs.realpath(source),
          'System file link target',
        );
        if (
          pathKey(copyRoot, copyFrom).split('/')[0].toLowerCase() === '.git'
        ) {
          throw new CliError(
            `Cannot install files from Git metadata "${copyFrom}".`,
          );
        }
        sourceStat = await fs.lstat(copyFrom);
      }
      if (!sourceStat.isFile()) {
        throw new CliError(
          `Cannot install "${source}": system files must be regular files inside the repository.`,
        );
      }
      signal.throwIfAborted();
      const original = await fs.readFile(copyFrom);
      for (const { key, owner, skinMove } of group) {
        const earlier = incoming.get(key);
        if (earlier) {
          if (earlier.sourceKey !== sourceKey) {
            throw new CliError(
              `The system supplies different files at "${key}": "${earlier.source}" and "${source}".`,
            );
          }
          earlier.owners.add(owner);
          earlier.skinMove ??= skinMove;
          continue;
        }

        const { bytes, count } = rewrite(key, original);
        const buffered = bytes.length <= maxBufferedSize;
        const input = {
          source,
          sourceKey,
          copyRoot,
          copyFrom,
          mode: sourceStat.mode & 0o777,
          bytes: buffered ? bytes : undefined,
          originalHash: !buffered && count ? sha256(original) : undefined,
          sha256: sha256(bytes),
          owners: new Set([owner]),
          rewritten: count,
          skinMove,
        };
        incoming.set(key, input);
      }
    },
    signal,
  );
  // Keep manifest order for migrations even when reads complete out of order.
  return new Map(sources.map(({ key }) => [key, incoming.get(key)!]));
}

type FileMove = {
  path: string;
  legacy: string;
  owner?: string;
  legacyOwner?: string;
};

async function findColorwayMoves(
  root: string,
  assets: ColorwayMigrationAsset[],
  existing: ReadonlyMap<string, InstallLock['files'][string]>,
): Promise<FileMove[]> {
  const key = (path: string) =>
    pathKey(root, safeResolveWithin(root, path, 'Colorway migration path'));
  const declared = new Set(
    assets.map(({ destinationPath }) => key(destinationPath)),
  );
  const managed = new Map<string, FileMove>();
  const legacyPaths = new Set<string>();
  const layouts = new Map<
    string,
    { from: string; to: string; suffix: string }
  >();

  for (const { destinationPath, legacyDestinationPath, owner } of assets) {
    if (!legacyDestinationPath) continue;
    const path = key(destinationPath);
    const legacy = key(legacyDestinationPath);
    if (
      !isLockPath(path, root) ||
      !isLockPath(legacy, root) ||
      path.toLowerCase() === legacy.toLowerCase() ||
      declared.has(legacy) ||
      legacyPaths.has(legacy) ||
      managed.has(path)
    ) {
      throw new CliError(
        `Conflicting colorway migration paths "${legacy}" and "${path}".`,
      );
    }
    managed.set(path, { path, legacy, owner });
    legacyPaths.add(legacy);

    // Only named, same-suffix sibling files identify custom colorway mappings.
    if (!owner.startsWith('colorway:')) continue;
    const name = owner.slice('colorway:'.length);
    const filename = basename(path);
    if (!filename.startsWith(`${name}.`) || basename(legacy) !== filename)
      continue;
    const from = dirname(legacy);
    const to = dirname(path);
    if (from === to) continue;
    const suffix = filename.slice(name.length);
    layouts.set(JSON.stringify([from, to, suffix]), { from, to, suffix });
  }

  const custom = new Map<string, FileMove>();
  const customSources = new Map<string, string>();
  for (const { from, to, suffix } of layouts.values()) {
    const folder = resolve(root, from);
    await checkParents(root, join(folder, 'colorway-file'));
    if (!(await lstatIfPresent(folder))?.isDirectory()) continue;
    for (const file of await fs.readdir(folder, { withFileTypes: true })) {
      if (
        !file.isFile() ||
        file.name.startsWith('.') ||
        !file.name.endsWith(suffix)
      )
        continue;
      const legacy = key(join(from, file.name));
      if (
        legacyPaths.has(legacy) ||
        declared.has(legacy) ||
        existing.has(legacy)
      )
        continue;
      const path = key(join(to, file.name));
      if (declared.has(path) || legacyPaths.has(path)) continue;
      if (
        (custom.has(path) && custom.get(path)?.legacy !== legacy) ||
        (customSources.has(legacy) && customSources.get(legacy) !== path)
      ) {
        throw new CliError(
          `Conflicting custom colorway migration paths "${legacy}" and "${path}".`,
        );
      }
      custom.set(path, { path, legacy });
      customSources.set(legacy, path);
    }
  }
  return [...managed.values(), ...custom.values()];
}

/** Pair a retired spelling with exactly one incoming spelling. */
function caseChanges(
  existing: Map<string, unknown>,
  incoming: Map<string, unknown>,
) {
  const previous = new Map<string, string>();
  const changes = new Map<string, string>();
  for (const path of existing.keys()) {
    if (incoming.has(path)) continue;
    const key = path.toLowerCase();
    previous.set(key, previous.has(key) ? '' : path);
  }
  for (const path of incoming.keys()) {
    if (existing.has(path)) continue;
    const key = path.toLowerCase();
    const from = previous.get(key);
    if (from === undefined) continue;
    if (!from || changes.has(from)) {
      throw new CliError(
        `Ambiguous change of case for "${path}". Check the system's file names.`,
      );
    }
    changes.set(from, path);
  }
  return changes;
}

// On a case-insensitive volume both spellings resolve to the same entry.
// Never rename over a separate file, even if the contents happen to match.
async function needsRename(root: string, from: string, to: string) {
  await checkParents(root, to);
  const target = await lstatIfPresent(to);
  if (!target) return true;
  const source = await fs.lstat(from);
  if (source.dev === target.dev && source.ino === target.ino) {
    const names = await fs.readdir(dirname(to));
    if (!names.includes(basename(to))) return true;
    // A killed installer may already have moved the file.
    if (!names.includes(basename(from)) || from === to) return false;
  }
  throw new CliError(
    `Cannot rename "${from}" to "${to}": the destination already exists.`,
  );
}

// On case-sensitive volumes, the write phase creates new directories and we
// move only managed files. Where the directories alias, correct their spelling
// once, before renaming the files they contain.
async function planParentRenames(
  root: string,
  from: string,
  to: string,
  renames: Map<string, Mutation>,
) {
  const parts = from.split('/');
  const target = to.split('/');
  for (let i = 0; i < target.length - 1; i++) {
    if (parts[i] === target[i]) continue;
    const original = join(root, ...parts.slice(0, i + 1));
    const path = join(root, ...target.slice(0, i + 1));
    const stat = await lstatIfPresent(path);
    if (!stat || !stat.isDirectory()) break;
    const source = await fs.lstat(original);
    if (stat.dev !== source.dev || stat.ino !== source.ino) break;
    if (!renames.has(path) && (await needsRename(root, original, path))) {
      renames.set(path, {
        path,
        renameFrom: original,
        before: await snapshot(root, original),
      });
    }
    parts[i] = target[i];
  }
  return join(root, ...parts);
}

async function planMerge(
  options: InstallOptions,
  incoming: Map<string, IncomingFile>,
  previous: InstallLock | undefined,
  signal: AbortSignal,
) {
  const { projectRoot, repository, checkout } = options;
  const parents = parentCheck(projectRoot);
  const sameSystem =
    previous !== undefined &&
    normalizeRepositoryUrl(previous.repository) ===
      normalizeRepositoryUrl(repository);
  const installed = new Set([
    ...options.items.flatMap(getInstallItemOwners),
    ...(options.installOwners ?? []),
  ]);
  const uninstalled = new Set(options.uninstallOwners);
  const preservePaths = (options.preservePaths ?? []).map((path) =>
    pathKey(
      projectRoot,
      safeResolveWithin(projectRoot, path, 'Preserved asset path'),
    ),
  );
  const shouldPreserve = (path: string) =>
    preservePaths.some(
      (preserved) => path === preserved || path.startsWith(preserved + '/'),
    );
  const reconciled = new Set([
    ...installed,
    ...(options.reconcileOwners ?? []),
    ...uninstalled,
  ]);
  const owners = new Set([
    ...(sameSystem ? previous.installedOwners : []),
    ...installed,
  ]);
  for (const owner of uninstalled) owners.delete(owner);

  const existing = new Map(Object.entries(previous?.files ?? {}));
  const next = new Map(existing);
  const candidates = new Set(incoming.keys());
  const legacyExtraPaths = new Set<string>();
  for (const [key, entry] of existing) {
    if (!sameSystem) {
      // A prior system's hashes can still protect local edits, but its scopes
      // don't control the newly selected system.
      next.set(key, { ...entry, owners: [] });
    } else {
      // An incremental command may touch a file installed by an older system
      // as part of a component or directory. Keep its hash and every other
      // extra's claim on it, without reconciling unrelated extras.
      if (
        options.adoptExtraAssets &&
        entry.owners.some((owner) => !isExtraOwner(owner))
      ) {
        const claims = options.adoptExtraAssets
          .filter((asset) => matchesExtraAsset(asset, key, entry.source))
          .map(({ owner }) => owner);
        if (claims.some((owner) => reconciled.has(owner))) {
          existing.set(key, { ...entry, owners: claims });
          candidates.add(key);
        }
      }
      // Reconcile files that became optional even if their enclosing component
      // is outside this install's scope.
      if (
        options.extraAssets &&
        isLegacyExtraFile(options.extraAssets, key, entry)
      ) {
        legacyExtraPaths.add(key);
      }
      if (
        legacyExtraPaths.has(key) ||
        entry.owners.some((owner) => reconciled.has(owner))
      ) {
        candidates.add(key);
      }
    }
  }

  const files: InstallFileChange[] = [];
  const conflicts: (InstallFileChange & {
    mutation: Mutation;
    entry?: InstallLock['files'][string];
    input?: IncomingFile;
  })[] = [];
  const mutations: Mutation[] = [];
  const editedExtraRemovals: string[] = [];
  const refusal = new Set<string>();
  const migrationDeletes: Mutation[] = [];
  let rewritten = 0;
  const rewriteFiles: string[] = [];

  function recordRewrites(path: string, input: IncomingFile) {
    if (!input.rewritten) return;
    rewritten += input.rewritten;
    rewriteFiles.push(path);
  }

  if (sameSystem) {
    const moves = options.colorwayMigration?.length
      ? await findColorwayMoves(
          projectRoot,
          options.colorwayMigration,
          existing,
        )
      : [];
    for (const [path, { skinMove }] of incoming) {
      if (skinMove && path !== skinMove.legacy)
        moves.push({ path, ...skinMove });
    }
    for (const { path, legacy, owner, legacyOwner } of moves) {
      signal.throwIfAborted();
      const input = incoming.get(path);
      if (owner && !input?.owners.has(owner)) continue;
      const entry = existing.get(legacy);
      const kind = legacyOwner ? ('skin module' as const) : undefined;
      const legacyTarget = resolve(projectRoot, legacy);
      const target = resolve(projectRoot, path);
      const before = await snapshot(projectRoot, legacyTarget, parents);
      const destination = await snapshot(projectRoot, target, parents);
      const owned =
        entry &&
        owner &&
        entry.owners.includes(legacyOwner ?? owner) &&
        entry.owners.every(
          (fileOwner) =>
            fileOwner === legacyOwner || input?.owners.has(fileOwner),
        );
      const hasConflictingDestination =
        destination &&
        (before ||
          (owned &&
            !existing.has(path) &&
            (destination.kind !== 'file' ||
              destination.signature !== input?.sha256)));

      // A collision must not be resolved by --discard-changes. Until the user
      // resolves it, leave both paths and their independent lock records alone.
      if (
        hasConflictingDestination ||
        (before &&
          (existing.has(path) ||
            before.kind !== 'file' ||
            (legacyOwner && !owned) ||
            (entry && !owned) ||
            (!owner && input) ||
            incoming.has(legacy)))
      ) {
        candidates.delete(legacy);
        candidates.delete(path);
        files.push({
          action: 'keep',
          path,
          source: input?.source,
          migration: { from: legacy, collision: true, kind },
        });
        continue;
      }

      if (!before) {
        if (owned && !destination && !existing.has(path)) {
          existing.set(path, entry);
          next.delete(legacy);
          candidates.delete(legacy);
        }
        continue;
      }

      next.delete(legacy);
      candidates.delete(legacy);
      migrationDeletes.push({ path: legacyTarget, before });
      const migration = { from: legacy, kind };
      const unchanged =
        input &&
        (before.signature === input.sha256 ||
          before.signature === entry?.sha256);
      if (unchanged) {
        mutations.push({
          path: target,
          before: undefined,
          content: input,
        });
        next.set(path, {
          sha256: input.sha256,
          owners: [...input.owners],
          source: input.sourceKey,
        });
        recordRewrites(path, input);
        files.push({ action: 'replace', path, migration });
      } else {
        mutations.push({
          path: target,
          before: undefined,
          content: {
            copyFrom: legacyTarget,
            copyRoot: projectRoot,
            mode: before.mode,
            sha256: before.signature,
          },
        });
        if (owned && input) {
          next.set(path, {
            ...entry,
            owners: [...input.owners],
            source: input.sourceKey,
          });
        }
        files.push({
          action: input ? 'keep' : 'replace',
          path,
          source: input?.source,
          migration,
        });
      }
      candidates.delete(path);
      files.push({ action: 'delete', path: legacy });
    }
  }

  // Resolve case changes before the deletion pass, regardless of sort order.
  const renamed = new Map<string, Snapshot>();
  const parentRenames = new Map<string, Mutation>();
  for (const [from, path] of caseChanges(existing, incoming)) {
    signal.throwIfAborted();
    if (!candidates.has(path) || !next.has(from)) continue;
    const entry = existing.get(from)!;
    const source = incoming.get(path)!.sourceKey;
    existing.set(
      path,
      entry.source?.toLowerCase() === source.toLowerCase()
        ? { ...entry, source }
        : entry,
    );
    next.delete(from);
    candidates.delete(from);
    const original = resolve(projectRoot, from);
    const target = resolve(projectRoot, path);
    const before = await snapshot(projectRoot, original, parents);
    if (!before) continue;
    if (before.kind !== 'file') {
      throw new CliError(`Cannot rename "${from}": expected a regular file.`);
    }
    const renameFrom = await planParentRenames(
      projectRoot,
      from,
      path,
      parentRenames,
    );
    if (
      renameFrom !== target &&
      (await needsRename(projectRoot, renameFrom, target))
    ) {
      mutations.push({ path: target, renameFrom, before });
      renamed.set(path, before);
    }
  }
  mutations.unshift(...parentRenames.values());

  const paths = [...candidates].sort();
  const snapshots = await mapLimit(
    paths,
    concurrency,
    async (path) => {
      if (!incoming.has(path)) return;
      return (
        renamed.get(path) ??
        snapshot(projectRoot, resolve(projectRoot, path), parents)
      );
    },
    signal,
  );
  for (const [index, path] of paths.entries()) {
    signal.throwIfAborted();
    const input = incoming.get(path);
    const entry = existing.get(path);
    const legacyExtra = legacyExtraPaths.has(path);
    const retained = (sameSystem ? (entry?.owners ?? []) : []).filter(
      (owner) =>
        !reconciled.has(owner) && (!legacyExtra || isExtraOwner(owner)),
    );
    const fileOwners = [...new Set([...retained, ...(input?.owners ?? [])])];
    const target = safeResolveWithin(projectRoot, path, 'Install destination');
    const removingExtra =
      !input &&
      sameSystem &&
      entry &&
      entry.owners.some(
        (owner) => isExtraOwner(owner) && uninstalled.has(owner),
      );
    if (!input && (retained.length || shouldPreserve(path))) {
      // A shared helper stays installed, but an edit still blocks extra remove.
      if (options.refuseChanged && removingExtra) {
        const current = await snapshot(projectRoot, target, parents);
        if (
          current &&
          (current.kind !== 'file' || current.signature !== entry.sha256)
        )
          refusal.add(path);
      }
      if (entry) next.set(path, { ...entry, owners: retained });
      continue;
    }

    if (input && retained.length && entry?.source !== input.sourceKey) {
      throw new CliError(
        `Cannot install "${path}" from "${input.source}": ${retained.join(', ')} already use a different system file at that destination.`,
      );
    }

    const current = input
      ? snapshots[index]
      : await snapshot(projectRoot, target, parents);
    const currentHash =
      current?.kind === 'file' ? current.signature : undefined;
    // A previous install may have landed this file before it committed the lock.
    const changed =
      !!current &&
      (currentHash === undefined ||
        (currentHash !== input?.sha256 && currentHash !== entry?.sha256));
    const from = input?.source;
    const mutation = { path: target, before: current, content: input };
    const updated = input && {
      sha256: input.sha256,
      owners: fileOwners,
      source: input.sourceKey,
    };

    if (changed) {
      if (removingExtra || (!input && legacyExtra)) {
        editedExtraRemovals.push(path);
      }
      const keep = { action: 'keep' as const, path, source: from };
      conflicts.push({ ...keep, mutation, entry: updated, input });
      files.push(keep);
      if (entry) {
        // Keep the last installed hash and keep upstream-deleted files in
        // scope so a later explicit discard can still find them.
        next.set(path, { ...entry, owners: input ? fileOwners : entry.owners });
      }
      continue;
    }

    if (!input) {
      next.delete(path);
      if (current) {
        files.push({ action: 'delete', path });
        mutations.push(mutation);
      }
      continue;
    }

    next.set(path, updated!);
    const action =
      currentHash === input.sha256
        ? 'skip'
        : current
          ? 'replace'
          : entry
            ? 'restore'
            : 'add';
    files.push({
      action: action === 'skip' && renamed.has(path) ? 'replace' : action,
      path,
      source: from,
    });
    if (action !== 'skip') {
      mutations.push(mutation);
      recordRewrites(path, input);
    }
  }

  for (const { path } of conflicts) refusal.add(path);
  for (const path of options.protectUntrackedAt ?? []) {
    if (shouldPreserve(pathKey(projectRoot, path))) continue;
    await parents(path);
    await visitFiles(path, async (file) => {
      const key = pathKey(projectRoot, file);
      if (shouldPreserve(key)) return;
      const entry = existing.get(key);
      if (!entry || !entry.owners.some((owner) => reconciled.has(owner))) {
        if (!entry || entry.owners.length === 0) refusal.add(key);
      }
    });
  }
  if (options.refuseChanged && refusal.size > 0) {
    throw new CliError(
      `Cannot remove files changed or created by the project:\n${[...refusal]
        .sort()
        .map((file) => `  - ${file}`)
        .join('\n')}`,
    );
  }

  if (editedExtraRemovals.length && !options.discardChanges) {
    throw new CliError(
      `Cannot remove extras with edited files. Review these files or retry with --discard-changes:\n${editedExtraRemovals.map((path) => `  - ${path}`).join('\n')}`,
    );
  }

  if (options.discardChanges && conflicts.length) {
    signal.throwIfAborted();
    if (
      !options.dryRun &&
      options.confirmDiscard &&
      !(await options.confirmDiscard(
        conflicts.map(({ path, source }) => ({ action: 'keep', path, source })),
        signal,
      ))
    ) {
      return {
        cancelled: true as const,
        files,
        rewritten: 0,
        rewriteFiles: [],
      };
    }
    for (const { path, source, mutation, entry, input } of conflicts) {
      if (
        mutation.before?.kind === 'directory' ||
        mutation.before?.kind === 'special'
      ) {
        throw new CliError(
          `Cannot discard the non-file at "${path}". Move it before retrying.`,
        );
      }
      const result = files.find((file) => file.path === path)!;
      result.action = input ? 'replace' : 'delete';
      result.source = source;
      mutations.push(mutation);
      if (entry && input) {
        next.set(path, entry);
        recordRewrites(path, input);
      } else {
        next.delete(path);
      }
    }
  }

  return {
    files,
    rewritten,
    rewriteFiles,
    mutations: [...mutations, ...migrationDeletes],
    lock: {
      repository,
      checkout,
      installedOwners: [...owners],
      files: Object.fromEntries(next),
    },
  };
}

async function writeMetadata(
  root: string,
  directory: string,
  index: number,
  { path, contents, expectedContents }: ProjectWrite,
): Promise<Mutation | undefined> {
  const before = await snapshot(root, path);
  if (before && before.kind !== 'file') {
    throw new CliError(`Cannot write "${path}": expected a regular file.`);
  }
  if (
    expectedContents !== undefined &&
    before?.signature !== sha256(expectedContents)
  ) {
    throw new CliError(
      `"${path}" changed while preparing the install. Retry the command.`,
    );
  }
  if (before?.signature === sha256(contents)) return undefined;

  const staged = join(directory, `metadata-${index}`);
  await fs.writeFile(
    staged,
    contents,
    before ? { mode: before.mode } : undefined,
  );
  if (before) await fs.chmod(staged, before.mode);
  return { path, before, staged };
}

async function applyMutations(
  root: string,
  staging: string,
  mutations: Mutation[],
  signal: AbortSignal,
  beforeMetadata: () => Promise<Mutation[]>,
  onRollbackFailure: () => void,
): Promise<void> {
  const created: string[] = [];
  const parents = parentCheck(root, { created, signal });
  let backupId = 0;
  const applied: {
    path: string;
    backup?: string;
    renameFrom?: string;
    after: Snapshot | undefined;
  }[] = [];

  async function apply({
    path,
    before,
    content,
    staged,
    renameFrom,
  }: Mutation): Promise<void> {
    signal.throwIfAborted();
    const current = renameFrom
      ? await snapshot(root, renameFrom)
      : await snapshot(root, path, parents);
    if (!sameSnapshot(current, before)) {
      throw new CliError(
        `"${path}" changed while preparing the install. Retry the command.`,
      );
    }
    if (renameFrom) {
      await parents(path);
      if (!(await needsRename(root, renameFrom, path))) return;
      signal.throwIfAborted();
      await fs.rename(renameFrom, path);
      applied.push({ path, renameFrom, after: before });
      return;
    }
    const backup = before ? join(staging, `backup-${backupId++}`) : undefined;
    const record: (typeof applied)[number] = { path, backup, after: undefined };
    if (backup && before?.kind === 'link') {
      // A symlink may have any target. Save the link itself, never its target.
      signal.throwIfAborted();
      await fs.rename(path, backup);
      applied.push(record);
    } else if (backup) {
      await fs.copyFile(path, backup);
      await fs.chmod(backup, before!.mode);
    }

    const after: Snapshot | undefined = content
      ? { kind: 'file', signature: content.sha256, mode: content.mode }
      : staged
        ? await snapshot(staging, staged)
        : undefined;
    signal.throwIfAborted();
    if (staged) {
      await fs.rename(staged, path);
    } else if (before?.kind !== 'link') {
      await fs.unlink(path);
    }
    record.after = after;
    if (before?.kind !== 'link') applied.push(record);
  }

  try {
    // A directory can change case before its children. Complete the renames
    // in order before any writes to their destinations.
    for (const mutation of mutations) {
      if (mutation.renameFrom) await apply(mutation);
    }
    const writes = mutations.filter((mutation) => mutation.staged);
    const deletes = mutations.filter(
      (mutation) => !mutation.staged && !mutation.renameFrom,
    );
    // Distinct names may alias on disk. Preserve sequential snapshot checks
    // in that rare case, and never delete migration sources before their copies.
    const names = new Set(
      writes.map(({ path }) => path.normalize('NFC').toLowerCase()),
    );
    await mapLimit(
      writes,
      names.size === writes.length ? concurrency : 1,
      apply,
      signal,
    );
    await mapLimit(deletes, concurrency, apply, signal);
    signal.throwIfAborted();
    const metadata = await beforeMetadata();
    for (const mutation of metadata) await apply(mutation);
    // An unchanged lock needs no rename. Otherwise its rename commits the install.
    if (!metadata.some(({ path }) => path === join(root, lockName)))
      signal.throwIfAborted();
  } catch (error) {
    const failures: string[] = [];
    for (const { path, backup, renameFrom, after } of applied.reverse()) {
      try {
        if (!sameSnapshot(await snapshot(root, path), after)) {
          throw new Error('the file changed after the CLI wrote it');
        }
        if (renameFrom) {
          if (await needsRename(root, path, renameFrom))
            await fs.rename(path, renameFrom);
        } else if (backup) await fs.rename(backup, path);
        else await fs.unlink(path);
      } catch (restoreError) {
        failures.push(`"${path}": ${(restoreError as Error).message}`);
      }
    }
    for (const path of created.reverse()) {
      try {
        await fs.rmdir(path);
      } catch (restoreError) {
        failures.push(`"${path}": ${(restoreError as Error).message}`);
      }
    }
    if (failures.length) {
      onRollbackFailure();
      throw new CliError(
        `${(error as Error).message}\nAutomatic rollback could not restore ${failures.join('; ')}. Backups are in "${staging}".`,
      );
    }
    throw error;
  }
}

async function pruneEmptyDirectories(
  root: string,
  mutations: Mutation[],
): Promise<void> {
  const directories = new Set<string>();
  for (const { path, staged, renameFrom } of mutations) {
    if (staged) continue;
    for (
      let directory = dirname(renameFrom ?? path);
      directory !== root;
      directory = dirname(directory)
    ) {
      directories.add(directory);
    }
  }
  for (const path of [...directories].sort((a, b) => b.length - a.length)) {
    try {
      await fs.rmdir(path);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(errorCode(error) ?? '')) {
        log(
          'warn',
          `Could not clean up empty install directory "${path}": ${(error as Error).message}`,
        );
      }
    }
  }
}

export async function runInstallTransaction(
  options: InstallOptions,
): Promise<InstallResult> {
  const root = resolve(options.projectRoot);
  const lockPath = join(root, lockName);
  const { signal, dispose } = watchInstallSignals();
  let guard: Awaited<ReturnType<typeof acquireInstallGuard>> | undefined;
  let staging: string | undefined;
  let keepBackups = false;
  let committed = false;
  let failed = false;

  try {
    if (!options.dryRun) guard = await acquireInstallGuard(root);
    signal.throwIfAborted();
    const lockBefore = await snapshot(root, lockPath);
    const previous = await readInstallLock(root);
    const previousContents = previous ? serializeLock(previous) : undefined;
    if (
      options.expectedLock !== undefined &&
      previousContents !==
        (options.expectedLock ? serializeLock(options.expectedLock) : undefined)
    ) {
      throw new CliError(
        'The project install lock changed while preparing the install. Retry the command.',
      );
    }
    const writes = (options.projectWrites ?? []).map((write) => ({
      ...write,
      path: safeResolveWithin(root, write.path, 'Project metadata destination'),
    }));
    // Publish package changes before the system configuration, then the lock.
    writes.sort(
      (a, b) =>
        Number(basename(b.path).toLowerCase() === 'package.json') -
        Number(basename(a.path).toLowerCase() === 'package.json'),
    );
    const writeKeys = new Set<string>();
    for (const { path } of writes) {
      const key = pathKey(root, path).toLowerCase();
      if (key !== EMULSIFY_PROJECT_CONFIG_FILE && key !== 'package.json') {
        throw new CliError(`Cannot write unknown project metadata "${path}".`);
      }
      if (writeKeys.has(key))
        throw new CliError(
          `The install writes project metadata "${path}" more than once.`,
        );
      writeKeys.add(key);
    }

    const incoming = await readFiles({ ...options, projectRoot: root }, signal);
    const plan = await planMerge(
      { ...options, projectRoot: root },
      incoming,
      previous,
      signal,
    );
    signal.throwIfAborted();
    const { files, rewritten, rewriteFiles } = plan;
    if (plan.cancelled)
      return { files, rewritten, rewriteFiles, cancelled: true };
    for (const { path, contents, expectedContents } of writes) {
      const key = pathKey(root, path).toLowerCase();
      const changesDeclaration =
        contents !== expectedContents &&
        [...incoming.keys()].some(
          (incomingKey) => incomingKey.toLowerCase() === key,
        );
      const changesOnDisk = plan.mutations.some(
        (mutation) => pathKey(root, mutation.path).toLowerCase() === key,
      );
      if (changesDeclaration || changesOnDisk) {
        throw new CliError(
          `The system files conflict with the prepared metadata at "${path}".` +
            (key === 'package.json'
              ? ' Retry with --skip-npm, then review the reported package requirements.'
              : ''),
        );
      }
    }
    if (options.dryRun) return { files, rewritten, rewriteFiles };

    const directory = await fs.mkdtemp(join(root, stagePrefix));
    staging = directory;
    const rewrite = createComponentIdRewriter(
      options.systemName,
      options.machineName,
    );
    await mapLimit(
      plan.mutations,
      concurrency,
      async (mutation, index) => {
        if (!mutation.content) return;
        const staged = join(directory, `input-${index}`);
        await stageContent(
          mutation.content,
          staged,
          mutation.path,
          rewrite,
          signal,
        );
        mutation.staged = staged;
      },
      signal,
    );
    await applyMutations(
      root,
      directory,
      plan.mutations,
      signal,
      async () => {
        // Read config and package metadata again after merging all staged system
        // files. If either changed, roll back the entire file merge.
        const metadata: Mutation[] = [];
        for (const [index, write] of writes.entries()) {
          signal.throwIfAborted();
          const mutation = await writeMetadata(root, directory, index, write);
          if (mutation) metadata.push(mutation);
        }
        const lockSource = serializeLock(plan.lock);
        if (!sameSnapshot(await snapshot(root, lockPath), lockBefore)) {
          throw new CliError(
            'The project install lock changed while preparing the install. Retry the command.',
          );
        }
        if (lockBefore?.signature !== sha256(lockSource)) {
          signal.throwIfAborted();
          const staged = join(
            directory,
            options.systemInstall ? pendingSystemLock : 'new-lock',
          );
          await fs.writeFile(
            staged,
            lockSource,
            lockBefore ? { mode: lockBefore.mode } : undefined,
          );
          if (lockBefore) await fs.chmod(staged, lockBefore.mode);
          metadata.push({ path: lockPath, before: lockBefore, staged });
        }
        return metadata;
      },
      () => {
        keepBackups = true;
      },
    );
    committed = true;
    await pruneEmptyDirectories(root, plan.mutations);
    return { files, rewritten, rewriteFiles };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    let cleanupFailure: unknown;
    if (staging && !keepBackups) {
      try {
        await fs.rm(staging, { recursive: true, force: true });
      } catch (error) {
        cleanupFailure ??= error;
        log(
          'warn',
          `Could not clean up install staging at "${staging}": ${(error as Error).message}`,
        );
      }
    }
    if (guard) {
      try {
        await guard.release();
      } catch (error) {
        cleanupFailure ??= error;
        log(
          'warn',
          `Could not clear the install guard "${guard.path}": ${(error as Error).message}`,
        );
      }
    }
    dispose();
    if (!failed && !committed && cleanupFailure) throw cleanupFailure;
  }
}
