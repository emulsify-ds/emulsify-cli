# Systems

An Emulsify system is a repository of reusable components, global assets, structure definitions, and platform variants. A project must install one system before `component list`, `component install`, or `component create` can load variant-aware component information.

## List Systems

```bash
emulsify system list
emulsify system ls
```

Built-in systems in this CLI version:

| Name              | Repository                                           |
| ----------------- | ---------------------------------------------------- |
| `compound`        | `https://github.com/emulsify-ds/compound.git`        |
| `emulsify-ui-kit` | `https://github.com/emulsify-ds/emulsify-ui-kit.git` |

The list is currently hard-coded in the CLI. Future versions may resolve systems from a registry. Installation still depends on the variants defined by the selected system's `system.emulsify.json`.

## Install A System

Run `system install` from inside an Emulsify project.

```bash
emulsify system install
```

With no name or repository options in an interactive terminal, the CLI opens a
guided installer. Its source picker includes the two built-in systems, a custom
source, and a safe exit:

```text
Which system?
❯ Compound              Accessible, tested components. Drupal, WordPress, plain.
  Emulsify UI Kit       Broader design-system starter kit.
  Bring your own        Install from a git repository you control.
  ────────────
  Cancel
```

The built-in path starts with these decisions.

1. **System/source.** Choose Compound, Emulsify UI Kit, or another repository.
2. **Component set.** Choose a system variant. The CLI displays a plain-language
   label and the raw platform expression, puts compatible choices first, and
   marks the best match for the current project as `Recommended`. Component and
   essential counts appear on every choice.
3. **Installation scope.** Choose `Essentials only` to install components marked
   `required: true` and their component dependencies, or `Everything` to install
   every component. Both choices show a component count.
4. **Skin and colorways.** If the variant declares them, choose a skin and the
   colorways to install. The choices show each item's label and description.
5. **Extras.** If the variant offers extras, choose any items from its groups.
   You can leave the selection empty or supply it with `--extras`.
6. **Review.** Check the system, checkout, repository source, component set,
   scope, design choices, and extras. The review lists the install destinations
   and each npm package's range, requesting components, and package manager.

The repository is downloaded and its configuration validated before the
component-set and review screens can be built. This may populate the isolated
Emulsify cache, but the CLI does not update `project.emulsify.json`, copy project
files, or run the project install hook until the final review is confirmed.

The final screen makes those project changes concrete before asking for
confirmation:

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

Use `-y, --yes` to render and accept that final review without opening the
confirmation prompt. The guided installer still needs a TTY for earlier
choices that you leave unspecified.

Choosing `Cancel` at the source picker, or declining the final review, exits
without changing project configuration or destinations:

```text
System install cancelled.
```

Choosing `Bring your own` inserts two additional steps for the repository URL or
local path and the checkout (branch, tag, or commit). The wizard's displayed
step total expands for this path rather than continuing to say four steps.

For a built-in system, the command:

1. Finds and validates the nearest `project.emulsify.json`.
2. Resolves the named system repository.
3. Checks out the latest Git tag when the built-in system reference does not specify a checkout.
4. Clones the system into the local Emulsify cache.
5. Reads and validates `system.emulsify.json` from the cached system and checks
   the project's [package requirements](#package-requirements).
6. Selects the reviewed component set in guided mode, or resolves the best compatible variant for `project.platform` in direct mode. `--variant` selects an exact expression in direct mode.
7. Selects essential components or all components, resolves skin, colorway, and
   extra choices, and adds the components they require.
8. Confirms the final review in guided mode or asks for consent before adding npm packages in direct mode.
9. Stages the selected components, general assets, skins, colorways, extras, and
   config.
10. Installs the staged files with the lock file and the new `system` and
    `variant` entries in `project.emulsify.json`.
11. Handles the selected components' [npm packages](./components.md#npm-packages)
    before running the project install hook.

If you already know the system name, pass it directly:

```bash
emulsify system install compound
emulsify system install emulsify-ui-kit
```

An explicit built-in name bypasses the wizard. This is the form to use in a
script or CI job. It selects the best compatible component set automatically and
installs only essential components and their declared dependencies unless flags
override those choices.

When a direct install would add npm packages, the CLI shows the package plan and
asks for consent. Declining has the same effect as `--skip-npm`. The command
installs the system and prints a command to add the packages later. Pass `--yes`
to accept the packages without prompting.

