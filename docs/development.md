# Development

Emulsify CLI is a TypeScript project that builds to the `dist` directory and publishes the `emulsify` binary from `dist/index.js`.

## Setup

Emulsify CLI supports Node.js 24 and newer. For development, use Node.js 26.13
or later in the 26.x line. The release tools require at least 26.13.
`nvm install` and `nvm use` read the major version from `.nvmrc`.

The CLI, `npm run build`, and `npm run test:unit` stop with an upgrade
message on Node.js versions below 24.

```bash
nvm install
nvm use
npm ci
npm run build
```

Use `npm link` to put the local CLI on your `PATH`, then check its help.

```bash
npm link
emulsify --help
```

## Dependency Updates

Dependabot groups minor and patch updates to development tools into one
weekly pull request. Two packages are excluded from automatic updates.

| Package    | Version to keep  | Reason                                                                                                                                       |
| ---------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Jest       | `30.4.2` exactly | With Jest 30.5.2, the full `npm audit` count rose from 44 to 53 in the initial trial and to 52 in a clean install with the updated lockfile. |
| TypeScript | 6.x              | `ts-jest` 29 requires TypeScript `>=4.3 <7`. Wait for support for TypeScript 7.                                                              |

When revisiting either hold, run `npm outdated`, `npm audit --omit=dev` and
`npm audit` on Node.js 26. On Node.js 24, npm warns about the release tools'
engine requirements and can list older, compatible versions as the latest.
Run `npm ci` and `npm run verify` on both Node.js 26 and 24.
Update the corresponding ignore rule in [Dependabot](../.github/dependabot.yml)
when the reason for the hold no longer applies.

## Source Layout

| Path                | Purpose                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `src/index.ts`      | CLI startup, version output, and root help.                                                                  |
| `src/program.ts`    | Commander command composition and top-level error handling.                                                  |
| `src/handlers`      | Handlers for `init`, `audit`, `system`, `component`, `skin`, `colorway`, `extra`, and `cache` commands.      |
| `src/handlers/hofs` | `withSession` frames command output. `withEmulsifySystem` loads the configured system and variant.           |
| `src/lib`           | Session rendering, logging, terminal colors, root help, constants, and CLI errors.                           |
| `src/schemas`       | JSON Schemas for project, system, and variant configuration.                                                 |
| `src/scripts`       | TypeScript maintenance scripts, including schema type generation.                                            |
| `src/types`         | Type modules. Generated schema types are prefixed with `_`.                                                  |
| `src/util`          | Platform detection, cache utilities, filesystem helpers, component generation, and project config utilities. |
| `scripts`           | Benchmark, package verification and release-calculation scripts and tests.                                   |
| `test/e2e`          | End-to-end tests that run the built CLI against temporary local Git repositories.                            |

## Scripts

| Script                       | Purpose                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `npm run clean`              | Remove all generated files from `dist`.                                                            |
| `npm run build`              | Clean `dist`, generate schema types, compile the runtime package, and mark the CLI bin executable. |
| `npm run bench -- <version>` | Compare the built CLI with a published version on this machine.                                    |
| `npm run build-schema-types` | Generate TypeScript definitions from JSON Schema files.                                            |
| `npm run build-ts`           | Compile TypeScript with `tsconfig.dist.json`.                                                      |
| `npm run pack:dry-run`       | Inspect npm's structured package manifest and assert the expected runtime-only contents.           |
| `npm run smoke:pack`         | Pack the real tarball, install it in a clean temporary project, and run the installed CLI.         |
| `npm run watch`              | Rebuild when files in `src` change.                                                                |
| `npm run watch-ts`           | Recompile TypeScript when files in `src` change.                                                   |
| `npm run format`             | Format `.js`, `.cjs`, `.mjs`, and `.ts` files throughout the repository with Prettier.             |
| `npm run format:check`       | Report Prettier formatting issues in the same files.                                               |
| `npm run husky:commit-msg`   | Validate a commit message with the repository's conventional commitlint rules.                     |
| `npm run husky:pre-commit`   | Run the repository's lint-staged pre-commit checks.                                                |
| `npm run husky:pre-push`     | Run the complete test suite before pushing.                                                        |
| `npm run test`               | Run unit and release tests, build the CLI, then run the end-to-end suite.                          |
| `npm run test:e2e`           | Run the built CLI end to end with Node's test runner.                                              |
| `npm run test:unit`          | Run the Jest unit suite with coverage.                                                             |
| `npm run test:release`       | Run the release-calculation integration tests with Node's test runner.                             |
| `npm run type`               | Run TypeScript checking without emitting files.                                                    |
| `npm run verify`             | Check formatting and types, run the full test suite including its build, and verify the package.   |
| `npm run twatch`             | Run Jest without coverage in watch mode.                                                           |
| `npm run release:analyze`    | Preview the release from Git history or a proposed squash title without publishing.                |
| `npm run release:verify`     | Run local verification and analyze the predicted release before publication.                       |
| `npm run semantic-release`   | Publish to npm and GitHub in the trusted `main` workflow.                                          |
| `npm run prepare`            | Install this repository's Husky Git hooks after installing dependencies.                           |

