import type {
  EmulsifySystem,
  EmulsifyVariant,
  Extras,
} from '@emulsify-cli/config';

import type { ErrorObject } from 'ajv';
import addFormats from 'ajv-formats';
import { posix } from 'node:path';
import { lt, valid, validRange } from 'semver';
import CliError from '../../lib/CliError.js';
import log from '../../lib/log.js';
import createConfigAjv from '../createConfigAjv.js';
import describeStructureRootErrors from '../describeStructureRootErrors.js';
import { isNpmPackageName } from '../project/componentNpmDependencies.js';
import { getSkinChain } from './variantDesign.js';

const upgradeCommand = 'npm i -g @emulsify/cli@latest';

export type SystemConfigValidationResult =
  | {
      valid: true;
      systemConfig: EmulsifySystem;
    }
  | {
      valid: false;
      errors: ErrorObject[] | null | undefined;
    };

async function createValidator() {
  const [
    { default: systemSchema },
    { default: variantSchema },
    { default: packageInfo },
  ] = await Promise.all([
    import('../../schemas/system.json', { with: { type: 'json' } }),
    import('../../schemas/variant.json', { with: { type: 'json' } }),
    import('../../../package.json', { with: { type: 'json' } }),
  ]);
  const ajv = createConfigAjv(variantSchema);
  // @ts-ignore The ajv-formats typing is bad :(
  addFormats(ajv, ['uri']);
  ajv.addFormat('semver', (value: string) => valid(value) !== null);
  ajv.addFormat('npm-package-name', isNpmPackageName);
  ajv.addFormat(
    'semver-range',
    (value: string) => value.trim().length > 0 && validRange(value) !== null,
  );
  return {
    validate: ajv.compile<EmulsifySystem>(systemSchema),
    schemas: { systemSchema, variantSchema },
    runningVersion: packageInfo.version,
  };
}

let validatorPromise: ReturnType<typeof createValidator> | undefined;

function designError(instancePath: string, message: string): ErrorObject {
  return {
    instancePath,
    message,
    keyword: 'designManifest',
    schemaPath: '',
    params: {},
  };
}

type DesignPath = { path: string; destinationPath: string };

function validateDesignPath(
  asset: DesignPath,
  location: string,
): ErrorObject[] {
  return [
    ...validateRelativePath(
      asset.path,
      `${location}/path`,
      'system repository',
    ),
    ...validateRelativePath(
      asset.destinationPath,
      `${location}/destinationPath`,
      'project root',
    ),
  ];
}

function validateRelativePath(
  value: string,
  location: string,
  root: string,
): ErrorObject[] {
  const normalized = posix.normalize(value).replace(/\/$/, '');
  if (
    !/[:\\\x00-\x1f]/u.test(value) &&
    !posix.isAbsolute(value) &&
    normalized !== '.' &&
    normalized !== '..' &&
    !normalized.startsWith('../')
  ) {
    return [];
  }
  return [
    designError(
      location,
      `must be a relative path inside the ${root}: ${JSON.stringify(value)}`,
    ),
  ];
}

function validateDesignPaths(
  assets: DesignPath[],
  location: string,
): ErrorObject[] {
  return assets.flatMap((asset, index) =>
    validateDesignPath(asset, `${location}/${index}`),
  );
}

