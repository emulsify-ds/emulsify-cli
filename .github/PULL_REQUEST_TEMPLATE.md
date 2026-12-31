# Pull Request

> The pull request title becomes the squash commit. Use a conventional title
> that covers the largest release required by the commits. For pull requests
> into `main`, check the **Package** job summary before merging. A `fix:` title
> publishes a patch, a `feat:` title publishes a minor release, and a `docs:`
> title publishes nothing.

## Summary

<!-- What changed, and why is this the right change for Emulsify CLI? -->

## Related Issue

<!-- Use "Closes #123" when this pull request should close an issue. -->

## Verification

<!-- Explain any omitted check below. -->

- [ ] `npm run verify`

<!-- Add manual checks or explain why a command was not applicable. -->

## Checklist

- [ ] I added or updated tests for behavior changes.
- [ ] I updated documentation for user-facing changes.
- [ ] I left the package version to the release workflow.
