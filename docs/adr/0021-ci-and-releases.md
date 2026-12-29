# 0021 — CI and releases

## Context

The repository ships two artifacts: the app's Docker image and the companion plugin, which is bundled in the
image (ADR 0010). Users pull the image by tag; site owners install plugin updates by hand and read what changed
in the app. CI must catch regressions on every pull request, whatever branch it targets, without publishing
anything, and every merge to `master` must publish what was tested.

## Decision

- **Two workflows:**
  - **CI Test** runs every gate on every pull request, into any branch: the repository's checks, the unit
    tests, the integration suite on the Compose stack split over parallel jobs (ADR 0020), its API tests
    against the oldest supported plugin (ADR 0010), and the dependency audit (ADR 0012). It never publishes.
  - **CI Build** runs on every merge to `master`: the fast checks and a smoke test of the Docker image, then
    the release below. It runs one at a time and is never cancelled part-way through.

  What each job runs is in [development.md](../development.md#ci).
- **App releases:** every merge to `master` tags the commit with a semver version derived from the previous one
  and pushes the image tagged `latest` and with that version. The bump is a patch by default; if any commit
  message merged since the last version tag contains `#major` (or else `#minor`), that part is bumped instead.
  A release that breaks compatibility (a new requirement, a removed setting) is a major: its merge commit
  message says `#major`, and the README carries its upgrade notes.
- **Plugin releases** are tagged `plugin-v<version>` on the first released commit that bundles that version.
  CI Build pushes the tag when the bundled plugin's version has none yet. CI's oldest-plugin compatibility run
  builds from the oldest such tag that still meets the server's required API level.
- **No GitHub releases** for the app or the plugin. The image is the distribution and the plugin ships inside
  it; upgrade notes for a major live in the README.
- **Plugin release notes** live in `plugin/CHANGELOG.md`, written for site owners; the build turns its dated
  sections into the zip's changelog, which the app shows on its update screens.
- **Dependency updates:** dependencies are pinned, the production image's base images included, so a release
  contains what CI Test ran on. Renovate keeps every pin current:
  - Its pull requests pass the same gate as any other, and a maintainer merges them: there is no automerge.
  - Updates are batched on a schedule, because every merge publishes a release. Security updates to direct
    dependencies don't wait for it. The dependency audit catches the transitive ones (ADR 0012).
  - The PHP versions the plugin is checked on, the MariaDB release line and the Node major change only by a
    maintainer's decision.

## Alternatives considered

- **A fast baseline workflow on every pull request plus a separate stack workflow,** with GitHub releases
  carrying the upgrade notes for a major, and plugin tags pushed by hand. Replaced: the two workflows ran the
  same checks twice; the stack workflow was limited to one branch, so pull requests to `master` didn't run the
  stack gates; nothing consumed the GitHub releases; and a plugin tag forgotten at release left the
  oldest-plugin run testing an older build.
- **Patch tags only.** Users pinning a major couldn't tell a breaking release from a fix.
- **A separate release channel for the plugin** (its own downloads or wordpress.org). More to maintain; the
  bundled zip always matches the app that offers it.
- **Developer-facing plugin changelog.** Site owners read it in the app, so it is written for them.
- **Floating base images for the production image.** Every release would pick up the newest patches without a
  pull request, but could ship a base image no test ran on.

## Consequences

- The full gate runs on pull requests only. A change that reaches `master` without a pull request gets only
  CI Build's fast checks and smoke test before it is published.
- The release type is chosen in commit messages: forgetting `#major` on a breaking release publishes a patch
  tag, and a stray `#major` or `#minor` in any merged commit message bumps that part.
- Plugin tags follow the bundled version without a manual step. A shipped plugin change without a version bump
  would get no tag of its own; the version-bump check on pull requests prevents it.
- The upgrade notes for a major must be in the README when it merges, since nothing else carries them.
- Security patches in the base images reach users only when an update pull request is merged.
- Every merged update publishes an app release, also when it only touches development tooling.
