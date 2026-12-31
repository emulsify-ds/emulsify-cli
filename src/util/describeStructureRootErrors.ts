import type { ErrorObject } from 'ajv';

export default function describeStructureRootErrors(
  errors: ErrorObject[],
  config: unknown,
): ErrorObject[] {
  return errors.flatMap((error) => {
    const match = error.instancePath.match(
      /^(\/(?:variants\/\d+|variant)\/structureImplementations\/\d+)\/storybook(?:\/\d+)?$/u,
    );
    if (!match) return [error];

    // The union error describes both accepted forms. Hide the individual type errors.
    if (error.keyword === 'type') return [];
    if (error.keyword !== 'anyOf') return [error];

    const rootPath = match[1];
    const root = rootPath
      .slice(1)
      .split('/')
      .reduce<unknown>(
        (value, key) =>
          value && typeof value === 'object'
            ? (value as Record<string, unknown>)[key]
            : undefined,
        config,
      );
    const name = (root as { name?: unknown } | undefined)?.name;
    const label =
      typeof name === 'string' ? JSON.stringify(name) : `at ${rootPath}`;
    return [
      {
        ...error,
        message: `The "storybook" value for structure root ${label} must be a boolean or an array of strings.`,
      },
    ];
  });
}
