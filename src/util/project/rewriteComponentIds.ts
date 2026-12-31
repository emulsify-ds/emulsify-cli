import { isUtf8 } from 'node:buffer';
import { promises as fs } from 'fs';
import { extname, join } from 'path';
import log from '../../lib/log.js';

const twigReferenceExtensions = new Set([
  '.twig',
  '.js',
  '.mjs',
  '.md',
  '.mdx',
]);

/** Match the destination's extension even when the manifest renames a file. */
export function createComponentIdRewriter(
  systemName: string,
  machineName: string,
) {
  const id = new RegExp(`(['"])${RegExp.escape(systemName)}:([\\w-]+)\\1`, 'g');
  return (file: string, bytes: Buffer) => {
    const unchanged = { bytes, count: 0 };
    if (
      systemName === machineName ||
      !twigReferenceExtensions.has(extname(file)) ||
      !bytes.includes(systemName)
    )
      return unchanged;
    if (!isUtf8(bytes)) return unchanged;
    const original = bytes.toString('utf8');
    if (/[\x00-\x08\x0e-\x1f]/.test(original)) return unchanged;

    let count = 0;
    const rewritten = original.replace(id, (_match, quote, component) => {
      count++;
      return `${quote}${machineName}:${component}${quote}`;
    });

    return count ? { bytes: Buffer.from(rewritten), count } : unchanged;
  };
}

/**
 * Rewrite quoted system component IDs in a copied file or directory. For a
 * preview, scan the cached source and return the same report without writing.
 */
export default async function rewriteComponentIds(
  path: string,
  systemName: string,
  machineName: string,
  { dryRun = false } = {},
): Promise<{ count: number; files: string[] }> {
  const report = { count: 0, files: [] as string[] };
  if (systemName === machineName) return report;

  const rewrite = createComponentIdRewriter(systemName, machineName);

  async function visit(file: string): Promise<void> {
    const stat = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
      // The install plan can still display a component absent from the cache.
      if (dryRun && error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!stat) return;
    if (stat.isDirectory()) {
      for (const entry of (await fs.readdir(file)).sort()) {
        await visit(join(file, entry));
      }
      return;
    }

    // Skip symlinks and anything other than a regular text file.
    if (!stat.isFile() || !twigReferenceExtensions.has(extname(file))) return;
    const { bytes: rewritten, count } = rewrite(file, await fs.readFile(file));
    if (count === 0) return;
    if (!dryRun) {
      const mode = stat.mode & 0o7777;
      const readOnly = (mode & 0o200) === 0;
      if (readOnly) await fs.chmod(file, mode | 0o200);
      try {
        await fs.writeFile(file, rewritten);
      } finally {
        if (readOnly) await fs.chmod(file, mode);
      }
    }
    report.count += count;
    report.files.push(file);
  }

  await visit(path);
  return report;
}

export function logComponentIdRewrites(count: number): void {
  if (count > 0) {
    log(
      'info',
      `Rewrote ${count} component ID reference${count === 1 ? '' : 's'}.`,
    );
  }
}
