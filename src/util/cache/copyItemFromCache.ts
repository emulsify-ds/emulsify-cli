import type { CacheBucket, CacheItemPath } from '@emulsify-cli/cache';
import { copy, remove } from 'fs-extra';
import getCachedItemPath from './getCachedItemPath.js';
import getEmulsifyConfig from '../project/getEmulsifyConfig.js';
import rewriteComponentIds from '../project/rewriteComponentIds.js';

/**
 * Accepts a cache bucket, item path, and item name, and copies the cached item to the
 * specified destination.
 *
 * @param bucket name of the bucket containing the cached item.
 * @param itemPath array containing segments of the path to the cached item within the specified bucket.
 * @param destination full path to the destination to which the cached item should be copied.
 * @param force if true, removes any file/folder at the destination before copying.
 * @returns the number of rewritten component ID references.
 */
export default async function copyFileFromCache(
  bucket: CacheBucket,
  itemPath: CacheItemPath,
  destination: string,
  force = false,
): Promise<number> {
  // Get the existing checkout setting if we have it and use it.
  const emulsifyConfig = await getEmulsifyConfig();
  const repository = emulsifyConfig?.system?.repository || '';
  const checkout = emulsifyConfig?.system?.checkout || '';
  const source = getCachedItemPath({
    bucket,
    itemPath,
    repository,
    checkout,
  });

  if (force) {
    await remove(destination);
  }

  await copy(source, destination);
  const [systemName] = itemPath;
  if (bucket !== 'systems' || !systemName || !emulsifyConfig) return 0;

  const { count } = await rewriteComponentIds(
    destination,
    systemName,
    emulsifyConfig.project.machineName,
  );
  return count;
}