Use `--all` to install every component in the selected variant during system installation:

```bash
emulsify system install compound --all
```

### Package Requirements

A system can require a version of Node.js and specific npm packages. For
example, a system that uses Emulsify Core 5 can include these top-level fields
in `system.emulsify.json`.

```json
{
  "minimumCliVersion": "2.6.0",
  "requires": {
    "node": ">=26.13.0",
    "@emulsify/core": ">=5.0.0"
  }
}
```

Use a semver range for each requirement. Set `minimumCliVersion` to 2.6.0 or
later because CLI 2.5.1 only warns about the unknown `requires` field.

The `node` key checks the Node.js version running the CLI. For example, on
Node.js 24.24.0 the requirement above stops installation with this message.

```text
The "emulsify-ui-kit" system requires Node.js >=26.13.0. You're running Node.js 24.24.0.
Switch to Node.js >=26.13.0 and try again.
```

All other keys are npm package names. The CLI reads each installed version
from the project's `node_modules`, including packages installed from Git.
It compares a prerelease such as
`5.0.0-rc.1` as `5.0.0`. If a package is missing, the CLI checks the lowest
version allowed by its declaration in `package.json`. For example, `^4 || ^5`
allows `4.0.0` and fails the requirement above. If neither source provides a
usable version, the CLI warns and continues.

