# Project Initialization

Use `emulsify init` to create a new Emulsify project from a starter repository.

```bash
emulsify init [name] [path]
```

The command clones a starter, writes `project.emulsify.json`, installs dependencies,
and runs the starter init hook when present. It then [records the starter files](#starter-files),
removes the starter `.git` directory, and prints next-step guidance.

## Emulsify Core 5

Emulsify Core 5 requires Node.js 26.13.0 or later. After `emulsify init`, switch
to a compatible Node.js version and run these commands in the new project root
to install Core before a [system that requires it](./systems.md#package-requirements).

```bash
npm install @emulsify/core@^5
emulsify system install
```

## Platform And Starter Resolution

The CLI tries to determine the platform from the current working directory before prompting or using defaults.

Built-in project platforms are `drupal`, `wordpress`, and `none`.

| Detection                                                               | Result                                                                                  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Drupal Composer project with `extra.drupal-scaffold.locations.web-root` | Platform `drupal`, target parent `<web-root>/themes/custom`.                            |
| Standard WordPress site with `wp-content/themes`                        | Platform `wordpress`, target parent `wp-content/themes`.                                |
| Bedrock WordPress site with `web/app/themes`                            | Platform `wordpress`, target parent `web/app/themes`.                                   |
| Composer/custom web-root WordPress site with `web/wp-content/themes`    | Platform `wordpress`, target parent `web/wp-content/themes`.                            |
| Existing Emulsify project found by `project.emulsify.json`              | Platform `none`, target parent `<project-root>/web/themes/custom`.                      |
| No detectable platform                                                  | Use `--platform`, prompt in an interactive terminal, or use `--yes` to accept defaults. |

When the platform cannot be detected and stdin is a TTY, the prompt choices are:

```text
? Platform:
❯ drupal
  wordpress
  none
```

Built-in starter repositories:

| Platform    | Repository                                                  | Checkout |
| ----------- | ----------------------------------------------------------- | -------- |
| `none`      | `https://github.com/emulsify-ds/emulsify-starter`           | `main`   |
| `drupal`    | `https://github.com/emulsify-ds/emulsify-drupal-starter`    | `main`   |
| `wordpress` | `https://github.com/emulsify-ds/emulsify-wordpress-starter` | `main`   |

You can override starter resolution with `--starter` and `--checkout`.

## Interactive Output

Interactive init asks for missing values, then prints compact next steps.
When init detects that it is running inside a Drupal project, it also reminds you to install the required Drupal Composer packages.

```text
✔ Project name: britty
[====================] 100% initialization complete

Created an Emulsify project in britty.

Detected a Drupal project.

Install the required Drupal packages with Composer:
  composer require drupal/emulsify drupal/emulsify_tools
  drush en emulsify_tools -y

The generated Drupal starter uses drupal/emulsify as its base theme and emulsify_tools for Drupal integration, so both packages must exist in the Drupal codebase.

Next, choose a component system:
  emulsify system install
```

For platform `none`, or when `drupal` is selected manually outside a detected Drupal project, the Drupal package reminder is omitted:

```text
Next, choose a component system:
  emulsify system install
```

## Target Directory

The `[path]` argument is the parent directory. The CLI creates the project inside that parent using the machine name.

```bash
emulsify init "Marketing Site" ./projects --platform none
```

Creates:

```text
./projects/marketing-site
```

Drupal machine names use underscores:

```bash
emulsify init "My Theme" ./web/themes/custom --platform drupal
```

Creates:

```text
./web/themes/custom/my_theme
```

WordPress child themes use hyphens and are initialized into the detected themes directory:

```bash
emulsify init "My Theme" --platform wordpress
```

When run inside a standard WordPress site, this creates:

```text
wp-content/themes/my-theme
```

When run inside a Bedrock site, this creates:

```text
web/app/themes/my-theme
```

If the target already exists, initialization stops with an error and does not overwrite the directory.

## Failed Initialization And Cleanup

Init atomically creates the target directory before cloning. If the target
already exists or another process creates it during preflight, initialization
stops without removing it. If a later step fails, including recording starter
files or removing Git metadata, the CLI identifies the failed phase and removes
the incomplete target so you can retry the same command.

If automatic cleanup also fails, the error includes the target path and asks you to remove it manually before retrying. A target that existed before init started is never removed; the preflight occupied-target check stops before cloning begins.

## Machine Names

If `--machineName` is omitted, the CLI derives one from the project name by removing non-alphanumeric characters, replacing spaces, and lowercasing the result.

| Platform    | Project Name     | Derived Machine Name |
| ----------- | ---------------- | -------------------- |
| `none`      | `Marketing Site` | `marketing-site`     |
| `drupal`    | `My Theme`       | `my_theme`           |
| `wordpress` | `My Theme`       | `my-theme`           |

Use `--machineName` when the folder name or Drupal theme machine name must be exact.

```bash
emulsify init "My Theme" ./web/themes/custom --platform drupal --machineName custom_theme
```

## Non-Interactive Initialization

In non-TTY environments, the command does not prompt. Provide the needed values as arguments and flags.

```bash
emulsify init "Build Theme" ./web/themes/custom --platform drupal --yes
```

With `--yes`, missing values use the current defaults:

| Value         | Default         |
| ------------- | --------------- |
| Project name  | `emulsifyTheme` |
| Target parent | `./`            |
| Platform      | `drupal`        |

Explicit arguments and flags still take precedence over `--yes` defaults.

In non-interactive mode, provide `--platform drupal`, `--platform wordpress`, or `--platform none` when auto-detection is unavailable.

## Custom Starter

Use a custom starter when the built-in starter list does not match the project.

```bash
emulsify init "Client Theme" ./web/themes/custom \
  --platform drupal \
  --starter https://github.com/example/client-starter \
  --checkout v1.2.0
```

If `--checkout` is omitted, the starter repository default branch is cloned.

## Generated Project Configuration

After init, the generated `project.emulsify.json` stores a concrete platform value. It never stores compatibility expressions such as `drupal || wordpress` in `project.platform`.

When a starter already contains `project.emulsify.json`, the requested platform, project name, machine name, and starter repository replace the starter's template identity. Init preserves other starter settings, including Drupal Single Directory Component output and the optional top-level [`storybook` object](./configuration.md#storybook-configuration).

For a Drupal init, the file looks like this:

```json
{
  "project": {
    "platform": "drupal",
    "name": "My Theme",
    "machineName": "my_theme",
    "singleDirectoryComponents": true
  },
  "starter": {
    "repository": "https://github.com/emulsify-ds/emulsify-drupal-starter"
  }
}
```

Systems and variants are added later by `emulsify system install`.

## Starter Init Hook

If the cloned starter contains `.cli/init.js`, the CLI runs it with Node.js after dependencies install and before the starter `.git` directory is removed. The hook process runs with its working directory set to the hook file directory.

Starter hooks are useful for one-time project setup that belongs to the starter rather than the CLI.

## Starter Files

After the hook runs and before removing `.git`, init records the project's
files in `emulsify.lock.json`. This includes tracked files and new files Git
does not ignore, so a file renamed by the hook is recorded under its new name.
Init skips symbolic links, `node_modules`, `project.emulsify.json`,
`emulsify.lock.json`, `package.json`, and `package-lock.json`. A starter that
ships its own [install lock](./configuration.md#install-lock) keeps it unchanged.

The first system install can replace an untouched starter file. For example,
Compound supplies its own `templates/layout/page.html.twig` for Drupal. If you
edit the starter's template before installing Compound, the CLI keeps your
version and reports the path to Compound's copy in the cache.

With a new starter lock, `emulsify component list` reports that no components
are installed. The `--json` option returns empty `available` and `installed` arrays.
