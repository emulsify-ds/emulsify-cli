import { existsSync, promises as fs } from 'fs';
import { join } from 'path';

type ReadyManifest = {
  status: 'ready';
  path: string;
  source: string;
  json: Record<string, unknown>;
};

type ManifestResult =
  | ReadyManifest
  | {
      status: 'missing' | 'invalid' | 'unreadable';
      path: string;
      reason: string;
    };

export type ComponentPackageManager =
  'npm' | 'pnpm' | 'yarn' | 'bun' | 'unsupported';

const lockfiles = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readComponentNpmManifest(
  projectRoot: string,
): Promise<ManifestResult> {
  const path = join(projectRoot, 'package.json');
  let source: string;
  try {
    source = await fs.readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { status: 'missing', path, reason: 'does not exist' };
    }
    return { status: 'unreadable', path, reason: 'could not be read' };
  }

  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return { status: 'invalid', path, reason: 'does not contain valid JSON' };
  }

  if (!isObject(json)) {
    return {
      status: 'invalid',
      path,
      reason: 'does not contain a JSON object',
    };
  }
  if (Object.hasOwn(json, 'dependencies') && !isObject(json.dependencies)) {
    return {
      status: 'invalid',
      path,
      reason: 'has a dependencies field that is not an object',
    };
  }
  return { status: 'ready', path, source, json };
}

export function detectComponentPackageManager(
  projectRoot: string,
  packageManager?: unknown,
): ComponentPackageManager {
  if (typeof packageManager === 'string' && packageManager.trim()) {
    const name = packageManager.split('@')[0];
    if (
      name === 'npm' ||
      name === 'pnpm' ||
      name === 'yarn' ||
      name === 'bun'
    ) {
      return name;
    }
    return 'unsupported';
  }

  return (
    lockfiles.find(([file]) => existsSync(join(projectRoot, file)))?.[1] ??
    'npm'
  );
}

// Locate the top-level object in valid JSON so unrelated keys and whitespace
// stay intact, including keys that JSON.stringify would reorder.
function findDependenciesObject(
  source: string,
): { start: number; end: number } | undefined {
  let depth = 0;
  let isDependenciesProperty = false;
  let start: number | undefined;
  let result: { start: number; end: number } | undefined;

  for (const token of source.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}\[\]]/g)) {
    const [value, key, colon] = token;
    if (depth === 1 && colon) {
      isDependenciesProperty = JSON.parse(key) === 'dependencies';
    } else if (value === '{' || value === '[') {
      if (depth === 1 && isDependenciesProperty) {
        start = token.index;
      }
      depth++;
    } else if (value === '}' || value === ']') {
      depth--;
      if (depth === 1 && start !== undefined) {
        result = { start, end: token.index + 1 };
        start = undefined;
      }
    }
  }

  return result;
}

function updateSource(
  { source, json }: ReadyManifest,
  dependencies: ReadonlyMap<string, unknown>,
): string {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const multiline = source.trim().includes('\n');
  const indent = source.match(/^([ \t]+)"/m)?.[1] ?? '  ';
  const entries = [...dependencies.keys()].sort().map((name) => {
    const value = dependencies.get(name);
    if (!multiline) {
      return `${JSON.stringify(name)}:${JSON.stringify(value)}`;
    }
    const formattedValue = JSON.stringify(value, null, indent).replaceAll(
      '\n',
      `${newline}${indent}${indent}`,
    );
    return `${indent}${indent}${JSON.stringify(name)}: ${formattedValue}`;
  });
  const object = multiline
    ? `{${newline}${entries.join(`,${newline}`)}${newline}${indent}}`
    : `{${entries.join(',')}}`;

  const previous = findDependenciesObject(source);
  if (previous) {
    return (
      source.slice(0, previous.start) + object + source.slice(previous.end)
    );
  }

  const end = source.slice(0, source.lastIndexOf('}')).trimEnd().length;
  const comma = Object.keys(json).length > 0 ? ',' : '';
  const property = multiline
    ? `${newline}${indent}"dependencies": ${object}`
    : `"dependencies":${object}`;
  return source.slice(0, end) + comma + property + source.slice(end);
}

/**
 * Plan the dependency edit without writing. The install transaction verifies
 * the reviewed source and commits these bytes with the rest of the project.
 */
export function planComponentNpmManifest(
  manifest: ReadyManifest,
  additions: ReadonlyMap<string, string>,
): { path: string; contents: string; expectedContents: string } {
  const { path, source, json } = manifest;
  const dependencies = new Map(
    Object.entries(isObject(json.dependencies) ? json.dependencies : {}),
  );
  const previousCount = dependencies.size;
  for (const [name, range] of additions) {
    if (!dependencies.has(name)) dependencies.set(name, range);
  }
  return {
    path,
    expectedContents: source,
    contents:
      previousCount === dependencies.size
        ? source
        : updateSource(manifest, dependencies),
  };
}
