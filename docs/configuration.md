# Project Configuration

Emulsify CLI stores project state in `project.emulsify.json`. Commands search for this file from the current working directory upward, so CLI commands can be run from the project root or a child directory.

## Required Initial Configuration

`emulsify init` writes the required project and starter sections.

```json
{
  "project": {
    "platform": "drupal",
    "name": "My Theme",
    "machineName": "my_theme"
  },
  "starter": {
    "repository": "https://github.com/emulsify-ds/emulsify-drupal-starter"
  }
}
```

| Field                 | Required | Description                                                                                 |
| --------------------- | -------- | ------------------------------------------------------------------------------------------- |
| `project.platform`    | Yes      | Concrete platform name for starter and variant selection: `drupal`, `wordpress`, or `none`. |
| `project.name`        | Yes      | Human-facing project name provided during init.                                             |
| `project.machineName` | Yes      | Machine-friendly folder/config name.                                                        |
| `starter.repository`  | Yes      | Starter repository used to create the project.                                              |

`project.platform` never uses compatibility expressions. Values such as `drupal || wordpress` are valid only on system variant `platform` fields.

Starter hooks may add optional project metadata that records platform behavior and generated-project lineage:

| Field                               | Type     | Description                                                                                   |
| ----------------------------------- | -------- | --------------------------------------------------------------------------------------------- |
| `project.singleDirectoryComponents` | Boolean  | Enables Drupal Single Directory Component output mirroring when used with the Drupal adapter. |
| `project.generatedFrom`             | String   | Emulsify source project that generated this project, such as `emulsify-wordpress`.            |
| `project.generatedFromVersion`      | String   | Version of the source project used to generate this project.                                  |
| `project.description`               | String   | Human-facing description retained by generated-project tooling.                               |
| `project.assetRoots`                | String[] | Compatibility alias for additional asset roots. Prefer the top-level `assets.roots` field.    |

These fields are optional, but generated starters may rely on them for upgrades and support diagnostics. Preserve them when editing a generated project.

## Asset Configuration

Emulsify Core discovers assets in the default `./assets` and `./src/assets` directories. Projects can add asset roots and control asset output with the optional top-level `assets` section:

```json
{
  "assets": {
    "roots": ["./design-system/assets", "./prototype-assets"],
    "rebase": true,
    "selfContainedOutput": true
  }
}
```

| Field                        | Type     | Default | Description                                                                                                     |
| ---------------------------- | -------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `assets.roots`               | String[] | `[]`    | Additional project-relative asset directories. Configured roots take precedence over the default roots.         |
| `assets.rebase`              | Boolean  | `true`  | Resolves asset aliases, repairs unresolved CSS asset URLs, and calculates emitted paths.                        |
| `assets.selfContainedOutput` | Boolean  | `true`  | Keeps project assets under `dist/assets`. Set to `false` only when the complete project asset tree is deployed. |

Asset roots are resolved relative to the project root. Emulsify Core ignores paths outside the project and reports them through its audit command.

For compatibility with earlier project-structure work, Emulsify Core also accepts string arrays at `project.assetRoots` and `projectStructure.assetRoots`. It combines those roots with `assets.roots`; new configuration should use `assets.roots`. The `projectStructure` compatibility object supports only `assetRoots`.

## Storybook Configuration

Use the optional top-level `storybook` object in `project.emulsify.json` for
Emulsify Core's Storybook settings. The boolean `registerDrupalTwigFilters`
setting registers Drupal Twig filters in Storybook when set to `true`.

```json
{
  "storybook": {
    "registerDrupalTwigFilters": true
  }
}
```

Emulsify Core owns the settings in this object, so CLI validation allows
additional keys inside `storybook`.

## System And Variant Configuration

`emulsify system install` adds system and variant sections.

