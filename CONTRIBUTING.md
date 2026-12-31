# Contributing

Thank you for contributing to Emulsify CLI.

- [Development](./docs/development.md) covers setup, repository layout,
  scripts, generated files, and local verification.
- [Release](./docs/release.md) covers branch strategy, semantic-release, and
  the checks applied to release-bound changes.

## Choose the Target Branch

Branch from `main` and open your pull request against `main` unless the task
names a different branch. Maintainers squash merge pull requests. Merging
into `main` can publish to npm as soon as the release checks pass.

When a release needs several pull requests, target the release branch for
each change. Open one pull request from that branch into `main` to publish
the combined changes.

Report suspected vulnerabilities through the private channel in
[SECURITY.md](./SECURITY.md), not through a public issue.

## Commits and Pull Request Titles

Every commit must follow the
[Conventional Commits](https://www.conventionalcommits.org/) format. The
repository extends `@commitlint/config-conventional`, and Husky's `commit-msg`
hook runs `npm run husky:commit-msg` to reject non-conforming commits. Running
`npm install` installs the hooks through the `prepare` script.

Choose a conventional title for each pull request too. For example, these
titles describe a patch, a minor release and a change that publishes nothing.

```text
fix(cache): reuse an available local clone
feat(component): support a new component format
docs: clarify local verification
```

The title becomes the squash commit. For pull requests into `main`, CI rejects
a title that would publish a smaller release than the commits require. For
example, a `fix:` title cannot cover a `feat:` commit. See
[Pull Request Titles](./docs/release.md#pull-request-titles) for dependency
updates, breaking changes and the full release rules.

## Verify the Change

Follow the [Local Verification](./docs/development.md#local-verification)
commands before opening a pull request. Add or update tests for behavior
changes, and explain any verification step you could not run in the pull
request description.
