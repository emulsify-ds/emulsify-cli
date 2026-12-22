import type { EmulsifyVariant } from '@emulsify-cli/config';
import { resolve } from 'node:path';
import {
  getGeneralInstallAssets,
  getInstallItemOwners,
  planCachedInstall,
} from './planCachedInstall.js';

const project = resolve('project', 'project.emulsify.json');
const cache = resolve('cache');
const air = {
  name: 'air',
  label: 'Air',
  description: 'Air skin',
  path: 'src/skins/air',
  destinationPath: 'src/skins/air',
  assets: {},
};
const variant: EmulsifyVariant = {
  platform: 'none',
  structureImplementations: [
    { name: 'components', directory: 'src/components' },
    { name: 'base', directory: 'src/base' },
  ],
  components: [
    { name: 'card', structure: 'components' },
    { name: 'tabs', structure: 'components' },
  ],
  directories: [
    { name: 'base', path: 'src/base', destinationPath: 'src/base' },
    { name: 'assets', path: 'assets', destinationPath: 'assets' },
  ],
  skins: { default: 'air', items: [air], moduleDirectory: 'skins' },
};

it('plans structure files and selected modules, including module-only updates to installed components', () => {
  const assets = getGeneralInstallAssets(variant);
  const items = planCachedInstall(cache, project, variant, ['card'], assets, {
    skins: [air],
    moduleOwners: ['component:card', 'component:tabs', 'directory:base'],
  });
  expect(
    items.map(({ owner, skinModules }) => [
      owner,
      skinModules?.only,
      skinModules?.directory,
    ]),
  ).toEqual([
    ['component:card', false, 'skins'],
    ['directory:base', false, 'skins'],
    ['directory:assets', undefined, undefined],
    ['component:tabs', true, 'skins'],
  ]);
  expect(items.flatMap(getInstallItemOwners)).toEqual([
    'component:card',
    'skin-module:air:component:card',
    'directory:base',
    'skin-module:air:directory:base',
    'directory:assets',
    'skin-module:air:component:tabs',
  ]);
});

it('uses installed directory scopes for module-only planning and leaves legacy variants alone', () => {
  expect(
    planCachedInstall(cache, project, variant, [], [], {
      skins: [air],
      moduleOwners: ['directory:base', 'directory:assets'],
    }).flatMap(getInstallItemOwners),
  ).toEqual(['skin-module:air:directory:base']);

  const legacy = { ...variant, skins: { default: 'air', items: [air] } };
  const items = planCachedInstall(cache, project, legacy, ['card'], [], {
    skins: [air],
    moduleOwners: ['component:tabs'],
  });
  expect(items).toHaveLength(1);
  expect(items[0].skinModules).toBeUndefined();
});