## Add or Change a Command

`src/program.ts` declares each command. Use `lazySession` to import the
handler when its action runs and wrap human-readable output in
`withSession`. Two commands bypass the session frame. `audit` passes Core's
output through, and `component list --json` writes plain JSON to stdout. A
handler lives in `src/handlers` and may return a string, which becomes the
closing line of the session. A handler that needs an installed system calls
`withEmulsifySystem` to load the project, system, and variant.

Use this checklist when adding a command or changing its options.

1. `src/program.ts` for the declaration.
2. `src/handlers` for the behavior, with a `*.test.ts` file beside it.
3. `src/types/handlers.d.ts` for the option types.
4. `src/lib/rootHelp.ts` for the hand-written `emulsify --help` screen, and
   `test/e2e/root-help.txt` for its expected output.
5. `test/e2e` for a test that runs the built command.
6. `docs/cli-reference.md`, the command tables in `README.md` and
   `docs/emulsify-info-cli-updates.md`, and the topic page that
   [the documentation index](./README.md) lists for the feature.
   `test/e2e/docs.test.mjs` checks that each grouped subcommand has a row in
   both tables and that its long options, apart from `--help`, appear in the
   reference.

Handlers and utilities follow the same conventions.

- **Output.** Use `log` from `src/lib/log.ts`, or `note` and `spinner` from
  `src/lib/session.ts`. The logger sends warnings and errors to stderr and
  emits plain text when its destination is piped. Notes and spinners use
  plain lines when stdout is piped. `systemInstall.ts` calls `console.error`
  on purpose to print schema errors in a readable form.
- **Expected failures.** Throw `CliError` with a message that tells the user
  what to do next. `src/program.ts` prints it and sets the exit code. Let it
  handle the exit instead of calling `process.exit` in the handler.
- **Prompts.** Call Clack prompts through `runPrompt` from
  `src/util/prompt/index.ts`. It turns Ctrl-C into exit code 130 and requires
  a fallback value or an actionable error when stdin is non-interactive or
  CI is set. Provide a flag or argument when users need to supply a choice
  in those environments.
- **Imports.** Relative imports in `src` end in `.js`, although the source files
  are `.ts`.

## Change a Schema

`src/schemas` holds the JSON Schemas for `project.emulsify.json`
(`emulsifyProjectConfig.json`) and `system.emulsify.json` (`system.json` and
`variant.json`). `variant.json` also supplies definitions that the other two
schemas share. Review both system schemas when adding a variant-level field,
because `system.json` lists the variant properties it accepts.

1. Edit the schema.
2. Run `npm run build-schema-types` and commit the regenerated
   `src/types/_*.d.ts` files. Do not edit those files by hand. CI fails when
   they do not match the schemas.
3. Add system manifest rules that JSON Schema cannot express to
   `src/util/system/validateSystemConfig.ts`.
4. Document the field in [Systems](./systems.md) or
   [Project Configuration](./configuration.md).

Keep new fields in system files optional, because published systems do not have
them. An older CLI may warn about unknown system fields and reject unknown
fields in strict nested objects. A system that depends on a new field should set
`minimumCliVersion`. Unknown fields at the root of `project.emulsify.json` or
inside its `system` object cause the CLI to reject the configuration.

## Write to a Project

