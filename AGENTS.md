# Emulsify CLI

Emulsify CLI is a TypeScript command-line tool, published to npm as `@emulsify/cli`, that creates Emulsify projects and installs component systems into them.

## Set up

Check `node -v` first, then follow [Setup](docs/development.md#setup).

## Check your work

Run the test file that covers your change. These examples focus on the skin commands.

```bash
npm run test:unit -- --no-coverage src/handlers/skin.test.ts
npm run build && node --test ./test/e2e/skin-commands.test.mjs
```

Before you report a change as finished, run `npm run verify` and report its result.

## Rules for every task

- Branch from the branch the task names, and open the pull request against it. If the task names none, use `main`.
- Choose a [conventional pull request title](docs/release.md#pull-request-titles) that covers the largest release required by the commits. The title becomes the squash commit.
- Merging to `main` can publish to npm. Leave merges to `main`, version changes, tags, and `npm run semantic-release` to a maintainer. Use `npm run release:analyze` for a safe preview.
- Leave the Husky hooks on. `git push` runs the full test suite, so allow a few minutes for it.
- Run the CLI by hand only in a temporary project with a temporary home directory, as [Run the CLI by hand](docs/development.md#run-the-cli-by-hand) shows.
- Ask before you add a runtime dependency, remove or rename a command or flag, or change the format of `project.emulsify.json` or `emulsify.lock.json`. Existing projects depend on all of these.

## Read before you change

- Commands, flags, prompts, or output — read [Add or change a command](docs/development.md#add-or-change-a-command) before editing `src/index.ts`, `src/program.ts`, or `src/handlers`.
- Files in `src/schemas` — read [Change a schema](docs/development.md#change-a-schema).
- Code that writes to a user's project — read [Write to a project](docs/development.md#write-to-a-project).
- Tests — read [Unit tests](docs/development.md#unit-tests) and [End-to-end tests](docs/development.md#end-to-end-tests) before adding or changing one.
- Skins, colorways, or system manifests — read [System repository shape](docs/systems.md#system-repository-shape) for the format that system authors rely on.
- Cache or hooks — read [Hooks and cache](docs/hooks-and-cache.md) before editing `src/util/cache` or `src/util/fs/executeScript.ts`.
- Commits and pull requests — read [Contributing](CONTRIBUTING.md) before you commit, and fill in the [pull request template](.github/PULL_REQUEST_TEMPLATE.md).
- CI, versions, or publishing — read [Release](docs/release.md) before editing `.github/workflows`, `scripts`, or `release.config.cjs`.
