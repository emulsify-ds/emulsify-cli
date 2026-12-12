import type { EmulsifySystem, EmulsifyVariant } from '@emulsify-cli/config';
import { dirname } from 'path';
import { EMULSIFY_PROJECT_CONFIG_FILE } from '../../lib/constants.js';
import findFileInCurrentPath from '../fs/findFileInCurrentPath.js';
import safeResolveWithin from '../fs/safeResolveWithin.js';
import copyItemFromCache from '../cache/copyItemFromCache.js';
import catchLater from '../catchLater.js';

/**
 * Reads system/variant configuration, and installs the general directories and files
 * defined by the given variant.
 *
 * @param system EmulsifySystem object containing information about the system from which general assets will be pulled.
 * @param variant EmulsifyVariant object containing definitions for each general asset.
 * @returns the number of rewritten component ID references.
 */
export default async function installGeneralAssetsFromCache(
  system: EmulsifySystem,
  variant: EmulsifyVariant,
): Promise<number> {
  // Gather information about the current Emulsify project. If none exists,
  // throw an error.
  const path = findFileInCurrentPath(EMULSIFY_PROJECT_CONFIG_FILE);
  if (!path) {
    throw new Error(
      'Unable to find an Emulsify project to install assets into.',
    );
  }
  const projectRoot = dirname(path);

  const assets = [...(variant.directories || []), ...(variant.files || [])];
  const promises = [];
  for (const asset of assets) {
    const destination = safeResolveWithin(
      projectRoot,
      asset.destinationPath,
      'General asset destination',
    );
    promises.push(
      catchLater(
        copyItemFromCache(
          'systems',
          [system.name, asset.path],
          destination,
          true,
        ),
      ),
    );
  }

  const counts = await Promise.all(promises);
  return counts.reduce((total, count) => total + count, 0);
}
