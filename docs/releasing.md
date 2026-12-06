# Releasing

Skewstone is pre-alpha. Releases are cut by a maintainer when there is something worth moving the public demo for, not
after every merge. Versions follow semantic versioning; while the version is 0.x, a minor bump may break things.

## Every change

1. Work on a branch, open a pull request against `main`.
2. CI (`.github/workflows/ci.yml`) runs typecheck, unit tests, API tests and the Playwright e2e suite. `main` is protected: those checks must
   pass, and nobody force-pushes to it.
3. Add a line under **Unreleased** in [CHANGELOG.md](../CHANGELOG.md) when the change is visible to users, operators
   or plugin authors.
4. Merge with a merge commit.

## Cutting a release (maintainers)

1. On a branch, move the **Unreleased** notes under a new `## vX.Y.Z (date)` heading and bump `version` in
   `package.json`. Open a PR and merge it when CI is green. When the minor version changes, widen the `sitebuilder`
   range of every official plugin to include it and bump each plugin's `version`: the core refuses a plugin whose range
   leaves it out, and the demo's golden build stops on one.
2. Tag the merge commit on `main` with an annotated tag and push it:
   `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`.
3. Create the GitHub Release from the tag, pasting that version's CHANGELOG section as the notes:
   `gh release create vX.Y.Z --title vX.Y.Z --notes-file <notes.md>`.
4. Optionally move the public demo to the tag with `deploy/skewstone/deploy-demo.sh vX.Y.Z` (see
   [deploy/skewstone/README.md](../deploy/skewstone/README.md)). It has its own rollback. Rebuild and sign the plugin
   repository first if the official plugins changed.

There is no published Docker image yet. Self-hosters build the image from the tag (`docker compose build`), as in
[operations](16-operations.md#upgrades).

## npm packages

`packages/create-skewstone-plugin` is versioned and published on its own by a maintainer. Bump its `package.json`,
note it in the CHANGELOG, and publish from a clean checkout of the tagged commit.

## Official plugins

Official plugin packages are signed by a maintainer with the plugin signing key, which never goes into the repo, CI
or the demo host. Contributors never need it.
