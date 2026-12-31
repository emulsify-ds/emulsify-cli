# Components

Component commands use the system and variant recorded in `project.emulsify.json`. Run them from the project root or any child directory inside an initialized Emulsify project.

## List Available Components

```bash
emulsify component list
emulsify component ls
emulsify component list --installed
emulsify component list --json
```

The command loads the selected variant and groups components by structure.
The `installed` marker comes from the [install lock](./configuration.md#install-lock).
Notes also show required components and any component or npm dependencies.

```text
components  ·  3 components  ·  1 required
  button        installed  ·  required
  slider        npm swiper
  slider-story  needs slider
```

Use `--installed` for the components the CLI installed. A project-created
folder alone does not count. Without a lock for the current system, the
installed list is empty.

For scripts, `--json` returns both lists of names in manifest order.
`available` includes the installed components.

```json
{"available":["button","slider","slider-story"],"installed":["button"]}
```

## Install One Component

```bash
emulsify component install card
emulsify component i card
```

The command installs the named component from the cached system into the project-relative directory defined by the selected variant structure.

During installation, the CLI replaces the system name prefix in quoted
component IDs with `project.machineName`. This applies to Drupal, WordPress,
and generic (`project.platform: "none"`) projects with a compatible system
variant. For example, `'emulsify-ui-kit:cta'` becomes `'my_theme:cta'` for the
Drupal machine name `my_theme` or `'my-theme:cta'` for the WordPress machine
name `my-theme`. The rewrite applies to single- and double-quoted IDs in
`.twig`, `.js`, `.mjs`, `.md`, and `.mdx` files. When the CLI rewrites
references, it reports how many it changed.

In an interactive terminal, you can omit the name:

```bash
emulsify component install
```

The CLI presents the components actually available in the installed system
variant, along with an explicit choice to install all available components.

If the component declares dependencies, those dependencies are installed too.

```json
{
  "name": "card",
  "structure": "molecules",
  "dependency": ["images", "text", "links", "buttons"]
}
```

Installing `card` also installs its dependencies.

## Reinstall A Component

If the destination exists, `component install` asks whether to reinstall.

```bash
emulsify component install card
```

Use `--force` to reinstall without the destination prompt. The CLI uses
[`emulsify.lock.json`](./configuration.md#install-lock) to keep edits and
extra project files, restore missing files, and update or remove unchanged
files according to the incoming component. A file already matching the new
copy counts as unchanged. The report lists kept files and the cached system
paths available for comparison.

```bash
emulsify component install card --force
```

Use `--all` to install every component in the selected variant with the same
reinstall behavior.

```bash
emulsify component install --all
```

Use `--discard-changes` to reinstall and explicitly replace or delete
conflicting files. The CLI shows the affected paths and asks for confirmation.
`--yes` accepts that list without prompting.

```bash
emulsify component install card --discard-changes
```

Choose colorways with [`system install --colorways`](./cli-reference.md#system-install).
Use [`emulsify colorway`](./cli-reference.md#colorway-list) to list, add, or
remove them later.

## Non-Interactive Installation

Prompts only run when standard input is a TTY. In CI, scripts, and commands with
piped or redirected input, provide either a component name or `--all`; otherwise
the command exits with an actionable error instead of waiting for input.

If a named component destination already exists, the non-interactive command
requires `--force` to reinstall with project changes preserved. Pass both
`--discard-changes` and `--yes` to discard the reported edits in a script.

```bash
emulsify component install card --force
```

## Dry Runs

Use `--dry-run` to preview component and npm package installation without
making project changes. Provide a component name or `--all`. You can include
`--discard-changes` to preview which edits that option would discard.

```bash
emulsify component install card --dry-run
emulsify component install --all --dry-run
```

Dry-run output includes:

| Output                | Meaning                                                                         |
| --------------------- | ------------------------------------------------------------------------------- |
| Dependencies          | Components that will be installed because the target component depends on them. |
| Destination           | Project path where each component would be copied.                              |
| Destination exists    | Whether the destination currently exists.                                       |
| Real run would        | Whether the real command would copy, merge, or prompt.                           |
| Files                 | Which files would be added, updated, kept, restored, left unchanged, or deleted. |
| Component ID rewrites | Destination files where component IDs would be rewritten.                       |
| npm packages          | Packages that would be added, are already satisfied, or need attention.         |

## npm packages

A system can declare [npm packages for each component](./systems.md#system-repository-shape).
The CLI resolves all overwrite choices before copying components. It checks the
packages declared by the components selected for copying, including their
selected component dependencies. An all-components install checks the entire
variant, and a dry run previews all potential copies and their packages.
`system install` checks the components included in the selected scope.

Before adding packages, the CLI shows the packages, exact ranges, requesting
components, and package manager. Choose **No** at the npm prompt or pass
`--skip-npm` to copy components and get an install command for later. Pass
`-y, --yes` to accept the packages without prompting. Outside an interactive
terminal, use `--yes` or `--skip-npm` when packages would be added. In guided
`system install`, the final review confirms the whole install.

The install summary shows the status of each package.

| Status                  | What it means                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Added                   | The CLI added the missing package to `dependencies` in the project's `package.json`.                                                |
| Already in package.json | An existing spec in `dependencies` or `devDependencies` fits the required range.                                                   |
| Needs attention         | A declaration cannot satisfy the requirement. The CLI keeps it and explains how to update it.                                     |

When several components require the same package, the CLI uses the range they
have in common. An entry in `peerDependencies` produces a warning. If a package
is listed in `optionalDependencies`, move it to `dependencies` or
`devDependencies` to make it required. An optional entry can override a direct
dependency with the same name. See [npm’s package.json reference](https://docs.npmjs.com/cli/configuring-npm/package-json/#optionaldependencies).

For npm projects, the CLI runs `npm install --ignore-scripts` once when it adds
packages. If a package needs its lifecycle scripts, run `npm rebuild` from
the project root. For pnpm, Yarn, and Bun projects, the CLI records the
dependencies and prints the matching install command for you to run. When the
project has no `packageManager` field, the CLI checks for pnpm, Yarn, and Bun
lockfiles before npm lockfiles and defaults to npm if it finds none.

A component that needs npm packages requires a valid `package.json` in the
project root. The CLI commits its file merge, project config updates,
`emulsify.lock.json`, and any new `package.json` dependency entries together.
A failure in that transaction restores the previous project files. npm runs
after the transaction commits. If npm fails, the project files, configuration,
lock, and dependency entries stay in place. Run `npm install --ignore-scripts`
in the project root to finish. The lock already records the files the CLI
installed.

`--skip-npm` and `--dry-run` warn about invalid npm declarations and report any
valid declarations that remain. On `component install`, `--dry-run` also previews
any missing or invalid `package.json` alongside the planned component copies.

```bash
emulsify component install slider --dry-run
emulsify component install slider --skip-npm
emulsify component install slider --yes
```

## Create A Local Component

`component create` generates a new component from built-in templates or project-level template overrides.

In an interactive terminal, run it without a name to start the complete wizard:

```bash
emulsify component create
```

The CLI prompts for a component name first. Invalid names are explained and
prompted again, after which the CLI prompts for any missing type and directory
values.

The type choices adapt to the current project. Twig is always available.
`twig-sdc` appears only when `project.platform` is `drupal`, because Single
Directory Components are a Drupal feature. React and Web Component choices
appear when the project's `package.json` declares `@emulsify/core`, which
indicates that Core's Storybook workspace is available. The wizard explains why
it omitted choices, and it skips the type prompt entirely when Twig is the only
suitable option.

This filtering applies only to the wizard. An explicit `--type` is always
honored. If React or Web Component is requested without a detected Core
dependency, the CLI warns and generates the component so monorepos and unusual
install layouts are not blocked.

```bash
emulsify component create promo-card --directory molecules --type twig
emulsify component c teaser --directory molecules --type twig-sdc
```

Component names may include letters, numbers, and single hyphens between words. The CLI derives reusable name forms from the input.

| Input           | Folder/File Prefix | CSS Class       | JavaScript Name | YAML Prefix     | Display Name    |
| --------------- | ------------------ | --------------- | --------------- | --------------- | --------------- |
| `featured-item` | `featured-item`    | `featured-item` | `featuredItem`  | `featured_item` | `Featured Item` |
| `featuredItem`  | `featured-item`    | `featured-item` | `featuredItem`  | `featured_item` | `Featured Item` |

The destination is:

```text
<project-root>/<structure.directory>/<component-filename>
```

For a Drupal variant structure named `base` with directory `components/00-base`, this command:

```bash
emulsify component create featured-item --directory base --type twig
```

Creates:

```text
components/00-base/featured-item
```

## Generated Component Types

Choose a type based on how the component should render and, for Drupal SDC,
how it should be packaged:

| Type            | Use It For                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| `twig`          | A standard Twig component that can be used across Emulsify platforms.                                |
| `twig-sdc`      | A Twig component packaged as a Drupal Single Directory Component.                                    |
| `react`         | A React component rendered with Storybook's standard React support.                                  |
| `web-component` | A browser-native custom element whose story uses Emulsify Core's `renderWebComponent` Storybook API. |

Twig components generate:

```text
<filename>.twig
<filename>.scss
<filename>.yml
<filename>.stories.js
```

Twig SDC components generate:

```text
<filename>.twig
<filename>.scss
<filename>.component.yml
<filename>.js
<filename>.stories.js
```

React components generate:

```text
<filename>.jsx
<filename>.scss
<filename>.stories.jsx
```

Web Components generate:

```text
<filename>.js
<filename>.scss
<filename>.stories.js
```

React and Web Component scaffolds do not generate Twig files.

### Twig Stories

With `@emulsify/core` 4 or later, the built-in `twig` and `twig-sdc` templates
generate a `Default` story using `renderTwig` from `@emulsify/core/storybook`.

- `twig` uses the component's YAML data as Storybook args.
- `twig-sdc` exposes `heading` and `content` as controls. Its `context` function
  maps them to the component's Twig variables, such as `card__heading` and
  `card__content`.

The CLI checks the installed Core version first. If Core is missing, it uses
the lowest version allowed by `package.json`. Older or unknown versions keep
the original story format. Freshly ejected templates follow the same rule.
Upgrading Core leaves existing stories and
[project template overrides](./component-template-overrides.md) untouched.

### Web Component Tag Names

Custom element tag names must contain a hyphen. For a component whose derived
filename already contains one, that filename becomes the tag name. For example,
`featured-item` generates `<featured-item>`.

For a single-word component, the CLI prefixes the filename with the project's
machine name. In a project whose machine name is `acme-theme`, `card` generates
`<acme-theme-card>`. The interactive wizard confirms the derived tag name and
lets you override it. Pass `--tag-name <tag-name>` to set the tag explicitly:

```bash
emulsify component create card --directory base --type web-component --tag-name acme-card
```

In non-interactive mode, the CLI otherwise derives the value silently and
validates it before writing files. Use `--tag-name` when a project machine name
cannot produce a valid derived tag. Explicit and derived tags follow the same
browser-compatible validation rules, and `--tag-name` is rejected for types
other than `web-component`.

## Create Dry Runs

Use `--dry-run` to preview component creation without writing files.

```bash
emulsify component create featured-item --directory base --type twig --dry-run
emulsify component create featured-item --directory base --type twig-sdc --dry-run
```

Dry-run output includes the selected type, structure path, parent directory,
final destination, whether the destination exists, and generated file paths.

## Non-Interactive Creation

Prompts only run when standard input is a TTY. In CI, scripts, and commands with
piped or redirected input, provide the positional component name plus both
`--type` and `--directory`; otherwise the command exits with an actionable
error instead of waiting for input:

```bash
emulsify component create featured-item --directory base --type twig
```

For compatibility with existing scripts, deprecated `--format default` maps to
`--type twig` and `--format sdc` maps to `--type twig-sdc`. Both legacy forms
print a deprecation warning.

Use `--force` when the command should replace an existing generated component
without asking. The existing `-y, --yes` form remains available as a
compatibility alias.

```bash
emulsify component create featured-item --directory base --type twig --force
```

## Template Overrides

Start a project override from the CLI's actual built-in templates:

```bash
emulsify component eject-templates twig
```

In an interactive terminal, omit the type to select one or more types. In a
non-interactive environment, provide one of `twig`, `twig-sdc`, `react`, or
`web-component`, or pass `--all` to eject every type. Do not combine a type
with `--all`. The command protects existing customizations unless `--force` is
passed, and `--dry-run` previews every destination without writing files.

Edit the resulting `.cli/templates/<type>/...` files. Then use `component
create` normally. See
[Component Template Overrides](./component-template-overrides.md) for template
resolution rules and supported tokens.
