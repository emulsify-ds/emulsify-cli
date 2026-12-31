/**
 * @file Builds Storybook stories templates for standard generated components.
 */

import type { TwigStoryFormat } from '../componentTypes.js';

/**
 * Generates the Storybook story file for a standard Emulsify component.
 *
 * @param camelName JavaScript-safe camelCase component identifier.
 * @param filename Kebab-case component file and folder name.
 * @param humanName Human-readable component name shown in Storybook.
 * @param directoryTitle Display-ready Storybook title group.
 * @param storyFormat Renderer supported by the project's Core version.
 * @returns JavaScript source content for the generated standard Storybook story.
 */
export function buildStoriesTemplate(
  camelName: string,
  filename: string,
  humanName: string,
  directoryTitle: string,
  storyFormat: TwigStoryFormat = 'legacy',
): string {
  if (storyFormat === 'renderTwig') {
    return `import { renderTwig } from '@emulsify/core/storybook';
import ${camelName}Twig from './${filename}.twig';
import ${camelName}Data from './${filename}.yml';

export default {
  title: '${directoryTitle}/${humanName}',
  args: ${camelName}Data,
  render: renderTwig(${camelName}Twig),
};

export const Default = {};
`;
  }

  return `import ${camelName}Twig from './${filename}.twig';
import ${camelName}Data from './${filename}.yml';

/**
 * Storybook Definition.
 */
export default { title: '${directoryTitle}/${humanName}' };

export const ${camelName} = () => ${camelName}Twig(${camelName}Data);
`;
}