An incompatible version stops both direct and guided installs before the CLI
changes project files or runs the install hook. The system may already be in
the cache. Neither `--yes` nor `--skip-npm` bypasses this check. If both Node.js
and packages are incompatible, the CLI prints both fixes. The npm command
includes only packages, for example `npm install "@emulsify/core@>=5.0.0"`.
Resolve the requirements and retry, or use
[`--repository` and `--checkout`](#install-a-custom-system) to install
an earlier compatible system. Use component `npmDependencies` for packages the
CLI should offer to add during installation.

### Choose Skins And Colorways

For a variant that declares [skins and colorways](#declare-skins-and-colorways),
`--skin <name>` installs the selected skin, its ancestors, and their assets.
The manifest's default skin is selected when you omit the flag.
`--skin none` skips all skin packages and modules. When the system declares
`skins.moduleDirectory`, the CLI installs modules for the selected skin and its
ancestors alongside installed components and within general directories that
belong to a declared structure. Installing more components later includes
modules for the installed skins.
`--colorways <name,name…>` installs the selected colorways and their shared
files. `--colorways all` is the default, and
`--colorways none` skips both the named and shared colorway files. `--themes`
is a migration alias. Pass just one of the two flags.

```bash
emulsify system install --repository /absolute/path/to/example-system --checkout v1.0.0 --skin air --colorways light,dark --yes
emulsify system install --repository /absolute/path/to/example-system --checkout v1.0.0 --skin none --colorways none --yes
```

Each flag requires its corresponding declaration on the selected variant.
After installing the system, use [the skin and colorway commands](./cli-reference.md#skin-list)
to manage the choices from the project. The CLI prints the system's rebuild
instruction after a colorway change. Run it from your project to rebuild the
resulting colorway assets.

### Choose Extras

A system can offer [extras](#declare-extras) for a project to install by choice.
On a first install, extras start unselected. On reinstall, the install lock
determines which extras are selected by default. Use the guided picker to
change the selection, or pass `--extras all`, `--extras none`, or a
comma-separated mix of extra and group names. A group name selects all of its
extras. Use `--extras` only with variants that declare extras. `--all` selects
every component and leaves the extras selection as is.

```bash
emulsify system install \
  --repository /absolute/path/to/example-system \
  --checkout v2.0.0 \
  --extras guides,icon-browser
```

The CLI installs any components the selected extras require, including their
component dependencies and modules for the selected skin. It includes their
npm packages in the usual review. Each selected group can supply a setup
instruction that the CLI prints once after installation.

After installation, use [`emulsify extra list`](./cli-reference.md#extra-list)
to see what the system offers. Pass extra or group names to `emulsify extra add`
or `emulsify extra remove` to change your selection without reinstalling the
system. Separate names with spaces in these commands.

## Install A Custom System

Use a credential-free repository URL and a Git credential helper or SSH for private systems. The project configuration and install lock record the repository.

Choose `Bring your own` in the guided installer to be prompted for the
repository and checkout, or use `--repository` and `--checkout` together for a
direct install.

```bash
emulsify system install \
  --repository https://github.com/example/example-system.git \
  --checkout v1.0.0 \
  --variant wordpress
```

Remote custom-system URLs must end in `.git`, because the CLI parses the system name from the repository filename. You can also pass an ordinary relative or absolute path to a local Git repository without a `.git` suffix:

```bash
emulsify system install \
  --repository /absolute/path/to/example-system \
  --checkout v1.0.0
```

Omit `--variant` to use automatic platform compatibility selection. Pass it to select an exact variant platform expression; quote shared expressions such as `--variant "drupal || wordpress"`.

Prefer tags or commit hashes for `--checkout` so subsequent installs use the same system version.

### Checkout And Cache

`system install` and `init` use `git clone --depth 1 --single-branch` for a
branch or tag. This downloads the selected revision without its history.
For a commit ID, the CLI clones the full repository and checks out the
requested commit, which can be older than the current branch tip.

The [system cache](./hooks-and-cache.md#cache-reuse) keeps separate entries
for each checkout. The CLI can reuse existing full clones. You do not need
to clear the cache after upgrading.

## Non-Interactive Installation

Every prompt is gated behind an interactive TTY. Bare `system install` fails
immediately in CI, when piped, or when standard input is redirected, with this
actionable message:

```text
No component system source was provided. Pass a built-in system name as the positional argument, or pass both --repository <repository> and --checkout <branch, tag, or commit>.
```

Use a positional built-in name or provide both custom source flags:

```bash
emulsify system install compound
emulsify system install compound --variant drupal --all
emulsify system install \
  --repository https://github.com/example/example-system.git \
  --checkout v1.0.0 \
  --variant wordpress
```

Providing `--repository` without `--checkout`, or `--checkout` without
`--repository`, exits non-zero and identifies the missing flag. A direct install
selects a compatible component set and installs essential components unless you
pass `--variant` or `--all`. When a direct install would add npm packages, pass
`--yes` to accept them or `--skip-npm` to continue without them. The guided
installer requires an interactive terminal for source, component set, and scope
choices.

## List Installed Components

`emulsify component list` shows the components offered by the project's
variant and marks installed ones. Use `emulsify component list --installed`
to limit the list to components the CLI recorded for this system in
[`emulsify.lock.json`](./configuration.md#install-lock). A project-created
folder alone does not count. Without a matching lock the installed list is empty.

For scripts and agents, `emulsify component list --json` prints both lists
in manifest order, even if you also pass `--installed`. In this example, the
system offers three components and the project has installed only the button.

```json
{"available":["button","card","slider"],"installed":["button"]}
```

## Detach A System

Detach a system when components installed from it have been refined into the
basis of a new system:

```bash
emulsify system detach
```

The command removes only the top-level `system` and `variant` entries from the
nearest `project.emulsify.json`. It does not edit or remove components, project
assets, generated files, or any other configuration. The install lock and
cached system clone stay in place for a later reinstall. Use
`emulsify cache clear` separately when every cached repository should be
removed.

Interactive terminals ask for confirmation before writing. Declining leaves the
project unchanged. In CI, scripts, and terminals without an interactive input,
pass `--yes`; without it, the command fails immediately and names the required
flag:

```bash
emulsify system detach --yes
```

The command reports the detached system by name and confirms that project
components remain in place. With the system and variant references gone,
`emulsify system install` can configure a system again.

For the refine-then-publish workflow:

1. Install a system and refine its copied components in the project.
2. Run `emulsify system detach`; the refined files remain byte-for-byte intact.
3. Run `emulsify system create` to scaffold a new system repository.
4. Move or copy the preserved components into the scaffold, replace the example
   component, and update the variant mappings and component definitions in
   `system.emulsify.json`.
5. Commit, tag, and install the new repository in another project.

`system create` creates a fresh scaffold and does not import components from the
detached project automatically.

## Reinstall Or Update A System

Detach the system and install the desired checkout. The CLI reads
[`emulsify.lock.json`](./configuration.md#install-lock) to tell which files
are unchanged. It updates unmodified files, restores missing files still
in the incoming checkout, and removes unmodified files that are no longer
part of the installation. It preserves files you added and files you edited,
and reports each preserved conflict with the cached system path when there
is an incoming file to compare. Components still offered by the variant stay
installed when reinstalling only essentials. The new skin and colorway selection
determines which previously installed design files are eligible for removal.

The report separates new files from updates to existing files. For example,
a second install with the same selections and no local changes might print:

```text
Files: 0 added, 0 updated, 0 kept, 0 restored, 814 unchanged, 0 deleted.
```

A file that already matches the incoming copy counts as unchanged, even if
its recorded hash differs. The CLI updates the hash without rewriting the
file. If a system changes only the case of a path, such as `Icon.svg` to
`icon.svg`, the CLI renames it and moves its lock entry. Local edits follow
the rename. If both names refer to separate files, resolve the conflict and
retry.

For a reinstall of the same system, a colorway file's `legacyDestinationPath`
can move it to its new `destinationPath`. Unchanged files receive the incoming
copy. Edited files move with their bytes and their last installed hash, and
missing selected files are restored from the new checkout. Project-created
regular mapping files move without gaining lock entries when a named mapping
with the same filename suffix identifies the two directories. Unselected
system files follow the normal reinstall rules. Edited copies of those files
stay at their legacy paths. Path migrations preserve edited bytes and leave
collisions untouched even with `--discard-changes`. Resolve reported
collisions before retrying.

For a reinstall of the same system, `skins.moduleDirectory` can move a tracked
module from its legacy package path to the corresponding path beside a slot.
The CLI uses the new source for unchanged modules and restores missing modules
that are still selected. An edited module moves with its current contents and
last installed hash, so later installs continue to protect the edit. Untracked
packages and modules stay in place. Edited legacy modules without a matching
incoming file also stay in place. The CLI leaves both paths intact when a move
collides with an existing destination, even with `--discard-changes`.

Use `--discard-changes` to replace or delete conflicting files on purpose.
The CLI lists those files for confirmation. Use `--yes` with it to accept all
listed changes without a prompt.

The CLI stages and commits the files it manages, including config, the lock,
and dependency edits to `package.json`, before running npm or the project's
install hook. A failure during the file install rolls those changes back. If
the subsequent npm command fails, run `npm install --ignore-scripts` in the
project root to finish installing packages.

### Interrupted installs

If you press Ctrl-C before the CLI commits the lock, it restores the project
and exits with status 130. SIGTERM and SIGHUP do the same with status 143
and 129 respectively. A second Ctrl-C won't interrupt the rollback. Wait for
`Stopped before the install finished. Your project is unchanged.` and retry.
Once the lock is in place, the file install is complete.

A hard stop such as SIGKILL leaves no opportunity to roll back. Run the
same command with the same options again on the same computer. The CLI
[checks the previous installer](./configuration.md#install-lock), cleans up
its staging folders and finishes the install. If the system is already
configured, check the install report and use `emulsify system detach`
before reinstalling. If the process stopped after updating `package.json`,
run `npm install --ignore-scripts` to finish installing dependencies.

## Author A Standalone System

`system create` generates a complete, distributable system repository. It is a standalone command: run it inside or outside an Emulsify project, and it will not read or update `project.emulsify.json`.

```bash
emulsify system create [name]
```

In an interactive terminal, omit values to walk through prompts for the system name, target parent directory, platform targets, and Git initialization. Names are normalized to lowercase, hyphenated machine names. The `--directory` option is a parent directory, so this command creates `./systems/my-system`:

```bash
emulsify system create "My System" \
  --directory ./systems \
  --platform "drupal || wordpress" \
  --git
```

Use `--homepage` and `--repository` to write real project metadata at creation time:

```bash
emulsify system create my-system \
  --directory ./systems \
  --platform drupal \
  --git \
  --homepage https://design.example.org/my-system \
  --repository https://github.com/acme/my-system.git
```

Without those overrides, the metadata defaults to `https://TODO.invalid/<name>` and `https://TODO.invalid/<name>.git`. The reserved, non-resolving host keeps the scaffold schema-valid while making the unfinished metadata obvious. Replace these placeholders before publishing. The generated `LICENSE` is also a placeholder; choose a license appropriate for the system before distribution.

Use `--no-git` instead of `--git` when another tool will initialize the repository. In non-interactive environments, supply the positional name, `--directory`, `--platform`, and either `--git` or `--no-git`, or use `--yes`. `--yes` supplies these defaults for anything omitted:

| Value              | Default         |
| ------------------ | --------------- |
| Name               | `custom-system` |
| Parent directory   | `./`            |
| Platform           | `none`          |
| Git initialization | Enabled         |

The command never merges into or overwrites an existing target. If the normalized target directory already exists, choose another name or parent directory.

Pass `--dry-run` to preview the normalized target, generated files, and Git
initialization without creating directories or files. An occupied target is
reported as a condition that a real run would refuse.

### Generated Repository Anatomy

The scaffold has a valid `system.emulsify.json`, repository guidance, and one real component that can be installed immediately:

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

When Git initialization is enabled, `.git/` is also created with `main` as the initial branch. The generated configuration follows this shape:

```json
{
  "name": "my-system",
  "homepage": "https://TODO.invalid/my-system",
  "repository": "https://TODO.invalid/my-system.git",
  "structure": [
    {
      "name": "components",
      "description": "Reusable components provided by this system"
    }
  ],
  "variants": [
    {
      "platform": "drupal || wordpress",
      "structureImplementations": [
        {
          "name": "components",
          "directory": "components"
        }
      ],
      "components": [
        {
          "name": "example-card",
          "structure": "components",
          "description": "Example card included with the generated system",
          "required": true
        }
      ]
    }
  ]
}
```

`structure` declares the system's logical component groups. Each variant's `structureImplementations` maps those groups to source directories in the repository. Here the `components` structure maps directly to `components`, so the `example-card` source resolves to `components/example-card`. Because the component is marked `required: true`, `system install` copies it without needing `--all`.

The example provides Twig, Sass, YAML data, and Storybook story files. Customize or replace it, then keep the component entries and on-disk directories in sync as the library grows.

### Choose Platform Targets

Use `none` for a platform-neutral system, a concrete target such as `drupal` or `wordpress`, or a compatibility expression for a shared implementation:

```bash
emulsify system create generic-system --directory ./systems --platform none --git
emulsify system create drupal-system --directory ./systems --platform drupal --git
emulsify system create shared-system --directory ./systems --platform "drupal || wordpress" --git
emulsify system create preview-system --directory ./systems --platform none --git --dry-run
```

Quote expressions containing `||` so the shell passes the whole value to the CLI. The generated variant stores the normalized expression in `system.emulsify.json`; installation uses it when selecting a variant for the project's concrete platform.

### Test A Scaffold Locally

Commit and tag the generated repository before installing it. Local installs accept an ordinary filesystem path, so this workflow does not require a remote host:

```bash
emulsify system create my-system \
  --directory /tmp/emulsify-systems \
  --platform none \
  --git
cd /tmp/emulsify-systems/my-system
git add .
git commit -m "feat: create component system"
git tag v0.1.0

cd /path/to/emulsify-project
emulsify system install \
  --repository /tmp/emulsify-systems/my-system \
  --checkout v0.1.0
emulsify component list
```

Installing the scaffold records the system and selected variant in `project.emulsify.json` and installs its required `example-card` under the mapped `components` directory. This local round trip is a useful validation before publishing.

### Publish And Install A Release

Before publishing, replace the placeholder homepage, repository, license, and example content if you did not supply final values during creation. Commit the finished repository, create a stable tag, and push both to your Git host:

```bash
git remote add origin https://github.com/acme/my-system.git
git add .
git commit -m "feat: publish initial system"
git tag v1.0.0
git push -u origin HEAD
git push origin v1.0.0
```

Consumers can install the tagged release from an Emulsify project. Remote custom repository URLs must end in `.git`:

```bash
emulsify system install \
  --repository https://github.com/acme/my-system.git \
  --checkout v1.0.0
```

Use immutable tags or commit hashes for published integrations. Create a new tag for later releases so consumers can choose when to upgrade.

## Project Config After Install

After a successful install, `project.emulsify.json` includes system and variant data:

```json
{
  "project": {
    "platform": "drupal",
    "name": "My Theme",
    "machineName": "my_theme"
  },
  "starter": {
    "repository": "https://github.com/emulsify-ds/emulsify-drupal-starter"
  },
  "system": {
    "repository": "https://github.com/emulsify-ds/compound.git",
    "checkout": "v1.0.0"
  },
  "variant": {
    "platform": "drupal",
    "structureImplementations": [
      {
        "name": "base",
        "directory": "components/00-base"
      }
    ]
  }
}
```

The exact checkout, selected variant `platform` string, and structure mappings come from the installed system. If the selected system variant used `"platform": "drupal || wordpress"`, that original expression is stored in the project `variant.platform` value so later component commands can rehydrate the same variant.

When the variant declares skins, `system.skin` records the selected skin or
`"none"`. See [project configuration](./configuration.md#system-and-variant-configuration).

System installation preserves existing project settings, including the optional
top-level [`storybook` object](./configuration.md#storybook-configuration).

## System Repository Shape

A system repository must contain `system.emulsify.json` at its root. Its
top-level fields include the following.

| Field               | Required | Purpose                                                                |
| ------------------- | -------- | ---------------------------------------------------------------------- |
| `name`              | Yes      | System machine name.                                                   |
| `homepage`          | Yes      | Documentation, styleguide, or example URL.                             |
| `repository`        | Yes      | System repository URL.                                                 |
| `minimumCliVersion` | No       | Earliest supported Emulsify CLI version, such as `"2.5.0"`.             |
| `requires`          | No       | [Package requirements](#package-requirements) for the project.          |
| `structure`         | Yes      | Named structural groups, such as `base` or `molecules`.                |
| `variants`          | No       | Platform-specific implementations, components, files, and directories. |

Reference components from your own system as `<system name>:<component>`, using
the `name` field from `system.emulsify.json`. For example, use
`{{ include('my-system:example-card') }}`. During `system install` and
`component install`, the CLI rewrites the prefix in quoted IDs to the project's
`project.machineName`, such as `my_theme:example-card`. This applies when a
compatible variant is installed in a Drupal, WordPress, or generic (`none`)
project.

Use a single semver version for `minimumCliVersion`. The CLI ignores prerelease
tags when comparing versions. If the running version is below the minimum,
`system install` and the component commands report how to upgrade.

Unknown fields at the system and variant levels and in component, structure
implementation, directory, and file entries produce a warning. The CLI still
validates required fields and known field types.

Each variant used by the CLI must include:

| Field                      | Required | Purpose                                                       |
| -------------------------- | -------- | ------------------------------------------------------------- |
| `platform`                 | Yes      | Variant platform compatibility expression.                    |
| `structureImplementations` | Yes      | Mapping from structure names to project-relative directories. |
| `components`               | Yes      | Installable component definitions.                            |
| `directories`              | No       | General directories copied during system install.             |
| `files`                    | No       | General files copied during system install.                   |
| `skins`                    | No       | Optional skin packages, inheritance, and the default skin.    |
| `colorways`                | No       | Optional colorways, shared files, and a rebuild instruction. |
| `themes`                   | No       | Legacy alias for `colorways`. Use just one per variant.      |
| `extras`                   | No       | Optional groups of assets and their component dependencies.   |

A `structureImplementations` entry can include an optional `storybook` key.
Emulsify Core uses it to mark Storybook-only files within that structure root.

```json
{
  "name": "components",
  "directory": "src/components",
  "storybook": ["**/demos/**"]
}
```

Use `true` for the entire root or an array of string globs for selected files.
Globs are relative to the entry's `directory` and can match zero files. Use
`false`, `[]`, or omit the key to rely on Core's built-in rules.
[Core's structure root configuration](https://github.com/emulsify-ds/emulsify-core/blob/codex/release-5.0.0/docs/project-structure.md#variantstructureimplementations)

The CLI copies the value to the corresponding `variant.structureImplementations`
entry in `project.emulsify.json` on install and reinstall. If the value is
invalid, the CLI reports the structure root by name.

Each item in a variant's `components` array supports these fields.

| Field             | Required | Purpose                                                           |
| ----------------- | -------- | ----------------------------------------------------------------- |
| `name`            | Yes      | Component name and source folder name.                            |
| `structure`       | Yes      | Structure that maps the component to a project directory.         |
| `description`     | No       | Describes the component.                                          |
| `required`        | No       | Includes the component in the essentials scope of system install. |
| `dependency`      | No       | Names of other components this component needs.                    |
| `npmDependencies` | No       | Map of npm package names to semver ranges.                         |

```json
{
  "name": "slider",
  "structure": "components",
  "dependency": ["button", "icons"],
  "npmDependencies": { "swiper": "^11.2.0" }
}
```

`system install`, `component install`, and `extra add` use `npmDependencies`
to add packages required by components and their dependencies. Use a
semver range that excludes at least some versions. A wildcard such as `*`
is rejected, and a minimum such as `>=1.0.0` is allowed. For consent and
installation behavior, see [npm packages](./components.md#npm-packages).

A system that uses `npmDependencies` must also set `"minimumCliVersion": "2.5.0"`
at the top level of `system.emulsify.json`. Emulsify CLI 2.4.1 and earlier reject
unknown component properties on every command that loads a system, including
`system install`, `component list`, `component install`, and `component create`.
Do not publish a system using `npmDependencies` until the forward-compatible
2.4.x patch has been released and your users have had time to upgrade.

### Declare Skins And Colorways

Add `skins` and `colorways` to the variants that support those choices.
In `skins`, `default` names an entry in `items`. Each skin has a name,
label, description, source `path`, project `destinationPath`, and an
`assets` object. Use `assets: {}` when the package needs no extra files.
Optional `assets.directories` and `assets.files` lists each use `path`
and `destinationPath`. An optional `extends` names a parent skin from the
same variant. Inheritance cannot form a cycle.

Optionally set `skins.moduleDirectory` to a single directory name, such as
`"skins"`, to declare modules beside their Sass slots. For Emulsify Core 5's
beside-slot lookup, use `"skins"` and group modules by skin name within that
directory. For example, an Accordion slot can use
`src/components/accordion/skins/air/_accordion-skin.scss`. General directories
within a structure can use the same layout, such as
`src/layout/container/skins/classic/_container-skin.scss` or
`src/base/skins/air/_base-skin.scss`. The skin package still supplies
`skin.json`, `lib/`, and `tokens/`. Core checks beside the slot first, then in
the selected skin's mirrored package path, and repeats the lookup for each
ancestor. A manifest without `moduleDirectory` uses whole-package installation.

The declared directory name applies at every depth inside a component or
structure directory. When a parent and a nested component both install a
module, the lock records both owners under the selected skin. Removing the
skin removes that module even when the parent remains installed.

In `colorways`, `files` lists the shared files and `items` lists the named
colorways. Each item has a name, label, description, and a `files` list.
The `rebuild` field is the instruction printed after changing installed
colorways. The CLI leaves that step to the project. Each shared or named file
can specify its prior project-relative path in `legacyDestinationPath`.

For example, a variant can contain these declarations alongside its
`platform`, `structureImplementations`, and `components`.

```json
{
  "skins": {
    "default": "classic",
    "moduleDirectory": "skins",
    "items": [
      {
        "name": "classic",
        "label": "Classic",
        "description": "The original design.",
        "path": "src/skins/classic",
        "destinationPath": "src/skins/classic",
        "assets": {
          "directories": [{ "path": "assets/fonts", "destinationPath": "assets/fonts" }]
        }
      },
      {
        "name": "air",
        "label": "Air",
        "description": "A design with translucent surfaces.",
        "extends": "classic",
        "path": "src/skins/air",
        "destinationPath": "src/skins/air",
        "assets": {}
      }
    ]
  },
  "colorways": {
    "files": [{
      "path": "src/colorways/palette.tokens.json",
      "destinationPath": "src/colorways/palette.tokens.json",
      "legacyDestinationPath": "src/themes/palette.tokens.json"
    }],
    "items": [
      {
        "name": "light",
        "label": "Light",
        "description": "A light palette.",
        "files": [{
          "path": "src/colorways/light.tokens.json",
          "destinationPath": "src/colorways/light.tokens.json",
          "legacyDestinationPath": "src/themes/light.tokens.json"
        }]
      },
      {
        "name": "dark",
        "label": "Dark",
        "description": "A dark palette.",
        "files": [{
          "path": "src/colorways/dark.tokens.json",
          "destinationPath": "src/colorways/dark.tokens.json",
          "legacyDestinationPath": "src/themes/dark.tokens.json"
        }]
      }
    ],
    "rebuild": "Run npm run tokens:build to rebuild the colorway assets."
  }
}
```

Names are unique within each list and contain no whitespace or commas. The
CLI reserves `none` for skin and colorway selections, and `all` for colorways.
Use forward slashes in paths. Source paths stay inside the system repository
and destination paths stay inside the project. Declare optional packages and
assets here so the selection controls can skip them.

### Declare Extras

Add `extras` to a variant alongside `skins` and `colorways`. Give each group a
`name` for the command line and a `label` for the guided installer. Use an
optional `setup` string to tell projects what to do after installing any extra
in the group. The CLI prints it once per selected group.

An extra has a `name`, a `group` from the same variant, a `label`, and a
`description`. Group names and extra names share one namespace. Keep them
unique, avoid whitespace and commas, and reserve `all` and `none` for the
selection flags. The optional `dependency` list names components from the same
variant. Declare at least one asset in `directories` or `files`.

Each asset specifies a repository-relative `path`. An optional
project-relative `destinationPath` defaults to `path`. Use the same path
rules as for skins and colorways. An extra cannot claim an entire general
directory, component, skin package, or a parent folder of one.

To make a file in a general directory optional, keep the directory in the
variant's `directories` list and declare the file in an extra's `files` list.
Here, projects receive `src/base` on every install and receive
`src/base/icons/icons.stories.js` when they select `icon-browser` or its group
`tools`.

```json
{
  "directories": [
    { "name": "Base", "path": "src/base", "destinationPath": "src/base" }
  ],
  "extras": {
    "groups": [
      { "name": "tools", "label": "Tools" },
      {
        "name": "guides",
        "label": "Guides",
        "setup": "Open the guides in Storybook Docs."
      }
    ],
    "items": [
      {
        "name": "icon-browser",
        "group": "tools",
        "label": "Icon Browser",
        "description": "Find an icon and copy its name.",
        "dependency": ["button"],
        "files": [{ "path": "src/base/icons/icons.stories.js" }]
      },
      {
        "name": "getting-started",
        "group": "guides",
        "label": "Getting Started",
        "description": "Learn how to use this system.",
        "files": [{ "path": "src/base/getting-started.mdx" }]
      }
    ]
  }
}
```

Include `button` in the variant's `components` list for this example. More
than one extra can declare a shared helper. The install lock keeps the helper
while any extra that uses it is selected.

Set top-level `"minimumCliVersion": "2.6.0"` when publishing a system with
extras. CLI 2.5.1 warns about the unknown `extras` field, then copies the
general directories and components in full, including files you meant to make
optional.

## Variant Platform Compatibility

System variants can target one platform or multiple compatible platforms:

```json
{ "platform": "wordpress" }
{ "platform": "drupal || wordpress" }
{ "platform": "none" }
```

Supported platform tokens are `drupal`, `wordpress`, and `none`.

When commands read an installed system, variants with platform expressions the current CLI does not recognize are skipped. The CLI emits one warning listing every skipped expression and continues when a usable variant remains; if none remains, the error lists the expressions so you can distinguish a typo from a system that may require a newer CLI. System installation remains strict and rejects unsupported platform expressions.

`none` on a variant means generic. A variant with `"platform": "none"` can be installed by any concrete project platform.

Project configuration is different: `project.platform` is always a concrete value (`drupal`, `wordpress`, or `none`). Do not put `||` expressions in `project.platform`; only system variants use compatibility expressions.

When installing a system, the CLI prefers:

1. An exact platform match.
2. An expression containing the concrete project platform, such as `drupal || wordpress`.
3. A generic `none` variant.

A project with `project.platform: "none"` can install any component library system. If more than one variant is equally compatible and no single best match is obvious, the CLI prompts in an interactive terminal or fails with a clear non-interactive error.

Minimal example:

```json
{
  "name": "example-system",
  "homepage": "https://example.com/example-system",
  "repository": "https://github.com/example/example-system.git",
  "structure": [
    {
      "name": "base",
      "description": "Base components"
    }
  ],
  "variants": [
    {
      "platform": "drupal || wordpress",
      "structureImplementations": [
        {
          "name": "base",
          "directory": "components/00-base"
        }
      ],
      "components": [
        {
          "name": "button",
          "structure": "base",
          "required": true
        }
      ]
    }
  ]
}
```

The component folder in the system repository must match the variant structure and component name. For the example above, the cached source path is `components/00-base/button`.
