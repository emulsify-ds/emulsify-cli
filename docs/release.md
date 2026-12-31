# Release

**Merging into `main` authorizes publication.** Open one pull request from
your topic branch into `main`. Review the predicted version, notes and package
contents before you squash merge. Keep the pull request title as the squash
commit subject. Leave the version in `package.json` and the lockfile alone.
semantic-release sets the package version when it publishes.

For a release that needs several pull requests, start a temporary release
branch from `main`. Target that branch with the individual changes, then open
one pull request from the release branch into `main`. Review the combined
release and squash merge it once.

## Pull Request Titles

Use a [Conventional Commit](https://www.conventionalcommits.org/) as the
title. These examples assume the last published tag is `v2.5.1` and `main`
has no other changes waiting to ship.

| Example title                                                                       | What merging publishes |
| ----------------------------------------------------------------------------------- | ---------------------- |
| `docs: explain system installs`, `ci: test Node 26`, `chore(deps-dev): update Jest` | Nothing                |
| `fix(cache): reuse an existing clone`, `perf(cache): download less history`         | Patch, 2.5.2           |
| `feat: choose skins, colorways and extras`                                          | Minor, 2.6.0           |
| `feat(component)!: replace the output format`                                       | Major, 3.0.0           |

For package updates, use `chore(deps)` or `chore(deps-dev)` for routine
maintenance. **Only use `fix(deps): …` to publish a dependency update** that
fixes a problem for CLI users. Check the titles on automated pull requests too.

The title must cover at least the largest release required by the commits
in the pull request. A `feat:` title can cover several `chore:` commits. A
`fix:` title over a `feat:` commit fails, as does `docs:` over a `fix:`.
A conventional title and commits that publish nothing pass.

Mark a breaking title with `!` before the colon. The analyzer and release
notes also recognize `BREAKING CHANGE:`, `BREAKING CHANGES:` and `BREAKING:`
in commit messages. Use uppercase and include the colon. Ordinary prose
beginning with “Breaking” has no effect. Check the squash body for unintended
breaking markers before merging.

## Preview a Release

Use a full checkout with tags. Run the preview from the topic branch.

```bash
git fetch origin --tags
npm run release:analyze -- --base origin/main --head HEAD --title "feat: choose skins, colorways and extras" --notes
```

The preview checks the proposed title against the pull request commits.
It then combines the title with any unreleased commits already on the base.
For example, it prints `Merging this publishes 2.6.0 (minor, after v2.5.1).`
or `Merging this publishes nothing.`

Omit `--title` to analyze the actual commits since the latest stable `vX.Y.Z`
tag reachable from the base. This is how the publication workflow checks
`main`. Omit `--notes` for just the prediction in the terminal. In GitHub
Actions the job summary includes the prediction and any release notes.
The preview never publishes, tags or edits package files.

## Write Release Notes

For a release with several changes, write `docs/releases/<version>.md`
using the predicted version without a `v`. See [the 2.6.0 notes](./releases/2.6.0.md).
Describe what users can do and any steps they need to take when upgrading.
If the prediction changes, rename the file and review the notes again.

`scripts/release-notes.mjs` keeps the generated heading with its comparison
link and replaces the rest with the written notes, omitting the file's
top-level title. Without a file for that version, it uses the generated notes
in full. Preview the result with `--notes` before merging.

## Required Validation

Read-only CI runs for every pull request and every push to `main`.

- **Unit** runs on Linux, macOS and Windows with Node.js 24, and on Linux
  with Node.js 26. Each job installs from the lockfile, builds, typechecks
  and runs unit, release and end-to-end tests.
- **Package** uses Node.js 26 from `.nvmrc`. It checks formatting, builds, and runs
  `git diff --exit-code -- src/types` to catch stale generated types. It
  checks the package contents and installs a real tarball in a temporary
  project. The smoke test exercises help, version reporting and system
  creation in dry-run and scaffold modes.
- For pull requests into `main`, **Package** reads the current title with
  `gh pr view` using read access to contents and pull requests. After editing
  a title, re-run the job and review the updated release summary.

## Validated Main Publication

A push to `main` starts the **Publish** workflow in `publish.yml`.
Both jobs use Node.js 26 from `.nvmrc` because the release tools require
Node.js 26.13 or newer.

1. **Validate Main Commit** checks out the pushed SHA and runs
   `npm run release:verify`. This checks formatting and types, runs all tests
   and the build, checks package contents, smoke-tests the tarball and
   previews the release from Git history.
2. **Publish Package** checks out the same SHA, rebuilds, runs
   `npm run semantic-release -- --dry-run` and then runs
   `npm run semantic-release`. A run with nothing to publish succeeds.

`scripts/release.mjs` refuses all pull request runs and requires `--dry-run`
outside CI. Before a real run it checks for `ACTIONS_ID_TOKEN_REQUEST_URL`
and npm 11.5.1 or later. These checks run before `@semantic-release/core`
can create a tag. The registry can still reject the workflow's identity
at publish time.

When a release is due, `@semantic-release/exec` uses the npm that comes with
Node.js. It runs `npm version` with the predicted version,
`--no-git-tag-version` and `--allow-same-version` in the workflow checkout.
The engine creates and pushes the Git tag, then the plugin runs `npm publish`.
After npm succeeds, `@semantic-release/github` creates the GitHub release.

A new push leaves an active publication running. semantic-release checks
whether the checkout is current with `main` before releasing.

npm uses [Trusted Publishing](https://docs.npmjs.com/trusted-publishers/)
for `emulsify-ds/emulsify-cli`. The trusted identity includes the exact
workflow filename `publish.yml`. Keep that name and the release job's
`id-token: write` permission for GitHub OIDC. The package requests provenance.
Only the release job needs write access to GitHub and the ability to publish.
Keep semantic-release, including its authenticated dry run, in that job.

## Recover After a Tag Was Created

Pause further merges. Compare the failed run's SHA with the remote tag and
check npm and GitHub separately. Replace `2.6.1` with the failed version in
these read-only checks.

```bash
git ls-remote origin refs/tags/v2.6.1
npm view @emulsify/cli@2.6.1 version
gh release view v2.6.1
```

- **npm has the version.** Preserve the tag and package. Repair any missing
  GitHub release using that tag and the reviewed notes. Ship code corrections
  in a new release.
- **npm has no such version.** Rule out a registry outage, a failed lookup
  or a publish still in progress. A retry with the tag in place can skip
  the release because the engine treats the tag as a completed release.
  A maintainer must confirm the tag belongs to the failed run and the
  version was never published before starting recovery.

  1. Delete the orphaned tag from GitHub. Remove any local copy of that
     tag before previewing the release again.
  2. Fix the cause of the failure. For an npm sign-in error, check the
     trusted publisher's repository and workflow filename, the release
     job's OIDC permission and the npm version in the job log.
  3. If the failed SHA is still the tip of `main`, re-run all jobs in
     **Publish** for that SHA. If `main` has advanced, preview the current
     history and use **Publish** for the latest validated commit.

Confirm the npm version, Git tag and GitHub release agree before resuming
merges.
