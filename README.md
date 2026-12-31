[![Emulsify Design System](https://user-images.githubusercontent.com/409903/170579210-327abcdd-2c98-4922-87bb-36446a4cc013.svg)](https://www.emulsify.info/)
![npm](https://img.shields.io/npm/dm/@emulsify/cli?style=flat-square)

# Emulsify CLI

Build and use component systems in Drupal, WordPress, or standalone front ends.

## Requirements

Emulsify CLI requires Node.js 24 or newer.

## Installation

Install Emulsify CLI globally from [npm](https://www.npmjs.com/package/@emulsify/cli):

```bash
npm install -g @emulsify/cli
```

Run the current command help at any time:

```bash
emulsify
emulsify --help
```

## What's New in 2.6

- `system install` checks the system's [package requirements](./docs/systems.md#package-requirements)
  before changing the project. If a version is incompatible, the CLI prints
  the npm command to fix it and explains how to choose an earlier system.
- `init` and `system install` download only the requested branch or tag at
  depth one. Commit IDs still get a [full clone](./docs/systems.md#checkout-and-cache).
- `component list` marks installed components. Use `--installed` to see just
  those components or `--json` for [both lists](./docs/systems.md#list-installed-components).
- Choose a skin and colorways during `system install` with `--skin` and
  `--colorways`. Use `emulsify skin` to switch or manage installed skins and
  `emulsify colorway` to list, add, or remove colorways. [System install options](./docs/systems.md#choose-skins-and-colorways)
- `emulsify theme` and `--themes` remain migration aliases for `emulsify colorway`
  and `--colorways`. [Colorway commands](./docs/cli-reference.md#colorway-list)
- Choose tools, guides, or other optional assets with `system install --extras`.
  Use `emulsify extra` to list, add, or remove them later. [Choose Extras](./docs/systems.md#choose-extras)
- System and component reinstalls preserve edits and restore missing files that
  still belong to the installation. Commit `emulsify.lock.json` alongside
  `project.emulsify.json`. [Install lock](./docs/configuration.md#install-lock)
- Emulsify CLI is licensed under `GPL-2.0-or-later`. [License](#license)

## Quick Start

Create a Drupal starter project, install a system, and add components:

```bash
emulsify init "My Theme" ./web/themes/custom --platform drupal
cd ./web/themes/custom/my_theme
emulsify system install
emulsify component list
emulsify component list --installed
emulsify component install card
emulsify component create promo-card --directory molecules --type twig
```

For systems that offer skins, use `emulsify skin list` to see your choices,
`emulsify skin add <name>` to install a package, `emulsify skin use <name>` to
select it, and `emulsify skin remove <name>` to remove an inactive skin.
Use `emulsify skin use none` to build without a skin. Restart your development
build and Storybook after switching. Systems that declare `skins.moduleDirectory`
install the selected skin modules beside their components. See
[skins and colorways](./docs/systems.md#declare-skins-and-colorways).

Built-in platforms are `drupal`, `wordpress`, and `none`. For WordPress child themes, use the WordPress platform and starter:

```bash
emulsify init "My Theme" ./wp-content/themes --platform wordpress
```

When WordPress is auto-detected, Emulsify initializes child themes into the detected themes directory, such as `wp-content/themes/my-theme` or `web/app/themes/my-theme` for Bedrock.

To author a standalone, distributable component system, run `system create`
outside or inside any project. The target directory is created beneath the
selected parent directory:

```bash
emulsify system create "My System" --directory ./systems --platform "drupal || wordpress" --git
```

This creates `./systems/my-system` with valid system and variant configuration,
an installable `example-card` component, repository documentation, a
`.gitignore`, and a license placeholder to replace before distribution.
Unless overridden, its required URL metadata uses obvious, schema-valid
`https://TODO.invalid/...` placeholders that must also be replaced before
publishing.

Set `minimumCliVersion` in `system.emulsify.json` to declare the earliest CLI
version your system supports. Use a top-level `requires` map for packages a
project needs before installation, such as `"requires": { "@emulsify/core": ">=5.0.0" }`.
See the adoption rule for `npmDependencies` in the
[system configuration guide](./docs/systems.md#system-repository-shape).

Add `--dry-run` to preview the normalized target, every generated file, and
whether Git would be initialized without changing the filesystem.

When components installed from another system have evolved into the basis of
your own, detach the configured system before authoring a replacement:

```bash
emulsify system detach
```

Detaching removes only the `system` and `variant` entries from
`project.emulsify.json`. Components, project assets, and the cached system
repository stay in place. Run `system create` to scaffold a new system
repository, then move or copy the preserved components into that scaffold and
update `system.emulsify.json`; `system create` does not import them
automatically.

Interactive terminals can run `emulsify component create` with no arguments to
walk through the component name, type, and directory prompts. The type picker
always offers Twig, offers Twig SDC in Drupal projects, and offers React and Web
Component scaffolds when the project's `package.json` declares
`@emulsify/core`. When a choice is unavailable, the wizard explains why; when
Twig is the only suitable choice, it skips the one-item prompt. Likewise,
`emulsify component install` with no name presents the components available in
the installed system variant plus an explicit choice to install all components.

To customize component scaffolds, copy the CLI's built-in templates into the
project, then edit the resulting files under `.cli/templates/`:

```bash
emulsify component eject-templates twig
```

Run the command without a type in an interactive terminal to select one or more
component types. Use `--all` to eject every type non-interactively. Existing
overrides are protected unless `--force` is passed.

Prompts only run when standard input is a TTY. In CI, scripts, and commands with
piped or redirected input, provide every required positional argument and flag;
the CLI exits with an actionable error instead of waiting for input:

```bash
emulsify init "My Theme" ./web/themes/custom --platform drupal --yes
emulsify system create my-system --directory ./systems --platform none --git
emulsify system create my-system --directory ./systems --platform none --git --dry-run
emulsify system install compound
emulsify component install card --force
# Or install every available component:
emulsify component install --all
emulsify component create promo-card --directory molecules --type twig --force
emulsify component create card --directory molecules --type web-component --tag-name acme-card
emulsify component eject-templates --all
emulsify system detach --yes
```

For component installation, provide either a component name or `--all`. Use
`--force` to reinstall without the destination prompt. Use `--skip-npm` with
`component install` or `system install` to report the
[npm packages](./docs/components.md#npm-packages) and install them later.
For component creation, provide the positional name plus `--type` and
`--directory`, and use `--force` when an existing generated component should be
replaced. The existing
`-y, --yes` form remains available as a compatibility alias. Explicit
`--type` values are honored even when project detection would hide that choice
from the wizard. The deprecated `--format default` and `--format sdc` forms
remain available as aliases for `--type twig` and `--type twig-sdc`,
respectively, and print a deprecation warning. Web Components derive their tag
name from the component and project names; pass `--tag-name` to override it,
including when the derived value would be invalid in a non-interactive run.
For template ejection, provide the component type or `--all` outside a TTY; use
`--dry-run` to preview paths and `--force` only when existing customizations
should be replaced.

## Documentation

Detailed documentation lives in [docs](./docs/README.md).

| Topic                                                                  | Use This When                                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [CLI Reference](./docs/cli-reference.md)                               | Looking up commands, aliases, options, and examples.                            |
| [Project Initialization](./docs/project-initialization.md)             | Creating a new Emulsify project from a starter.                                 |
| [Systems](./docs/systems.md)                                           | Listing, installing, detaching, or authoring component systems.                 |
| [Components](./docs/components.md)                                     | Listing, installing, dry-running, or creating components.                       |
| [Project Configuration](./docs/configuration.md)                       | Understanding `project.emulsify.json`, variants, and structure mappings.        |
| [Component Template Overrides](./docs/component-template-overrides.md) | Ejecting and customizing files used by `emulsify component create`.             |
| [Hooks And Cache](./docs/hooks-and-cache.md)                           | Understanding starter hooks, system hooks, and local repository cache behavior. |
| [Development](./docs/development.md)                                   | Setting up this repository and running local checks.                            |
| [Release](./docs/release.md)                                           | Understanding CI, semantic-release, and npm publishing.                         |

## Command Overview

| Command                                     | Alias                         | Description                                                       |
| ------------------------------------------- | ----------------------------- | ----------------------------------------------------------------- |
| `emulsify init [name] [path]`               |                               | Initializes an Emulsify project from a starter.                   |
| `emulsify audit [...args]`                  |                               | Runs the project-installed Emulsify Core audit.                   |
| `emulsify system list`                      | `emulsify system ls`          | Lists built-in systems available for installation.                |
| `emulsify system create [name]`             |                               | Creates a standalone component-system repository.                 |
| `emulsify system install [name]`            |                               | Installs a system in the current Emulsify project.                |
| `emulsify system detach`                    |                               | Detaches the system and keeps project components.                 |
| `emulsify skin list`                        |                               | Lists installed and available skins.                              |
| `emulsify skin use <name>`                  |                               | Switches to an installed skin, or to `none`.                      |
| `emulsify skin add <name>`                  |                               | Installs a skin, its ancestors, and its assets.                   |
| `emulsify skin remove <name>`               |                               | Removes an inactive, unmodified skin.                             |
| `emulsify colorway list`                    | `emulsify theme list`         | Lists installed, available, and project-managed colorways.        |
| `emulsify colorway add <name...>`           | `emulsify theme add`          | Installs one or more colorways.                                   |
| `emulsify colorway remove [name...]`        | `emulsify theme remove`       | Removes unmodified colorways.                                     |
| `emulsify extra list`                       | `emulsify extras list`        | Lists installed and available extras by group.                    |
| `emulsify extra add <name...>`              | `emulsify extras add`         | Installs extras and any missing components they need.             |
| `emulsify extra remove [name...]`           | `emulsify extras remove`      | Removes unmodified extras and keeps their components.             |
| `emulsify component list`                   | `emulsify component ls`       | Lists available components and marks installed ones.              |
| `emulsify component install [name]`         | `emulsify component i [name]` | Installs one component from the installed system and variant.     |
| `emulsify component create [name]`          | `emulsify component c [name]` | Creates a local component in the current Emulsify project.        |
| `emulsify component eject-templates [type]` |                               | Writes editable built-in templates into the current project.      |
| `emulsify cache clear`                      |                               | Clears locally cached system repositories.                        |

`emulsify audit` is a convenience façade. The project-installed
`@emulsify/core` package remains the owner of the canonical `emulsify-audit`
machine interface, checks, findings, JSON schema, output, and exit behavior.
See the [CLI reference](./docs/cli-reference.md#audit) and
[Core audit documentation](https://github.com/emulsify-ds/emulsify-core/blob/develop/docs/audit.md).

## License

Emulsify CLI is free software. You can redistribute it and change it under the
terms of the GNU General Public License, version 2 or, at your option, any later
version.

See [LICENSE](./LICENSE) for the full text.

## Contributors

See [Contributors](./docs/contributors.md).
