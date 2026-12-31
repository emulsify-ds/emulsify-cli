# CLI Reference

Emulsify CLI installs as the `emulsify` binary.

```bash
emulsify
emulsify --help
emulsify <command> --help
emulsify --version
```

Use `-h` for `--help` or `-V` for `--version`.

The examples below reflect the command definitions in `src/index.ts` and the generated help from the built `dist/index.js` entry point.

## Commands

| Command                                     | Alias                         | Description                                                      |
| ------------------------------------------- | ----------------------------- | ---------------------------------------------------------------- |
| `emulsify init [name] [path]`               |                               | Initialize an Emulsify project from a starter.                   |
| `emulsify audit [args...]`                  |                               | Run the project-installed Emulsify Core audit.                   |
| `emulsify system list`                      | `emulsify system ls`          | List built-in systems available for installation.                |
| `emulsify system create [name]`             |                               | Create a standalone, distributable component system.             |
| `emulsify system install [name]`            |                               | Install a system in the current Emulsify project.                |
| `emulsify system detach`                    |                               | Detach the system and keep project components.                   |
| `emulsify skin list\|use\|add\|remove`     |                               | Manage skins for the installed system.                          |
| `emulsify colorway list\|add\|remove`      | `emulsify theme`              | Manage colorways for the installed system.                      |
| `emulsify extra list\|add\|remove`          | `emulsify extras`             | Manage optional extras by name or group.                         |
| `emulsify component list`                   | `emulsify component ls`       | List available components and mark installed ones.               |
| `emulsify component install [name]`         | `emulsify component i [name]` | Install a component from the installed system and variant.       |
| `emulsify component create [name]`          | `emulsify component c [name]` | Generate a new local component in the current project.           |
| `emulsify component eject-templates [type]` |                               | Write editable built-in component templates into the project.    |
| `emulsify cache clear`                      |                               | Clear locally cached system repositories.                        |

`emulsify components` is an alias for the canonical `emulsify component`
command group, and accepts the same component subcommands and options.

## `init`

```bash
emulsify init [name] [path]
```

Options:

| Option                               | Description                                                                                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `-m, --machineName <machineName>`    | Machine-friendly project folder and config name. If omitted, the CLI derives it from the project name. Drupal machine names use underscores. |
| `-s, --starter <repository>`         | Starter Git repository to clone.                                                                                                             |
| `-c, --checkout <commit/branch/tag>` | Starter commit, branch, or tag to check out after clone.                                                                                     |
| `-p, --platform <none\|drupal\|wordpress>` | Platform to use when auto-detection is unavailable or should be overridden.                                                              |
| `-y, --yes`                          | Accept default values for missing init options without prompting.                                                                            |

When `--platform` is not provided and the platform cannot be detected, interactive terminals prompt with `drupal`, `wordpress`, and `none`.

WordPress auto-detection creates child themes inside the detected themes directory:

- Standard WordPress: `wp-content/themes/<machine-name>`
- Bedrock: `web/app/themes/<machine-name>`

The built-in WordPress starter is `https://github.com/emulsify-ds/emulsify-wordpress-starter`.

Examples:

```bash
emulsify init "My Project" ./projects --platform none
emulsify init "My Theme" ./web/themes/custom --platform drupal
emulsify init "My Theme" ./wp-content/themes --platform wordpress
emulsify init "My Theme" ./web/themes/custom --platform drupal --machineName my_custom_theme
emulsify init "My Project" ./projects --starter https://github.com/emulsify-ds/emulsify-starter --checkout main --platform none
```

## `audit`

```bash
emulsify audit [args...]
```

This command is a convenience façade for the `emulsify-audit` executable
declared by the selected project's installed `@emulsify/core` package. It
resolves Core from `--root <dir>` when supplied, or from the current directory,
then forwards every argument plus stdin, stdout, stderr, and the Core process
exit status without decoration.

```bash
emulsify audit --help
emulsify audit --json
emulsify audit --root /path/to/project --json --fail-on warn
```

