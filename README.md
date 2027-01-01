[![Emulsify Design System](https://user-images.githubusercontent.com/409903/170579210-327abcdd-2c98-4922-87bb-36446a4cc013.svg)](https://www.emulsify.info/)

# Emulsify CLI

![Monthly downloads](https://img.shields.io/npm/dm/@emulsify/cli?style=flat-square)

**Go from an empty folder to a working design system in a few commands, and keep it up to date as it grows.**

Emulsify CLI sets up front-end projects that are built from components. Use it for a stand-alone design system, a Drupal theme or a WordPress theme. It starts you off with ready-made components and opens them in [Storybook](https://storybook.js.org/), where your whole team can see and review them. Everything lands in your project as ordinary files, so you can change all of it.

Emulsify is free and open source, and made by the team at [Four Kitchens](https://www.fourkitchens.com/).

[Try it](#try-it) · [See the components](https://emulsify-ds.github.io/emulsify-ui-kit/) · [Read the docs](./docs/README.md) · [How to contribute](#how-to-contribute)

## Try it

You need [Node.js](https://nodejs.org/) 26.13 or later, npm and Git. Open an empty folder, or the themes folder of your Drupal or WordPress site, and run these commands.

```bash
npm install -g @emulsify/cli

# Start a project called Harbor
emulsify init Harbor .
cd harbor

# Add the components from Emulsify UI Kit
emulsify system install emulsify-ui-kit --all --yes

# Create a component of your own
emulsify component create promo-card --directory components --type twig

# See everything in Storybook
npm run develop
```

Open `http://localhost:6006`, and your new Promo Card sits right beside the rest of the library.

The steps are the same for every project. The CLI recognizes a Drupal or WordPress site. Anywhere else it asks for your platform, and **None** means you don't use a CMS.

You don't have to remember the options. Run `emulsify init` or `emulsify component create` on its own, and the CLI asks for what it needs.

## Pick your starting point

| You're building                     | Where to start                            | What you get                                                                             |
| ----------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| A design system without a CMS       | An empty folder                           | A component library that runs in Storybook                                               |
| A Drupal theme                      | Your site's `themes/custom` folder        | A theme built on [Emulsify Drupal](https://github.com/emulsify-ds/emulsify-drupal)       |
| A WordPress theme                   | Your site's `wp-content/themes` folder    | A child theme of [Emulsify WordPress](https://github.com/emulsify-ds/emulsify-wordpress) |
| A library to share between projects | Any folder, with `emulsify system create` | A repository your other projects can install from                                        |

[More about starting a project](./docs/project-initialization.md)

## What you get

- **No setup to get through.** New projects come with Storybook, a fast [Vite](https://vite.dev/) build, Sass, linting and accessibility checks that already work together.
- **Components from day one.** Start with buttons, forms, cards, menus, tabs and more, instead of building them again for every site.
- **Code that's yours.** Components are copied into your project. Restyle them, rewrite them or throw them out.
- **Updates that respect your changes.** When a library improves, bring in the new version. The CLI keeps the files you've edited and lists them, so you can compare. [How updates work](./docs/systems.md#reinstall-or-update-a-system)
- **Twig, React or web components.** Write each component the way that suits it. They all open in the same Storybook. [Component types](./docs/components.md#generated-component-types)
- **More than one look.** Skins and colorways change the style and the colors, so the same components can carry different designs. [Skins and colorways](./docs/systems.md#choose-skins-and-colorways)
- **One library, many sites.** Turn your own components into a library, and install it in every project you run. Each site stays on brand. [Build your own library](./docs/systems.md#author-a-standalone-system)

Organizations that have built with Emulsify include Stanford University, Yale, Smith College and the Oregon Zoo. [See more](https://www.emulsify.info/).

## Start with Emulsify UI Kit

[Emulsify UI Kit](https://github.com/emulsify-ds/emulsify-ui-kit) is our component library, and the quickest way to get something on the screen. It comes with:

- More than 50 responsive components, from a single button to the parts of a whole page, built to meet WCAG 2.2 AA.
- Two skins and four colorways, so you can change the look and keep the components.
- Optional Storybook tools for designing a skin or a colorway of your own.

[Try the components in your browser](https://emulsify-ds.github.io/emulsify-ui-kit/) before you install anything.

The kit works in Drupal themes, in WordPress themes and in Storybook on its own. Using its templates in an application without a CMS is [still experimental](https://github.com/emulsify-ds/emulsify-ui-kit#standalone-twig).

The CLI calls a component library a _system_. That's why the command is `emulsify system install`.

## New in 2.6

Choose a skin, colorways and optional extras when you install a library. Update it later without losing your own changes. The CLI itself is quicker too, and starts in about a third of the time. Projects on Emulsify Core 4 can stay on Node.js 24. [Read the 2.6.0 release notes](./docs/releases/2.6.0.md)

## Learn more

| If you want to                                  | Read                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| Start a project, or use a starter of your own   | [Project initialization](./docs/project-initialization.md)                     |
| Install, update or remove a library             | [Systems](./docs/systems.md)                                                   |
| Add components, or create your own              | [Components](./docs/components.md)                                             |
| Change the files that new components start from | [Component templates](./docs/component-template-overrides.md)                  |
| Run the CLI in scripts or CI                    | [Non-interactive installation](./docs/systems.md#non-interactive-installation) |
| Look up a command or an option                  | [CLI reference](./docs/cli-reference.md)                                       |
| See everything                                  | [All documentation](./docs/README.md)                                          |

## All commands

Run `emulsify` to see this list in your terminal, or add `--help` to any command.

| Command                                     | What it does                                        |
| ------------------------------------------- | --------------------------------------------------- |
| `emulsify init [name] [path]`               | Start a project                                     |
| `emulsify system list`                      | See the built-in libraries                          |
| `emulsify system install [name]`            | Add a library to your project                       |
| `emulsify system create [name]`             | Start a library of your own                         |
| `emulsify system detach`                    | Disconnect the library and keep your components     |
| `emulsify component list`                   | See what's available and what you have              |
| `emulsify component install [name]`         | Add a component and the ones it depends on          |
| `emulsify component create [name]`          | Create a component of your own                      |
| `emulsify component eject-templates [type]` | Customize the files that new components start from  |
| `emulsify skin list`                        | See the skins you can use                           |
| `emulsify skin add <name>`                  | Install a skin                                      |
| `emulsify skin use <name>`                  | Switch to an installed skin                         |
| `emulsify skin remove <name>`               | Remove a skin you don't use                         |
| `emulsify colorway list`                    | See the colorways you can use                       |
| `emulsify colorway add <name...>`           | Install colorways                                   |
| `emulsify colorway remove [name...]`        | Remove colorways                                    |
| `emulsify extra list`                       | See the optional tools and guides a library offers  |
| `emulsify extra add <name...>`              | Install extras                                      |
| `emulsify extra remove [name...]`           | Remove extras                                       |
| `emulsify audit [...args]`                  | Check a project for problems, through Emulsify Core |
| `emulsify cache clear`                      | Clear the libraries the CLI has downloaded          |

## The Emulsify family

The CLI is the front door to a set of tools that work together:

- [Emulsify Core](https://github.com/emulsify-ds/emulsify-core) runs Storybook and the build inside every project.
- [Emulsify UI Kit](https://github.com/emulsify-ds/emulsify-ui-kit) is the component library.
- [Emulsify Drupal](https://github.com/emulsify-ds/emulsify-drupal) and [Emulsify WordPress](https://github.com/emulsify-ds/emulsify-wordpress) are the parent themes.

## How to contribute

Emulsify is open source, and you don't have to write code to help.

- **Found a bug, or have an idea?** [Open an issue](https://github.com/emulsify-ds/emulsify-cli/issues/new/choose).
- **Want to make the change yourself?** The [contributing guide](./CONTRIBUTING.md) explains how to set up the project, test your change and open a pull request.
- **Have a question?** Join our Slack community through [emulsify.info](https://www.emulsify.info/), where you'll also find guides and news.

Please follow our [code of conduct](./CODE_OF_CONDUCT.md). Thanks to everyone [who has contributed so far](./docs/contributors.md).

## License

Emulsify CLI is free software. You can redistribute it and change it under the
terms of the GNU General Public License, version 2 or, at your option, any later
version.

See [LICENSE](./LICENSE) for the full text.
