jest.mock('./getCachedItemPath', () =>
  jest.fn(
    () =>
      '/home/uname/.emulsify/cache/systems/12345/compound/components/00-base/colors',
  ),
);
jest.mock('../project/rewriteComponentIds', () => jest.fn());
import { copy, remove } from 'fs-extra';
import getEmulsifyConfig from '../project/getEmulsifyConfig.js';
import rewriteComponentIds from '../project/rewriteComponentIds.js';
import getCachedItemPath from './getCachedItemPath.js';
import copyItemFromCache from './copyItemFromCache.js';

// Mock the getEmulsifyConfig function
jest.mock('../project/getEmulsifyConfig', () => jest.fn());

describe('copyItemFromCache', () => {
  const mockConfig = {
    project: { machineName: 'my_theme' },
    system: {
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: 'checkoutBranch',
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getEmulsifyConfig as jest.Mock).mockResolvedValue(mockConfig); // Ensure proper casting
    jest.mocked(rewriteComponentIds).mockResolvedValue({ count: 0, files: [] });
  });

  it('can copy an item from cache to the given destination', async () => {
    await copyItemFromCache(
      'systems',
      ['compound', 'components', '00-base', 'colors'],
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );
    expect(copy).toHaveBeenCalledWith(
      '/home/uname/.emulsify/cache/systems/12345/compound/components/00-base/colors',
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );
    expect(getCachedItemPath).toHaveBeenCalledWith({
      bucket: 'systems',
      itemPath: ['compound', 'components', '00-base', 'colors'],
      repository: 'https://github.com/emulsify-ds/compound.git',
      checkout: 'checkoutBranch',
    });
  });

  it('can remove a destination before copying items from the cache if "force" is true', async () => {
    await copyItemFromCache(
      'systems',
      ['compound', 'components', '00-base', 'colors'],
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
      true,
    );
    expect(remove).toHaveBeenCalledWith(
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );
  });

  it('rewrites system component IDs after copying and returns the count', async () => {
    const destination = '/project/card';
    jest.mocked(rewriteComponentIds).mockResolvedValueOnce({
      count: 2,
      files: ['/project/card/card.twig'],
    });

    await expect(
      copyItemFromCache('systems', ['compound', 'card'], destination),
    ).resolves.toBe(2);
    expect(rewriteComponentIds).toHaveBeenCalledWith(
      destination,
      'compound',
      'my_theme',
    );
    expect(jest.mocked(copy).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(rewriteComponentIds).mock.invocationCallOrder[0],
    );
  });

  it('leaves copies from other cache buckets alone', async () => {
    await expect(
      copyItemFromCache('variants', ['drupal', 'card'], '/project/card'),
    ).resolves.toBe(0);
    expect(rewriteComponentIds).not.toHaveBeenCalled();
  });

  it('should handle missing emulsifyConfig system checkout', async () => {
    (getEmulsifyConfig as jest.Mock).mockResolvedValue({
      ...mockConfig,
      system: {
        repository: 'https://github.com/emulsify-ds/compound.git',
      },
    });

    await copyItemFromCache(
      'systems',
      ['compound', 'components', '00-base', 'colors'],
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );

    expect(copy).toHaveBeenCalledWith(
      '/home/uname/.emulsify/cache/systems/12345/compound/components/00-base/colors',
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );
    expect(getCachedItemPath).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: 'https://github.com/emulsify-ds/compound.git',
        checkout: '',
      }),
    );
  });

  it('should handle undefined emulsifyConfig', async () => {
    (getEmulsifyConfig as jest.Mock).mockResolvedValue(undefined);

    await copyItemFromCache(
      'systems',
      ['compound', 'components', '00-base', 'colors'],
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );

    expect(copy).toHaveBeenCalledWith(
      '/home/uname/.emulsify/cache/systems/12345/compound/components/00-base/colors',
      '/home/uname/Projects/drupal/web/themes/custom/cornflake/components/00-base/colors',
    );
    expect(getCachedItemPath).toHaveBeenCalledWith(
      expect.objectContaining({ repository: '', checkout: '' }),
    );
  });
});