Core must be installed in the selected project. `emulsify-audit` remains the
canonical Core-owned machine interface; Core owns its audit checks, findings,
JSON schema, documentation, output, and exit behavior. See the
[Emulsify Core audit documentation](https://github.com/emulsify-ds/emulsify-core/blob/develop/docs/audit.md)
for the current contract and options.

## `cache clear`

```bash
emulsify cache clear
```

Removes all locally cached repository entries under `~/.emulsify/cache`. The command reports the number of cache buckets and entries removed, and succeeds when the cache is already empty.

Options:

| Option      | Description                                       |
| ----------- | ------------------------------------------------- |
| `--dry-run` | Report cache contents without removing any files. |

Examples:

```bash
emulsify cache clear --dry-run
emulsify cache clear
```

## `system list`

```bash
emulsify system list
emulsify system ls
```

Lists the built-in system names and repositories known to this CLI version.

## `system create`

```bash
emulsify system create [name]
```

Creates a standalone component-system repository. It does not require an
Emulsify project and does not change `project.emulsify.json`. The supplied name
is normalized to a lowercase, hyphenated machine name. The target is the
normalized name beneath the parent passed to `--directory`; for example,
`"My System" --directory ./systems` creates `./systems/my-system`.

Options:

| Option                                 | Description                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| `-d, --directory <directory>`          | Parent directory in which the normalized system directory is created.                |
| `-p, --platform <platform-expression>` | Variant target: `none`, a concrete platform, or a compound compatibility expression. |
| `--git`                                | Initialize a Git repository in the generated system.                                 |
| `--no-git`                             | Generate the system without initializing Git.                                        |
| `--homepage <url>`                     | Replace the generated `TODO.invalid` homepage metadata.                              |
| `--repository <url>`                   | Replace the generated `TODO.invalid` repository metadata.                            |
| `-y, --yes`                            | Accept defaults for every missing prompt value.                                      |
| `--dry-run`                            | Preview the target, generated files, and Git action without changing the filesystem. |

In an interactive terminal, missing name, parent directory, platform expression,
and Git choice are prompted. In a non-interactive environment, provide them as
arguments and flags or use `--yes`; the command exits with an actionable error
instead of waiting for input.

With `--yes`, missing values default to:

- Name: `custom-system`
- Parent directory: `./`
- Platform expression: `none`
- Git initialization: enabled

The generated homepage and repository metadata use the schema-valid reserved
placeholders `https://TODO.invalid/<name>` and
`https://TODO.invalid/<name>.git` unless `--homepage` or `--repository` is
provided. The `TODO.invalid` host is deliberately non-resolving and must be
replaced before publishing.

The command refuses to overwrite an existing target. A successful scaffold
contains:

```text
my-system/
├── .gitignore
├── LICENSE
├── README.md
├── system.emulsify.json
└── components/
    └── example-card/
        ├── example-card.scss
        ├── example-card.stories.js
        ├── example-card.twig
        └── example-card.yml
```

The generated `example-card` is marked as required, so installing the system
also proves that its component source layout is usable. `--git` additionally
creates the `.git/` metadata directory with `main` as the initial branch.

If your system requires a particular CLI version or newer, set
`minimumCliVersion` in the generated `system.emulsify.json`. See the
[system configuration guide](./systems.md#system-repository-shape).

Use `--dry-run` to inspect the normalized target, every generated file, and
whether Git would be initialized. If the target already exists, the preview
reports that a real run would refuse it; no directories, files, or Git metadata
are created.

Examples:

```bash
emulsify system create
emulsify system create "My System" --directory ./systems --platform none --git
emulsify system create shared-system --directory ./systems --platform "drupal || wordpress" --no-git
emulsify system create my-system --yes
emulsify system create my-system --directory ./systems --platform none --git --dry-run
emulsify system create my-system --directory ./systems --platform drupal --git \
  --homepage https://design.example.com/my-system \
  --repository https://github.com/example/my-system.git
```

## `system install`

```bash
emulsify system install [name]
```

Run without a name or repository in an interactive terminal to start the guided
installer. Choose the source, component set, and scope. If the variant declares
skins, colorways, or extras, choose those before the final review. The installer
shows them with their labels and descriptions and groups the extras by heading.

The source picker presents human-readable system names and descriptions:

```text
Which system?
❯ Compound              Accessible, tested components. Drupal, WordPress, plain.
  Emulsify UI Kit       Broader design-system starter kit.
  Bring your own        Install from a git repository you control.
  ────────────
  Cancel
```

After the selected system is downloaded and validated, the component-set picker
shows each variant in plain language with its raw platform expression in
parentheses. Compatible choices are ordered first, and the best match for the
current project is marked `Recommended` and selected by default. Each choice
also shows its total component count and how many are essential.

The scope picker offers:

- `Essentials only` — install components marked `required: true` and their
  declared dependencies.
- `Everything` — install every component in the selected component set.

Both choices include their component counts. The review shows the selected
system and checkout, repository source, component set, scope, design choices,
selected extras, component and asset destinations, and npm packages to add with
their ranges, requesting components, and package manager. The CLI asks for
confirmation before writing project configuration, copying components or
assets, installing packages, or running the project install hook. The selected
repository may already have been downloaded into the CLI cache for review.

```text
Install a component system                                Step 4 of 4

  System         Compound  ·  v2.3.1
  Source         github.com/emulsify-ds/compound
  Component set  Drupal
  Scope          Essentials only
  Will install   5 components  →  components/
                 2 asset folders  →  assets/, src/vendor/
  npm packages   none

? Install now? (Y/n)
```

Pass `-y, --yes` to display this final review and accept it without opening the
confirmation prompt. Earlier selections still go through the wizard unless you
supply the corresponding options.

Selecting `Bring your own` adds prompts for a repository URL or local path and a
checkout (branch, tag, or commit); the displayed step total expands to include
them. Selecting `Cancel`, or declining the final review, reports `System install
cancelled.` and leaves the project configuration and destinations unchanged.

Supplying a built-in name or both custom-repository flags starts a direct
install. The CLI selects a compatible variant unless you supply `--variant`.
The default scope includes essential components and any components needed by
selected extras. Pass `--all` to install every component. If packages
would be added, the CLI prompts for npm consent. Declining continues the system
install and prints a command to install the packages later.

Options:

| Option                               | Description                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `-r, --repository <repository>`      | Install from a remote Git repository or a local repository path. Remote URLs must end in `.git`.                                                 |
| `-c, --checkout <commit/branch/tag>` | Checkout to use. This is required when `--repository` is used.                                                                                   |
| `--variant <platform-expression>`    | Install the variant whose platform expression exactly matches this value. Quote compound expressions at the shell.                               |
| `-a, --all`                          | Install every component in the selected variant. Extras are selected separately. |
| `--skin <name\|none>`                | Install a skin and its ancestors, or use `none` to skip all skins. Defaults to the variant's default skin. |
| `--colorways <all\|none\|names>`      | Install all colorways, skip them, or name a comma-separated selection. Defaults to `all`. |
| `--themes <all\|none\|names>`         | Legacy alias for `--colorways`. Pass only one of these two options. |
| `--extras <all\|none\|names>`         | Install all extras, skip all extras, or pass a comma-separated mix of extra and group names. |
| `--discard-changes`                  | List conflicting project files and confirm replacing or deleting them. |
| `-y, --yes`                          | Accept the final guided review, npm package additions, and any explicit discard confirmation without prompting. |
| `--skip-npm`                         | Report the selected components' npm packages and print an install command for later.                                                              |

Prompts are never opened when standard input is not a TTY. A bare command fails
immediately with this guidance:

```text
No component system source was provided. Pass a built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.
```

For scripts and CI, pass a built-in name or pass both `--repository` and
`--checkout`. Supplying only one custom-repository option also fails immediately
and names the missing flag. The guided installer requires a TTY. In direct
installs that would add packages,
pass `--yes` to accept or `--skip-npm` to continue without them. See the
[npm package installation guide](./components.md#npm-packages).

Examples:

```bash
emulsify system install
# Interactive wizard with no final confirmation prompt:
emulsify system install --yes
emulsify system install compound
emulsify system install emulsify-ui-kit
emulsify system install compound --all
emulsify system install --repository https://github.com/example/example-system.git --checkout v1.0.0
emulsify system install --repository https://github.com/example/example-system.git --checkout v1.0.0 --variant wordpress
emulsify system install --repository /absolute/path/to/local-system --checkout v1.0.0
emulsify system install --repository /absolute/path/to/local-system --checkout v1.0.0 --skin none --colorways none --yes
emulsify system install --repository /absolute/path/to/local-system --checkout v1.0.0 --extras guides,icon-browser --yes
```

Before selecting a variant, the CLI checks the system's optional
`minimumCliVersion` and reports how to upgrade if the running CLI is older.

The CLI selects compatible variants using each variant's `platform` expression.

- `"platform": "wordpress"` matches WordPress projects.
- `"platform": "drupal || wordpress"` matches Drupal and WordPress projects.
- `"platform": "none"` is generic and can be installed by any concrete project platform.

Project configuration uses only concrete `project.platform` values: `drupal`, `wordpress`, or `none`. Only system variants use `||` expressions. A project with `project.platform: "none"` can install any component library system; when multiple variants are equally compatible, the CLI prompts in an interactive terminal or errors in non-interactive mode.

Pass `--variant` to choose an exact variant platform expression instead of automatic compatibility selection. Quote a shared expression at the shell, for example `--variant "drupal || wordpress"`.

Use each design flag with a variant that declares its corresponding choice.
You can combine `--skin` with a colorway selection. For colorways, pass either
`--colorways` or its legacy alias `--themes`. Reinstalling after detach uses the
[`emulsify.lock.json` install lock](./configuration.md#install-lock) to
preserve project edits and restore missing files. When the system supplies
rebuild instructions for an installed colorway, the CLI prints them for you
to run.

The `--extras` flag requires a variant that declares extras. Without it, a
direct first install leaves extras out and a reinstall updates the tracked extras.
The guided installer starts with the same selection and lets you change it.
Passing `--extras` skips the extras prompt. The CLI prints any group setup
instructions for the selected extras.

If the variant offers extras and a direct install without `--extras` leaves
none installed, the CLI lists the groups and their sizes. The guided installer
already offers these choices and skips this reminder.

```text
Optional extras: Tools (3), Guides (10). Run "emulsify extra list".
```

Removing an extra during reinstall stops if it would remove any of that
extra's edited files. The CLI lists the affected paths. Pass
`--discard-changes` to allow their removal, or keep the extra selected.
See [Choose Extras](./systems.md#choose-extras) for more about these selections.

## `system detach`

```bash
emulsify system detach
```

Detaches the configured component system from the current Emulsify project. The
command rewrites only `project.emulsify.json`, removing its top-level `system`
and `variant` entries while preserving every other configuration value.
Components, project assets, generated files, the install lock, and the cached
system repository stay available for a later reinstall.

Options:

| Option      | Description                                               |
| ----------- | --------------------------------------------------------- |
| `-y, --yes` | Confirm detachment without opening an interactive prompt. |

Interactive terminals ask for confirmation before changing the configuration.
Declining reports cancellation and leaves the project unchanged. When standard
input is not a TTY, omit `--yes` and the command fails immediately with a message
naming the flag instead of prompting or proceeding silently:

```bash
emulsify system detach --yes
```

The command also fails when no Emulsify project can be found or when the project
has no configured system; the latter is reported as a no-op rather than success.
After a successful detach, `emulsify system install` can configure a system
again. Use `emulsify cache clear` separately if all cached repositories should
be removed.

To turn refined project components into a system, detach first, run
`emulsify system create` to create a fresh repository, then move or copy the
preserved components into that scaffold and update its `system.emulsify.json`.
`system create` does not import project components automatically.

## `skin list`

List the system's skins, their installation status, the active skin, and
project-managed skins in the same locations.

```bash
emulsify skin list
```

## `skin use`

Set the active skin in `project.emulsify.json`. Choose an installed skin or
`none`. Restart the development build and Storybook after changing the
selection.

```bash
emulsify skin use air
emulsify skin use none
```

## `skin add`

Install a named system skin, its ancestors, and their assets. For systems that
place skin modules beside slots, this also installs the modules for components
and structure directories already installed from the system. Activate it
separately with `skin use`. Reinstalling keeps project edits unless you use
`--discard-changes` and confirm the listed files. `-y, --yes` accepts that
confirmation without prompting.

```bash
emulsify skin add air
```

## `skin remove`

Remove a system-installed skin, its modules, and its unshared assets. The
command refuses to remove the active skin, a skin required by another installed
skin, edited installed files, or project-created files in the skin package or
its declared asset paths. It lists the files that prevent removal. Untracked
files beside skin slots stay in place.

```bash
emulsify skin use none
emulsify skin remove air
```

## `colorway list`

List the system's colorways with their installation status and any
project-managed colorways found alongside them. `emulsify theme` remains
available as a migration alias for all `colorway` subcommands.

```bash
emulsify colorway list
```

## `colorway add`

Install one or more named system colorways and their shared files. Reinstalling
keeps project edits unless you use `--discard-changes` and confirm the listed
files. `-y, --yes` accepts that confirmation without prompting. Run the rebuild
instruction the CLI prints to update the project.

```bash
emulsify colorway add light dark
```

## `colorway remove`

Remove one or more named system-installed colorways, or pass `--all` to remove
all colorways installed from this system. Shared files stay while a system
colorway is still installed. The CLI refuses a removal if it would delete
project edits and lists the files to review. Run the printed rebuild
instruction after removing colorways.

```bash
emulsify colorway remove dark
emulsify colorway remove --all
```

## `extra list`

List the system's extras under their group labels in manifest order. Each
heading includes the group name to use with `add` and `remove`. Each
entry shows the name to use on the command line, whether it is installed or
available, its label, and its description. `emulsify extras` is an alias for
all `extra` subcommands.

```bash
emulsify extra list
```

## `extra add`

Install one or more extras or groups. Separate names with spaces. For example,
this installs the Icon Browser and every extra in the Guides group.

```bash
emulsify extra add icon-browser guides
```

The CLI installs missing components and their dependencies, including modules
for every installed skin. A component is missing if the install lock does not
track it or its folder is gone. Other components stay as they are.

The CLI asks before adding npm packages. Use `--skip-npm` to print the install
command for later. Reinstalling an extra keeps project edits unless you pass
`--discard-changes` and confirm the listed files. Use `--yes` to accept npm
packages and skip the confirmation when you pass `--discard-changes`.

Check **Also installed** for new components. Follow any setup instructions
printed for each group, then restart Storybook.

## `extra remove`

Remove installed extras by name, group, or a mix of both. An extra named
directly must be installed. A group name removes only its installed extras.
Use `--all` to remove every installed extra.

```bash
emulsify extra remove icon-browser guides
emulsify extra remove --all
```

If you edited an extra's files or added files to its folders, the CLI lists
the paths and stops before removing anything. Components installed with an
extra stay in the project. Shared files stay while another installed extra
needs them.

## `component list`

```bash
emulsify component list
emulsify component ls
emulsify component list --installed
emulsify component list --json
emulsify component list --refresh
```

The text list groups components by structure and marks those recorded in
[`emulsify.lock.json`](./configuration.md#install-lock) as `installed`. Notes
also show required components, component dependencies and npm package names.
Pass `--installed` to show only installed components.

Use `--json` for scripts. It prints both arrays in manifest order, even with
`--installed`. The `available` array includes every component the selected
variant offers. The `installed` array is the subset recorded for this system.

```json
{"available":["button","card","slider"],"installed":["button"]}
```

Pass `--refresh` to check the system's remote ref before listing. Otherwise,
the CLI reuses a valid local cache without contacting the remote.

## `component install`

```bash
emulsify component install [name]
emulsify component i [name]
```

In an interactive terminal, omit `[name]` and `--all` to choose from the
components actually available in the installed system variant. The picker also
includes an explicit choice to install all available components.

Options:

| Option        | Description                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------------- |
| `-f, --force` | Reinstall an existing component without the destination prompt, keeping edits.                     |
| `-a, --all`   | Install all available components instead of one named component.                                    |
| `-y, --yes`   | Accept npm package additions and any explicit discard confirmation without prompting.              |
| `--discard-changes` | Reinstall and confirm replacing or deleting conflicting project files.                       |
| `--dry-run`   | Preview file replacements, keeps, restores, deletions, skips, and npm package status.                 |
| `--skip-npm`  | Report the components' npm packages and print an install command for later.                           |
| `--refresh`   | Check the system's remote ref before reusing its local cache entry.                                 |

Examples:

```bash
emulsify component install card
emulsify component install card --refresh
emulsify component install card --dry-run
emulsify component i accordion --force
emulsify component install accordion --discard-changes
emulsify component install --all
```

When standard input is not a TTY, provide either `[name]` or `--all`; the CLI
exits with an actionable error instead of opening the picker. If a named
component destination already exists, pass `--force` to reinstall and keep
project changes. Pass `--discard-changes --yes` to accept discarding the
listed conflicts in a script.

If packages would be added, the CLI shows their ranges, requesting components,
and package manager before asking for consent. Declining copies the components
and prints a command to install the packages later. Outside an interactive
terminal, pass `--yes` or `--skip-npm` when packages would be added. With a
component name or `--all`, `--dry-run` previews the package plan without a
confirmation prompt. See the [npm package installation guide](./components.md#npm-packages).

System and component installs commit the file merge, project configuration,
`emulsify.lock.json`, and any dependency entries in `package.json` together.
A failure in that transaction rolls back all four. If npm then fails, these
changes stay in place and the CLI prints `npm install --ignore-scripts` as the
retry command. The install lock already records which files the CLI installed.

## `component eject-templates`

```bash
emulsify component eject-templates [type]
```

Writes the CLI's built-in component templates into
`.cli/templates/<type>/` in the current Emulsify project. The files are the
real defaults used by `component create`, expressed with the same supported
template tokens, so they can be edited in place rather than recreated from
scratch. The command reports every destination with its real project path.

Supported types are `twig`, `twig-sdc`, `react`, and `web-component`. In an
interactive terminal, omitting `[type]` opens a multi-select prompt where one,
several, or all four types can be selected. When standard input is not a TTY,
provide one type or pass `--all`; otherwise the command exits immediately with
an actionable message naming both choices. `[type]` and `--all` are mutually
exclusive.

Before writing, the command checks every target in the selected set. If any
target already exists, it reports all conflicts and writes nothing. Pass
`--force` only when every conflicting file in the selection may be replaced.

Options:

| Option        | Description                                                                    |
| ------------- | ------------------------------------------------------------------------------ |
| `-a, --all`   | Eject templates for every supported component type.                            |
| `-f, --force` | Replace existing template files after the selection-wide conflict check.       |
| `--dry-run`   | Report template destinations and conflicts without creating or changing files. |

Examples:

```bash
emulsify component eject-templates
emulsify component eject-templates twig
emulsify component eject-templates --all
emulsify component eject-templates react --dry-run
emulsify component eject-templates web-component --force
```

The command must run inside an Emulsify project. It writes only to canonical
type directories and does not add provenance headers to the templates, so an
unedited ejected template renders byte-for-byte like the corresponding
built-in. Deleting an override restores the usual fallback behavior: a legacy
Twig alias where one exists, then the built-in template.

## `component create`

```bash
emulsify component create [name]
emulsify component c [name]
```

Run without `[name]` in an interactive terminal to start the complete creation
wizard. The CLI prompts for the component name first, explains invalid names and
prompts again, then asks for any missing type and directory values. Supplying
any of those values on the command line skips its corresponding prompt.

The interactive type picker always offers Twig. It offers Twig SDC only for a
Drupal project, and offers React and Web Component when the project's
`package.json` declares `@emulsify/core`. A hint explains omitted choices. If
Twig is the only suitable type, the CLI selects it without displaying a
one-choice prompt. These filters do not restrict explicit flags: `--type` is
always honored, with a warning rather than a failure when React or Web Component
is requested but Core is not detected.

Options:

| Option                                              | Description                                                                                         |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `-d, --directory <directory>`                       | Variant structure name where the component should be created.                                       |
| `-t, --type <twig\|twig-sdc\|react\|web-component>` | Component renderer and packaging type.                                                              |
| `--tag-name <tag-name>`                             | Explicit custom element tag for `--type web-component`.                                             |
| `--format <default\|sdc>`                           | Deprecated alias. `default` maps to `twig` and `sdc` maps to `twig-sdc`. Prints a deprecation warning. |
| `-f, --force`                                       | Replace an existing generated component without prompting.                                          |
| `-y, --yes`                                         | Compatibility alias for `--force`.                                                                  |
| `--dry-run`                                         | Preview destination and generated files without writing, removing, or creating files.               |
| `--refresh`                                         | Check the system's remote ref before reusing its local cache entry.                                 |

Examples:

```bash
emulsify component create promo-card --directory molecules --type twig
emulsify component create teaser --directory molecules --type twig-sdc
emulsify component create promo-card --directory molecules --type react
emulsify component create promo-card --directory molecules --type web-component
emulsify component create card --directory molecules --type web-component --tag-name acme-card
emulsify component create promo-card --directory molecules --type twig --dry-run
```

React scaffolds use Storybook's standard React support. Web Component stories
use Emulsify Core's `renderWebComponent` helper. For Web Components, a
hyphenated component filename is also the custom element tag. A single-word
filename is prefixed with the project's machine name, so `card` in `acme-theme`
becomes `<acme-theme-card>`. The wizard confirms this tag and allows an
override. Pass `--tag-name <tag-name>` to set it explicitly, including when a
project machine name cannot produce a valid derived tag in a non-interactive
environment. Explicit and derived values follow the same browser-compatible
validation rules. `--tag-name` is rejected for types other than
`web-component`.

When standard input is not a TTY, provide the positional `[name]` plus both
`--directory` and `--type`; otherwise the command exits with an actionable
error instead of waiting for prompts that cannot be answered. If the generated
component already exists, also pass `-f` or `--force` to replace it without an
overwrite prompt. Existing scripts may continue using the `-y, --yes`
compatibility alias. The deprecated `--format default` and `--format sdc`
forms also remain available and print a deprecation warning.
