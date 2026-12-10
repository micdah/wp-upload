# 0021 — CI and releases

Status: Accepted

## Context

The repository ships two artifacts: the app's Docker image and the companion plugin, which is bundled in the
image (ADR 0010). Users pull the image by tag; site owners install plugin updates by hand and read what changed
in the app. CI must catch regressions on every pull request without publishing anything.

## Decision

- **Two test workflows,** neither of which publishes:
  - `ci.yml`, the baseline for every pull request: install, Biome and the repository's own checks, both
    typechecks, the client build, the server tests, and the Docker image with smoke checks of health, the
    public page, the session-only API and login;
  - a workflow that runs the Docker stack suites (`dev/run`, ADR 0020) as parallel jobs, plus the dependency
    audit (ADR 0012) and an opt-in, report-only performance job.
- **App releases:** every merge to `master` builds and pushes the image, tagged `latest` and with a semver tag
  derived from the previous one. The bump is a patch by default; a merge commit message containing `#major`
  or `#minor` bumps that part. A release that breaks compatibility (a new requirement, a removed setting) is a
  major, with a GitHub release and upgrade notes.
- **Plugin releases** are tagged `plugin-v<version>` on the commit that reaches `master`. CI's oldest-plugin
  compatibility run builds from the oldest such tag that still meets the server's required API level.
- **Plugin release notes** live in `plugin/CHANGELOG.md`, written for site owners; the build turns its dated
  sections into the zip's changelog, which the app shows on its update screens.

## Alternatives considered

- **Patch tags only.** Users pinning a major couldn't tell a breaking release from a fix.
- **A separate release channel for the plugin** (its own downloads or wordpress.org). More to maintain; the
  bundled zip always matches the app that offers it.
- **Folding the stack suites into `ci.yml`.** `ci.yml` stays a fast, dependency-light baseline that any pull
  request can run; the stack suites need Docker stacks and caches.
- **Developer-facing plugin changelog.** Site owners read it in the app, so it is written for them.

## Consequences

- Release type is chosen in the merge commit message; forgetting `#major` on a breaking release publishes a
  patch tag.
- The plugin tag must be pushed with the release, or the oldest-plugin run keeps testing an older build.
