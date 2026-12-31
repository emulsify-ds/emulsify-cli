import { matchesExtraAsset } from './variantExtras.js';

const asset = {
  path: 'src/Extras/Guides/',
  destinationPath: 'docs/Café/',
  owner: 'extra:guides',
  kind: 'directory' as const,
};

it('matches normalized extra paths by destination or source, respecting directory boundaries', () => {
  const destination = 'DOCS/./cafe\u0301/index.md';
  const source = 'src/extras//guides/page.md';
  expect(matchesExtraAsset(asset, destination)).toBe(true);
  expect(matchesExtraAsset(asset, 'page.md', source)).toBe(true);
  expect(matchesExtraAsset(asset, 'docs/cafés', 'src/extras/guides-old')).toBe(
    false,
  );

  // Reusing the same paths must not reuse a directory match for a file.
  const file = { ...asset, kind: 'file' as const };
  expect(matchesExtraAsset(file, destination, source)).toBe(false);
  expect(matchesExtraAsset(file, 'docs/café')).toBe(true);
});