function isPortableDirectoryName(name: string): boolean {
  const basename = name.split('.', 1)[0].trimEnd();
  return (
    name.isWellFormed() &&
    !/[<>:"/\\|?*\p{Cc}]|[ .]$/u.test(name) &&
    name.toLowerCase() !== '.git' &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/iu.test(
      basename,
    )
  );
}

function portableDirectoryError(name: string, location: string): ErrorObject {
  return designError(
    location,
    `must be a single portable directory name (got ${JSON.stringify(name)})`,
  );
}

function validateDesignNames(
  items: { name: string }[],
  reservedNames: string[],
  location: string,
  { directoryNames = false, seen = new Set<string>() } = {},
): ErrorObject[] {
  return items.flatMap(({ name }, index) => {
    const path = `${location}/${index}/name`;
    if (directoryNames && !isPortableDirectoryName(name)) {
      return [portableDirectoryError(name, path)];
    }
    const identity = directoryNames
      ? name.normalize('NFC').toLowerCase()
      : name;
    if (reservedNames.includes(identity)) {
      return [
        designError(
          path,
          `cannot use the reserved name ${JSON.stringify(name)}`,
        ),
      ];
    }
    if (seen.has(identity)) {
      return [designError(path, `duplicates the name ${JSON.stringify(name)}`)];
    }
    seen.add(identity);
    return [];
  });
}

function validateColorways(
  colorways: NonNullable<EmulsifyVariant['colorways']>,
  location: string,
): ErrorObject[] {
  const declarations = [
    ...colorways.files.map((file, index) => ({
      file,
      path: `${location}/files/${index}`,
    })),
    ...colorways.items.flatMap(({ files }, index) =>
      files.map((file, fileIndex) => ({
        file,
        path: `${location}/items/${index}/files/${fileIndex}`,
      })),
    ),
  ];
  const normalized = (path: string) =>
    posix.normalize(path).replace(/\/$/, '').toLowerCase();
  const destinations = declarations.map(({ file }) =>
    normalized(file.destinationPath),
  );
  const migrationSources = new Set<string>();
  const migrationTargets = new Set<string>();
  const errors = validateDesignNames(
    colorways.items,
    ['all', 'none'],
    `${location}/items`,
  );
  for (const { file, path } of declarations) {
    errors.push(...validateDesignPath(file, path));
    if (file.legacyDestinationPath === undefined) continue;
    const legacyLocation = `${path}/legacyDestinationPath`;
    const pathErrors = validateRelativePath(
      file.legacyDestinationPath,
      legacyLocation,
      'project root',
    );
    if (pathErrors.length) {
      errors.push(...pathErrors);
      continue;
    }

    const legacy = normalized(file.legacyDestinationPath);
    const destination = normalized(file.destinationPath);
    if (
      destinations.some(
        (path) =>
          path === legacy ||
          path.startsWith(`${legacy}/`) ||
          legacy.startsWith(`${path}/`),
      ) ||
      migrationSources.has(legacy) ||
      migrationTargets.has(destination)
    ) {
      errors.push(
        designError(
          legacyLocation,
          `conflicting colorway migration paths ${JSON.stringify(file.legacyDestinationPath)} and ${JSON.stringify(file.destinationPath)}`,
        ),
      );
    }
    migrationSources.add(legacy);
    migrationTargets.add(destination);
  }
  return errors;
}

function getProtectedExtraDirectories({
  components,
  directories,
  skins,
  structureImplementations,
}: EmulsifyVariant): (DesignPath & { label: string })[] {
  return [
    ...(directories ?? []).map(({ name, path, destinationPath }) => ({
      path,
      destinationPath,
      label: `general directory ${JSON.stringify(name)}`,
    })),
    ...components.flatMap(({ name, structure }) => {
      const implementation = structureImplementations.find(
        (item) => item.name === structure,
      );
      if (!implementation) return [];
      const path = posix.join(implementation.directory, name);
      return [
        {
          path,
          destinationPath: path,
          label: `component ${JSON.stringify(name)}`,
        },
      ];
    }),
    ...(skins?.items ?? []).map(({ name, path, destinationPath }) => ({
      path,
      destinationPath,
      label: `skin package ${JSON.stringify(name)}`,
    })),
  ];
}

function coversDirectory(path: string, directory: string): boolean {
  const normalize = (entry: string) =>
    posix.normalize(entry).replace(/\/$/, '').normalize('NFC').toLowerCase();
  const root = normalize(path);
  const target = normalize(directory);
  return target === root || target.startsWith(`${root}/`);
}

function validateExtraAsset(
  { path, destinationPath = path }: { path: string; destinationPath?: string },
  location: string,
  label: string,
  protectedDirectories: (DesignPath & { label: string })[],
): ErrorObject[] {
  const asset = { path, destinationPath };
  const pathErrors = validateDesignPath(asset, location);
  if (pathErrors.length > 0) {
    return pathErrors.map((error) => ({
      ...error,
      message: `${label} ${error.message}`,
    }));
  }
  const errors: ErrorObject[] = [];
  for (const key of ['path', 'destinationPath'] as const) {
    const covered = protectedDirectories.find((directory) =>
      coversDirectory(asset[key], directory[key]),
    );
    if (covered) {
      errors.push(
        designError(
          `${location}/${key}`,
          `${label} path ${JSON.stringify(asset[key])} contains or is the ${covered.label}`,
        ),
      );
    }
  }
  return errors;
}

function validateExtras(
  { groups, items }: Extras,
  variant: EmulsifyVariant,
  location: string,
): ErrorObject[] {
  const seen = new Set<string>();
  const reserved = ['all', 'none'];
  const errors = [
    ...validateDesignNames(groups, reserved, `${location}/groups`, { seen }),
    ...validateDesignNames(items, reserved, `${location}/items`, { seen }),
  ];
  const groupNames = new Set(groups.map(({ name }) => name));
  const componentNames = new Set(variant.components.map(({ name }) => name));
  const protectedDirectories = getProtectedExtraDirectories(variant);

  for (const [index, item] of items.entries()) {
    const itemLocation = `${location}/items/${index}`;
    const label = `Extra ${JSON.stringify(item.name)}`;
    if (!groupNames.has(item.group)) {
      errors.push(
        designError(
          `${itemLocation}/group`,
          `${label} names an unknown group ${JSON.stringify(item.group)}`,
        ),
      );
    }
    for (const [dependencyIndex, name] of (item.dependency ?? []).entries()) {
      if (!componentNames.has(name)) {
        errors.push(
          designError(
            `${itemLocation}/dependency/${dependencyIndex}`,
            `${label} depends on an unknown component ${JSON.stringify(name)}`,
          ),
        );
      }
    }
    if (!(item.directories?.length || item.files?.length)) {
      errors.push(
        designError(
          itemLocation,
          `${label} must declare at least one file or directory`,
        ),
      );
    }
    for (const key of ['directories', 'files'] as const) {
      for (const [assetIndex, asset] of (item[key] ?? []).entries()) {
        errors.push(
          ...validateExtraAsset(
            asset,
            `${itemLocation}/${key}/${assetIndex}`,
            label,
            protectedDirectories,
          ),
        );
      }
    }
  }
  return errors;
}

function validateVariantDesign(
  variant: EmulsifyVariant,
  location: string,
): ErrorObject[] {
  const { skins, themes, colorways, extras } = variant;
  const errors: ErrorObject[] = [];
  if (skins) {
    const skinLocation = `${location}/skins/items`;
    const names = new Set(skins.items.map(({ name }) => name));
    const { moduleDirectory } = skins;
    if (
      moduleDirectory !== undefined &&
      !isPortableDirectoryName(moduleDirectory)
    ) {
      errors.push(
        portableDirectoryError(
          moduleDirectory,
          `${location}/skins/moduleDirectory`,
        ),
      );
    }
    errors.push(
      ...validateDesignNames(skins.items, ['none'], skinLocation, {
        directoryNames: moduleDirectory !== undefined,
      }),
    );
    if (!names.has(skins.default)) {
      errors.push(
        designError(
          `${location}/skins/default`,
          `names an unknown skin ${JSON.stringify(skins.default)}`,
        ),
      );
    }
    for (const [index, skin] of skins.items.entries()) {
      const itemLocation = `${skinLocation}/${index}`;
      errors.push(
        ...validateDesignPath(skin, itemLocation),
        ...validateDesignPaths(
          skin.assets.directories ?? [],
          `${itemLocation}/assets/directories`,
        ),
        ...validateDesignPaths(
          skin.assets.files ?? [],
          `${itemLocation}/assets/files`,
        ),
      );
    }
    if (errors.length === 0) {
      for (const [index, skin] of skins.items.entries()) {
        try {
          getSkinChain(skins, skin.name);
        } catch (error) {
          if (!(error instanceof CliError)) throw error;
          errors.push(
            designError(`${skinLocation}/${index}/extends`, error.message),
          );
          break;
        }
      }
    }
  }
  if (colorways && themes) {
    errors.push(
      designError(
        `${location}/colorways`,
        'cannot declare both colorways and legacy themes. Use colorways.',
      ),
    );
  }
  const colors = colorways ?? themes;
  if (colors) {
    errors.push(
      ...validateColorways(
        colors,
        `${location}/${colorways ? 'colorways' : 'themes'}`,
      ),
    );
  }
  if (extras) {
    errors.push(...validateExtras(extras, variant, `${location}/extras`));
  }
  return errors;
}

function warnUnknownProperties(
  systemConfig: EmulsifySystem,
  {
    systemSchema,
    variantSchema,
  }: Awaited<ReturnType<typeof createValidator>>['schemas'],
) {
  const unknown: string[] = [];
  const collect = (value: object, properties: object, location: string) => {
    const keys = Object.keys(value).filter(
      (key) => !Object.hasOwn(properties, key),
    );
    if (keys.length > 0) {
      unknown.push(`${location}: ${keys.join(', ')}`);
    }
  };

  collect(systemConfig, systemSchema.properties, 'system');
  const variantProperties =
    systemSchema.properties.variants.items.anyOf[0].properties;
  const items = [
    ['structureImplementations', 'structure implementation'],
    ['components', 'component'],
    ['directories', 'directory'],
    ['files', 'file'],
  ] as const;

  for (const [index, variant] of (systemConfig.variants ?? []).entries()) {
    const location = `variant[${index}] (${JSON.stringify(variant.platform)})`;
    collect(variant, variantProperties, location);
    for (const [key, label] of items) {
      for (const item of variant[key] ?? []) {
        collect(
          item,
          variantSchema.definitions[key].items.properties,
          `${location} ${label} ${JSON.stringify(item.name)}`,
        );
      }
    }
  }

  if (unknown.length > 0) {
    log(
      'warn',
      `This system uses configuration this version of Emulsify CLI does not understand (${unknown.join('; ')}). Upgrade with \`${upgradeCommand}\` if the system is not behaving as documented.`,
    );
  }
}

/**
 * Validate a loaded Emulsify system configuration with the shared schemas.
 *
 * @param systemConfig loaded JSON value to validate.
 * @returns a valid typed system configuration or the schema and manifest errors.
 * @throws {CliError} if the running CLI is older than the system's minimum.
 */
export default async function validateSystemConfig(
  systemConfig: unknown,
): Promise<SystemConfigValidationResult> {
  const { validate, schemas, runningVersion } = await (validatorPromise ??=
    createValidator());
  if (validate(systemConfig)) {
    const { name, minimumCliVersion } = systemConfig;
    if (
      minimumCliVersion !== undefined &&
      lt(
        runningVersion.split(/[+-]/, 1)[0],
        minimumCliVersion.split(/[+-]/, 1)[0],
      )
    ) {
      throw new CliError(
        `The ${JSON.stringify(name)} system requires Emulsify CLI ${minimumCliVersion} or newer. You are running ${runningVersion}. Upgrade with: ${upgradeCommand}`,
      );
    }
    const errors = (systemConfig.variants ?? []).flatMap((variant, index) =>
      validateVariantDesign(variant, `/variants/${index}`),
    );
    if (errors.length > 0) return { valid: false, errors };

    warnUnknownProperties(systemConfig, schemas);
    return { valid: true, systemConfig };
  }

  return {
    valid: false,
    errors:
      validate.errors &&
      describeStructureRootErrors(validate.errors, systemConfig),
  };
}