When installing, updating, or removing system-managed files, pass the changes
to `runInstallTransaction` in `src/util/project/installTransaction.ts`.
Use its `projectWrites` option for associated `project.emulsify.json` and
`package.json` changes. The transaction protects edited files according to the
install lock, updates `emulsify.lock.json`, and attempts to restore files when
applying a change fails. Package installation and the system install hook run
after the transaction, outside its rollback.

Use `safeResolveWithin` for paths that must stay within a root. Resolve
project destinations against the project root and cached sources against the
system repository root. The install transaction separately checks for symlinks.

[Install Lock](./configuration.md#install-lock) describes the lock file.

## Run the CLI by Hand

Commands can write to the current project, and cloned systems are cached in
`~/.emulsify/cache`. Use a temporary directory as both the project location
and the CLI's home directory.

```bash
npm run build
cli="$PWD/dist/index.js"
sandbox="$(mktemp -d)"
cd "$sandbox"
HOME="$sandbox" node "$cli" system create demo --yes --no-git
```

## Benchmark the CLI

Build the current checkout and choose an exact published version to compare.

```bash
npm run build
npm run bench -- 2.5.0
```

The benchmark installs the published CLI in a temporary directory. It gives
each version its own home directory and two projects, one for Compound
`2.2.0` and one for Emulsify UI Kit `release-2.x`. It clones each system
once and uses that local Git repository as the remote for both versions.
This keeps network latency out of the timings and gives both versions the
same commit, even if the branch advances.

Each command gets one warm-up per version. The benchmark then alternates
between versions for 12 runs each, starting a fresh Node.js process every
time. The table shows median milliseconds. A negative difference means
the local build was faster.

- `--version` and `--help` measure startup and root help.
- `system install --all --yes --skip-npm` starts with an empty project
  for every run. The benchmark resets the files outside the timer and
  reuses the same project path to keep the system cache warm.
- `component list` and `component install <name> --force --skip-npm` run
  in each installed project. The components are `buttons` for Compound
  and `accordion` for UI Kit.

Use a quiet machine for comparisons. Shared runners vary too much for a
timing threshold, so `npm run verify` and CI leave the benchmark out.

## Unit Tests

Unit tests sit beside the code they cover as `*.test.ts` and run with Jest.
`jest.setup.cjs` mocks `simple-git`, `fs`, `child_process`, `@clack/prompts`
and the local `src/util/fs/pathExists.ts` helper in every suite. Check which
API the code uses when a test interacts with the filesystem.

- `node:fs/promises` uses the real filesystem during unit tests unless the
  suite mocks it, as `skin.test.ts` does.
- A suite that needs the real `fs` calls `jest.unmock('fs')` and works in a
  temporary directory, as `rewriteComponentIds.test.ts` does.

Mocks can hide errors in Git, npm, and filesystem calls. When a change depends
on how one of those behaves, cover it with an end-to-end test too.

For a focused test run, pass `--no-coverage` and the test path after `--`.
Use `npm run test:unit` to check the global coverage thresholds.

```bash
npm run test:unit -- --no-coverage src/handlers/componentCreate.test.ts
```

## End-to-End Tests

The tests in `test/e2e/` use Node's test runner to spawn the built binary at
`dist/index.js`. The Git fixtures use local repositories and isolate the home
directory and cache under the operating system's temporary directory. The
interactive cancellation tests require `python3` and a POSIX pseudoterminal
(PTY) and are skipped when either is unavailable.

Keep these tests in `test/e2e/` so they run with the real filesystem, child
processes, and terminal renderer.

Build first, then run one end-to-end file directly:

```bash
npm run build
node --test ./test/e2e/cli.test.mjs
```

## Local Verification

Run these checks before opening a pull request.

```bash
npm ci
npm run verify
```

The package checks verify npm's actual file list, create the tarball, and install
it with its declared runtime dependencies. The smoke test exercises
`emulsify --help`, `emulsify --version`, and
`emulsify system create packed-system --yes --dry-run` using the installed CLI.
It removes temporary tarballs and install projects on success or failure.

For a pull request into `main`, preview the release with the proposed
[pull request title](./release.md#pull-request-titles). Use a checkout with
the full history and tags.

```bash
npm run release:analyze -- --base origin/main --head HEAD --title "feat: add a command" --notes
```

Omit `--title` to analyze the commits since the last stable release. The
preview leaves the package version unchanged.
