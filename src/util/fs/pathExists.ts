import { access } from 'node:fs/promises';

/** Check whether a file or directory is accessible. */
export default async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
