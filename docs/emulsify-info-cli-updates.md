# Emulsify CLI Website Usage Copy

This file contains copy-ready usage content for the `emulsify.info` Emulsify CLI page. The fuller source documentation lives in the adjacent docs:

- [CLI Reference](./cli-reference.md)
- [Project Initialization](./project-initialization.md)
- [Systems](./systems.md)
- [Components](./components.md)
- [Component Template Overrides](./component-template-overrides.md)

## Installation

Emulsify CLI requires Node.js 24 or newer.

Install Emulsify CLI globally from npm:

```bash
npm install -g @emulsify/cli
```

## What's New in 2.6

- **Choose what to install.** The guided `emulsify system install` offers
  [skins and colorways](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#choose-skins-and-colorways) and
  [extras](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#choose-extras) when the system declares them.
  Use `--skin`, `--colorways` and `--extras` in scripts. On a first install,
  `--all` selects every component without adding extras. Change your
  choices later with `emulsify skin`, `emulsify colorway` and `emulsify extra`.
- **Keep your edits.** [Reinstalls](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#reinstall-or-update-a-system)
  update untouched files, restore missing files the system still supplies
  and list the edited files they keep. Commit `emulsify.lock.json` with
  `project.emulsify.json`. Ctrl-C rolls back file changes before the CLI
  commits the lock. After a hard stop, [retry on the same computer](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#interrupted-installs).
- **Check compatibility.** An incompatible Node.js or package version stops
  `system install` before project files change. If the CLI can't determine a
  package version, it warns and continues. System authors can declare
  [requirements](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#package-requirements) with `requires`.
  Set `"minimumCliVersion": "2.6.0"` when using the new manifest fields.
- **See what's installed.** `emulsify component list` marks components in
  the install lock. Use `--installed` to list only those or `--json` for
  [both lists](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#list-installed-components).
- **Use Emulsify Core 5.** The CLI accepts `system.skin` in `project.emulsify.json`.
  With Core 4 or later, new [Twig and Twig SDC stories](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/components.md#twig-stories)
  from the built-in templates use `renderTwig()`.
- **Faster startup and installs.** In our [benchmark](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/development.md#benchmark-the-cli)
  against 2.5.0, the median time for `emulsify --version` fell from 106.3 ms
  to 34.9 ms. `init` and `system install` download one revision for a branch
  or tag. Commit IDs still use a [full clone](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/systems.md#checkout-and-cache).
- **License.** The package now declares `GPL-2.0-or-later`. The license text
  is unchanged.

**Upgrading from 2.5.1?** The CLI requires Node.js 24 or later. Core 5.0.0
requires Node.js 26.13.0 or later. If your Core project still uses CLI 2.5.1,
run `npm update @emulsify/cli` before selecting a skin. Detach a configured
system before reinstalling it. Without an install lock, the CLI keeps existing
files that differ from the system's copies. Review the report before using
`--discard-changes`. See the
[2.6.0 release notes](https://github.com/emulsify-ds/emulsify-cli/blob/v2.6.0/docs/releases/2.6.0.md#when-you-update) for the upgrade steps.

## Commands

| Command                                     | Alias                         | Description                                                       |
| ------------------------------------------- | ----------------------------- | ----------------------------------------------------------------- |
| `emulsify init [name] [path]`               |                               | Initializes an Emulsify project from a starter.                   |
| `emulsify audit [...args]`                  |                               | Runs the project-installed Emulsify Core audit.                   |
| `emulsify system list`                      | `emulsify system ls`          | Lists built-in systems available for installation.                |
| `emulsify system install [name]`            |                               | Installs a system in the current Emulsify project.                |
| `emulsify system create [name]`             |                               | Creates a standalone component-system repository.                 |
| `emulsify system detach`                    |                               | Detaches the system and keeps project components.                 |
| `emulsify skin list`                        |                               | Lists installed and available skins.                              |
| `emulsify skin use <name>`                  |                               | Switches to an installed skin, or to `none`.                      |
| `emulsify skin add <name>`                  |                               | Installs a skin, its ancestors, and its assets.                   |
| `emulsify skin remove <name>`               |                               | Removes an inactive, unmodified skin.                             |
| `emulsify colorway list`                    |                               | Lists installed, available, and project-managed colorways.        |
| `emulsify colorway add <name...>`           |                               | Installs one or more colorways.                                   |
| `emulsify colorway remove [name...]`        |                               | Removes unmodified colorways.                                     |
| `emulsify extra list`                       | `emulsify extras list`        | Lists installed and available extras by group.                    |
| `emulsify extra add <name...>`              | `emulsify extras add`         | Installs extras and any missing components they need.             |
| `emulsify extra remove [name...]`           | `emulsify extras remove`      | Removes unmodified extras and keeps their components.             |
| `emulsify component list`                   | `emulsify component ls`       | Lists available components and marks installed ones.              |
| `emulsify component install [name]`         | `emulsify component i [name]` | Installs one component from the installed system and variant.     |
| `emulsify component create [name]`          | `emulsify component c [name]` | Creates a local component in the current Emulsify project.        |
| `emulsify component eject-templates [type]` |                               | Writes editable built-in templates into the current project.      |
| `emulsify cache clear`                      |                               | Clears locally cached system repositories.                        |

Run `emulsify <command> --help` for current options.

`emulsify audit [...args]` is a convenience façade for the
project-installed `@emulsify/core` package. It forwards arguments, standard
streams, and exit status to Core's `emulsify-audit` executable.
`emulsify-audit` remains the canonical Core-owned machine interface, including
its checks, findings, JSON schema, documentation, output, and exit behavior.
See the
[Emulsify Core audit documentation](https://github.com/emulsify-ds/emulsify-core/blob/main/docs/audit.md).

## Initialize A Project

`emulsify init [name] [path]` clones a starter, writes `project.emulsify.json`, installs dependencies, runs the starter init hook when present, records starter files in `emulsify.lock.json` and removes the starter Git history.

Options:

- `--machineName <machineName>`: Sets the machine-friendly project name. When omitted, Emulsify CLI derives it from the project name.
- `--starter <repository>`: Uses a specific starter repository.
- `--checkout <commit/branch/tag>`: Checks out a specific starter commit, branch, or tag.
- `--platform <platform>`: Sets the project platform when auto-detection is unavailable or should be overridden. Built-in platforms are `drupal`, `wordpress`, and `none`.
- `--yes`: Accepts default init values for missing options without prompting.

Built-in starter repositories:

- `https://github.com/emulsify-ds/emulsify-starter`
- `https://github.com/emulsify-ds/emulsify-drupal-starter`
- `https://github.com/emulsify-ds/emulsify-wordpress-starter`

Examples:

```bash
emulsify init "My Project" ./projects --platform none
emulsify init "My Theme" ./web/themes/custom --platform drupal --yes
emulsify init "My Theme" ./wp-content/themes --platform wordpress
emulsify init "My Project" ./projects --platform none --starter https://github.com/emulsify-ds/emulsify-starter --checkout main
```

When WordPress is auto-detected, Emulsify initializes child themes into the detected themes directory, such as `wp-content/themes/<machine-name>` or `web/app/themes/<machine-name>` for Bedrock.

## Systems

`emulsify system list` lists the built-in systems that Emulsify CLI can install. `emulsify system ls` is the same command.

```bash
emulsify system list
emulsify system ls
```

Built-in systems in this CLI version:

- `compound`
- `emulsify-ui-kit`

`emulsify system install [name]` installs a system in the current Emulsify project. Run it without a name in an interactive terminal to choose a system and review the installation. A named install selects required components and their dependencies by default. To update an installed system, run `emulsify system detach` first. This keeps the installed files and the install lock.

System variants can declare platform compatibility with values such as `"wordpress"`, `"drupal || wordpress"`, or generic `"none"`. Project configuration uses only concrete `project.platform` values: `drupal`, `wordpress`, or `none`.

Options:

- `--repository <repository>`: Installs a system from a specific Git repository. Custom repository URLs must end in `.git`.
- `--checkout <commit/branch/tag>`: Checks out a specific system commit, branch, or tag. This is required when `--repository` is used.
- `--all`: Installs every component. Choose extras separately.
- `--skin <name|none>` selects a skin or skips skins. The default comes from the system.
- `--colorways <all|none|names>` installs all colorways by default, skips them with `none` or selects a comma-separated list of names.
- `--discard-changes` lists conflicting files before replacing or deleting them. The CLI asks for confirmation unless you pass `--yes`.
- `--extras <all|none|names>`: Selects optional assets from a variant that offers them. Pass `all`, `none`, or a comma-separated list of extra and group names. A first install starts with no extras selected.

Examples:

```bash
emulsify system install compound
emulsify system install compound --all
emulsify system install --repository https://github.com/example/example-system.git --checkout v1.0.0
```

## Components

`emulsify component list` groups available components by structure and marks
installed ones. Use `--installed` to show only installed components or
`--json` for both lists of names. `emulsify component ls` is an alias.

```bash
emulsify component list
emulsify component ls
emulsify component list --installed
emulsify component list --json
```

`emulsify component install [name]` installs one component from the installed system and variant. `emulsify component i [name]` is the same command.

Options:

- `--force` reinstalls a component without the destination prompt. The CLI still keeps your edits.
- `--discard-changes` allows the CLI to replace or delete conflicting files after confirmation. `--yes` skips confirmation.
- `--all`: Installs all available components instead of one named component.
- `--dry-run`: Previews planned component installs, dependencies, destinations, and overwrite behavior without copying or removing files.

Examples:

```bash
emulsify component install card
emulsify component install card --dry-run
emulsify component i accordion --force
emulsify component install --all
```

`emulsify component create [name]` creates a local component in the current Emulsify project. `emulsify component c [name]` is the same command.

Options:

- `--directory <directory>`: Sets the variant structure where the component is created.
- `--type <type>`: Sets the component type. Supported values are `twig`, `twig-sdc`, `react`, and `web-component`.
- `--format <format>`: Deprecated compatibility alias. `default` maps to `twig`; `sdc` maps to `twig-sdc`, and both print a warning.
- `--force`: Replaces an existing component without an overwrite confirmation prompt.
- `--yes`: Compatibility alias for `--force`.
- `--dry-run`: Previews the destination and generated files without writing, removing, or creating files.

In the interactive wizard, Twig is always available, Twig SDC is shown only
for Drupal projects, and React and Web Component are shown when the project's
`package.json` declares `@emulsify/core`. The wizard explains why choices were
omitted and skips the type prompt when Twig is the only suitable choice.
Explicit `--type` values are always honored; requesting React or Web Component
without a detected Core dependency warns and proceeds.

In non-interactive environments, pass both `--directory` and `--type`.

Examples:

```bash
emulsify component create promo-card --directory molecules --type twig
emulsify component create teaser --directory molecules --type twig-sdc --force
emulsify component create promo-card --directory molecules --type react
emulsify component create promo-card --directory molecules --type web-component
emulsify component create promo-card --directory molecules --type twig --dry-run
```

Generated artifact sets:

- `twig`: `.twig`, `.scss`, `.yml`, and `.stories.js`.
- `twig-sdc`: `.twig`, `.scss`, `.component.yml`, `.js`, and `.stories.js`.
- `react`: `.jsx`, `.scss`, and `.stories.jsx`; stories use standard Storybook React support.
- `web-component`: `.js`, `.scss`, and `.stories.js`; stories use Emulsify Core's `renderWebComponent` helper.

React and Web Component scaffolds do not include a Twig file. Web Component
tag names must contain a hyphen. A hyphenated filename is used directly;
otherwise the project machine name is prefixed, so `card` in `acme-theme`
becomes `<acme-theme-card>`. The wizard confirms and can override the tag.
Non-interactive creation derives and validates it.

## Component Template Overrides

Projects can override the built-in `component create` templates by adding component template override files under `.cli/templates/` at the Emulsify project root. Overrides replace only the known artifacts that Emulsify CLI already generates; they do not add extra files or change which files are created.

Twig component overrides:

- `.cli/templates/twig/component.twig`
- `.cli/templates/twig/component.scss`
- `.cli/templates/twig/component.yml`
- `.cli/templates/twig/component.stories.js`

Twig SDC component overrides:

- `.cli/templates/twig-sdc/component.twig`
- `.cli/templates/twig-sdc/component.scss`
- `.cli/templates/twig-sdc/component.component.yml`
- `.cli/templates/twig-sdc/component.js`
- `.cli/templates/twig-sdc/component.stories.js`

React component overrides:

- `.cli/templates/react/component.jsx`
- `.cli/templates/react/component.scss`
- `.cli/templates/react/component.stories.jsx`

Web Component overrides:

- `.cli/templates/web-component/component.js`
- `.cli/templates/web-component/component.scss`
- `.cli/templates/web-component/component.stories.js`

For each Twig artifact, the CLI checks `twig/` and, if that artifact is absent,
the legacy `default/` alias. For Twig SDC it checks `twig-sdc/` and then the
legacy `sdc/` alias under the same rule. The fallback is resolved per artifact,
so partial legacy override sets continue working. If neither path contains the
artifact, the built-in template is used.

Canonical override files use namespaced tokens so ordinary Twig variables are
not rewritten by the CLI:

- `__EMULSIFY_filename__`
- `__EMULSIFY_className__`
- `__EMULSIFY_camelName__`
- `__EMULSIFY_pascalName__`
- `__EMULSIFY_snakeName__`
- `__EMULSIFY_humanName__`
- `__EMULSIFY_directory__`
- `__EMULSIFY_directoryTitle__`
- `__EMULSIFY_type__`
- `__EMULSIFY_tagName__`
- `__EMULSIFY_format__`
- `__EMULSIFY_formatLabel__`

`__EMULSIFY_type__` contains the canonical type.
`__EMULSIFY_tagName__` contains the validated Web Component tag and is empty
for the other types. For compatibility, `__EMULSIFY_format__` remains
`default` for Twig and `sdc` for Twig SDC; it contains `react` or
`web-component` for the new types. The legacy `default/` and `sdc/` aliases
continue to render the seven double-brace tokens supported in v2.3.

If an override is unavailable, the built-in template is used. If an override
exists but is empty, it is ignored and a warning is logged. Unknown tokens are
left unchanged and logged as warnings. Partial override sets are supported.