```json
{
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

| Field                              | Required After System Install | Description                                                                                                                         |
| ---------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `system.repository`                | Yes                           | Git repository containing the selected system. Must be a URL ending in `.git` for commands that parse the system name.              |
| `system.checkout`                  | Yes                           | Commit, branch, or tag used for the cached system.                                                                                  |
| `system.skin`                      | For variants with skins       | Selected skin name, or `"none"` to build without a skin. |
| `variant.platform`                 | Yes                           | Selected system variant platform string. It may be concrete, such as `wordpress`, or an expression such as `drupal \|\| wordpress`. |
| `variant.structureImplementations` | Yes                           | Project-relative directories for each named system structure.                                                                       |

Component commands require both `system` and `variant` to be present.

Variant compatibility examples:

```json
{ "platform": "wordpress" }
{ "platform": "drupal || wordpress" }
{ "platform": "none" }
```

`variant.platform: "none"` is generic and can be selected by any concrete project platform. A project with `project.platform: "none"` can install any compatible component library system; if multiple variants are equally compatible, the CLI prompts in an interactive terminal or errors in non-interactive mode.

Choose the skin with `emulsify skin use <name>` or switch it off with
`emulsify skin use none`. Restart your development build and Storybook to
use the selected skin.

## Install Lock

Commit `emulsify.lock.json` alongside `project.emulsify.json` at the project root.
After the [starter init hook](./project-initialization.md#starter-init-hook),
`emulsify init` records the starter repository, the cloned commit in `checkout`,
and a SHA-256 hash for each [starter file](./project-initialization.md#starter-files).
Both `installedOwners` and each file's `owners` start empty. If the starter
supplies its own lock, init leaves it unchanged.

When a system supplies a file at the same path, the CLI can replace the starter
copy if it still matches its hash. It keeps and reports a copy you edited.
Starter files the system does not supply stay in the lock with no owners.

After a successful system install, the CLI writes the lock in a stable key
order. It records the system repository and checkout, the installed
component and asset selections, and each installed file's project-relative
path, ownership, and SHA-256 hash after any component ID rewrites.

The lock records named colorway owners as `colorway:<name>` and shared
owners as `colorway-shared`. Keep the lock when upgrading from a preview.
The CLI converts older owner names and preserves the hashes of edited files
when [moving colorway files](./systems.md#reinstall-or-update-a-system).

When `skins.moduleDirectory` is set, a module's lock entry records both the
skin and the component or general directory that provides its slot. The CLI
uses that ownership to reconcile modules during component installs, skin
removals, and system upgrades.

Extras use `extra:<name>` file owners. A file shared by multiple selected extras
records each owner and stays installed as long as one selected extra needs it.
On reinstall, that owner keeps the extra selected by default. An extra is also
selected by default when the previous install tracked one of its files under a
regular owner, such as a general directory. A shared file owned solely by other
extras does not select an extra. Reinstalling with a selection that would remove
an edited extra file stops and reports the affected paths unless you pass
`--discard-changes`. See [Choose Extras](./systems.md#choose-extras).

Later installs compare each local file with the last installed hash. This
lets the CLI preserve edits, restore a missing file, and remove an obsolete
file that still matches its hash. Projects initialized with older CLI versions
have no starter hashes. As with any file that has no lock entry, the CLI keeps
a differing copy unless you confirm `--discard-changes`. Keep the lock when
detaching a system so the next install can still protect project edits.
See [system reinstallation](./systems.md#reinstall-or-update-a-system).

If a file already matches the incoming copy, the CLI records its current
hash without writing the file again. When only the case of a path changes,
the lock follows the new spelling and keeps the last installed hash for
a locally edited file. The CLI ends `project.emulsify.json` with a newline
when it writes the configuration.

During installation, a temporary `.emulsify-install-running` marker records
the installer's process ID and host name. If that process has stopped on
this computer, the next install warns you, takes over and removes the old
`.emulsify-install-*` staging directories. A live process, another host or
an unreadable or empty marker blocks the install. Check that no installer is
running before removing a marker by hand. See
[interrupted installs](./systems.md#interrupted-installs).

## Structure Implementations

Structure implementations tell the CLI where installed or generated components belong.

```json
{
  "name": "base",
  "directory": "components/00-base"
}
```

For an installable system component:

```json
{
  "name": "promo",
  "structure": "base"
}
```

The destination is:

```text
<project-root>/components/00-base/promo
```

For `component create`, the `--directory` option takes the structure implementation name, not the filesystem path:

```bash
emulsify component create promo --directory base --type twig
```

## Validation

The CLI validates project configuration with JSON Schema when loading `project.emulsify.json`. Unknown top-level keys and other validation errors cause commands to fail before installing or generating files.

Common validation issues:

| Issue                                                                           | Fix                                                                                             |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Unknown properties                                                              | Remove properties that are not defined by the schema.                                           |
| Missing `project`, `project.platform`, `project.name`, or `project.machineName` | Re-run init or restore the required fields.                                                     |
| Missing `starter.repository`                                                    | Restore the starter repository field.                                                           |
| Component commands fail because `system` or `variant` is missing                | Run `emulsify system install <name>` from the project.                                          |
| Variant structure name does not match a component structure                     | Update the system variant so every component structure has a matching structure implementation. |

## Editing Configuration

Manual edits are safe when they preserve the schema and match the installed system. Be careful changing:

| Field                              | Risk                                                                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system.checkout`                  | The local cache path depends on checkout. Changing it may cause the CLI to clone or load a different system version.                                       |
| `system.repository`                | Component commands parse the system name from this URL and expect a `.git` suffix.                                                                         |
| `variant.structureImplementations` | Install and create destinations are calculated from these directories.                                                                                     |
| `project.platform`                 | System install selects variants from this concrete value. Existing system and variant config may no longer match. Do not change it to a `\|\|` expression. |
| `project.generatedFrom*`           | Generated-project upgrade and support tooling uses these values to identify the source release.                                                            |
| `assets.roots`                     | Roots must stay inside the project and affect Storybook, Vite, Twig asset lookup, and audit behavior.                                                      |
| Legacy `assetRoots` aliases        | `project.assetRoots` and `projectStructure.assetRoots` remain supported, but new configuration should use `assets.roots`.                                  |
| `assets.rebase`                    | Disabling rebasing also disables Emulsify's CSS asset alias normalization and URL repair pipeline.                                                         |
| `assets.selfContainedOutput`       | `false` requires deploying the complete project asset tree alongside build output.                                                                         |
