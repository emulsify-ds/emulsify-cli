jest.unmock('fs');

import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import rewriteComponentIds from './rewriteComponentIds.js';

const systemName = 'emulsify-ui-kit';
const machineName = 'my_theme';
const reference = "'emulsify-ui-kit:cta'";
const rewritten = "'my_theme:cta'";

describe('rewriteComponentIds', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'emulsify-component-ids-'));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('rewrites several single- and double-quoted IDs and preserves other text', async () => {
    const file = join(root, 'card.twig');
    const original = [
      `\uFEFF{{ include(${reference}) }}`,
      '{{ include("emulsify-ui-kit:feature_card-2") }}',
      `{{ include(${reference}) }}`,
      '{{ include("@components/card/card.twig") }}',
      "{{ include('another-system:cta') }}",
      'emulsify-ui-kit:cta',
      '"emulsify-ui-kit:cta\'',
      '"emulsify-ui-kit:foo.twig"',
      'Café',
    ].join('\r\n');
    await fs.writeFile(file, original);

    await expect(
      rewriteComponentIds(file, systemName, machineName),
    ).resolves.toEqual({
      count: 3,
      files: [file],
    });
    expect(await fs.readFile(file, 'utf8')).toBe(
      original
        .replaceAll(reference, rewritten)
        .replace(
          '"emulsify-ui-kit:feature_card-2"',
          '"my_theme:feature_card-2"',
        ),
    );
  });

  it('skips matching names before checking the file', async () => {
    await expect(
      rewriteComponentIds(join(root, 'missing.twig'), systemName, systemName),
    ).resolves.toEqual({ count: 0, files: [] });
  });

  it('can preview a missing source without hiding actual install failures', async () => {
    const missing = join(root, 'missing.twig');
    await expect(
      rewriteComponentIds(missing, systemName, machineName, { dryRun: true }),
    ).resolves.toEqual({ count: 0, files: [] });
    await expect(
      rewriteComponentIds(missing, systemName, machineName),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rewrites nested Twig and docs files while preserving binary and unlisted files', async () => {
    const nested = join(root, 'nested');
    await fs.mkdir(nested);
    const textFiles = [
      join(root, 'card.js'),
      join(root, 'card.mjs'),
      join(nested, 'README.md'),
      join(nested, 'card.mdx'),
    ];
    for (const file of textFiles) await fs.writeFile(file, reference);

    const otherFiles = [
      [join(root, 'unlisted.yml'), Buffer.from(reference)],
      [
        join(root, 'invalid-utf8.twig'),
        Buffer.concat([Buffer.from([255]), Buffer.from(reference)]),
      ],
      [
        join(root, 'binary.md'),
        Buffer.concat([Buffer.from([0]), Buffer.from(reference)]),
      ],
    ] as const;
    for (const [file, bytes] of otherFiles) await fs.writeFile(file, bytes);

    await expect(
      rewriteComponentIds(root, systemName, machineName),
    ).resolves.toEqual({
      count: textFiles.length,
      files: textFiles,
    });
    for (const file of textFiles)
      expect(await fs.readFile(file, 'utf8')).toBe(rewritten);
    for (const [file, bytes] of otherFiles)
      expect(await fs.readFile(file)).toEqual(bytes);
  });

  it('reports files and reference counts in a dry run and is idempotent after writing', async () => {
    const file = join(root, 'card.twig');
    const untouched = join(root, 'untouched.md');
    await fs.writeFile(file, `${reference}\n${reference}`);
    await fs.writeFile(untouched, "'another-system:cta'");

    const report = { count: 2, files: [file] };
    await expect(
      rewriteComponentIds(root, systemName, machineName, { dryRun: true }),
    ).resolves.toEqual(report);
    expect(await fs.readFile(file, 'utf8')).toBe(`${reference}\n${reference}`);
    await expect(
      rewriteComponentIds(root, systemName, machineName),
    ).resolves.toEqual(report);
    await expect(
      rewriteComponentIds(root, systemName, machineName),
    ).resolves.toEqual({
      count: 0,
      files: [],
    });
    expect(await fs.readFile(file, 'utf8')).toBe(`${rewritten}\n${rewritten}`);
  });

  it('preserves the permissions of a read-only copied file', async () => {
    const file = join(root, 'card.twig');
    await fs.writeFile(file, reference);
    await fs.chmod(file, 0o444);
    const { mode } = await fs.stat(file);

    await expect(
      rewriteComponentIds(file, systemName, machineName),
    ).resolves.toEqual({ count: 1, files: [file] });
    expect(await fs.readFile(file, 'utf8')).toBe(rewritten);
    expect((await fs.stat(file)).mode).toBe(mode);
  });
});
