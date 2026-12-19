# 0010 — Plugin packaging, versioning and compatibility

## Context

The app requires its companion plugin (ADR 0001), but site owners install plugin updates by hand, and the app
and plugin are released together while sites update them at different times. An old plugin must never break
a newer app silently, and a site must be able to tell which plugin it runs. Must-use plugins don't fire
activation hooks, and a regular plugin can be deactivated, missing hooks while it is off.

## Decision

- **Packaging.** The build produces one PHP file that works both as a regular plugin and dropped into
  `mu-plugins/`. The app's Docker image bundles the matching zip, and onboarding and the update screens offer
  it for download. There is no separate release channel for the plugin.
- **Install modes.** Schemas are created and upgraded from a db-version option checked on every load, never
  from activation hooks. Deactivation marks the indexes stale, and the server drives a time-budgeted
  maintenance step that builds and repairs them (no WP-Cron).
- **Two version numbers.** The release version (semver, in the header and `WPU_VERSION`) and the API level
  (`WPU_API`, `major.minor`). The plugin's info route reports both and the features it implements, and its
  shape never changes, so any plugin, even an incompatible one, can be identified.
- **The server declares what it needs:** a required API major and minimum minor (blocking), and optional
  features (non-blocking). It reads the bundled build's version and features at startup, and reports one
  plugin state the client turns into onboarding, a blocking screen, or an update notice.
- **Update policy:**
  - solve problems in the server or client whenever possible;
  - within a major, the plugin API only grows: routes, parameters and fields are never renamed or removed;
  - new capabilities ship as optional features, so an older plugin degrades instead of blocking;
  - the minimum minor is raised only for a security or data-correctness fix;
  - releases are infrequent, each with user-facing notes.
- **Compatibility is tested:** CI runs the integration suite's API tests against the current build and
  against the oldest supported release (built from its release tag). Shipped plugin source never changes
  without a version bump.
- **Minimums:** WordPress 7.0 and PHP 8.1. Below them the plugin registers no routes and logs why, so the app
  shows its setup screen instead of failing on missing functions.

## Alternatives considered

- **A must-use plugin only.** Simpler, but many site owners can't copy files into `wp-content` and expect to
  install from wp-admin.
- **One version number.** It couldn't distinguish "a newer build" from "a different API", so every release
  would look like a required update.
- **Requiring the exact bundled version.** Every app update would force a manual plugin update.
- **Activation hooks for schema setup.** Must-use plugins never fire them.
- **WP-Cron for index maintenance.** Unreliable on low-traffic sites; the server already polls the site.
- **Testing the must-use install in CI** (the install-sensitive tests with the single file in
  `mu-plugins/`). Dropped to keep one integration suite; the rule above that nothing relies on activation
  hooks is what keeps that install working.
- **Lower WordPress and PHP minimums.** More code paths and older APIs to test against, for sites the app
  can't test.

## Consequences

- Plugin changes are deliberately rare; features are designed server- and client-side first.
- Every API addition needs a feature flag or a minor bump, and the server and client must handle its
  absence.
- Older sites stay on the app's previous major release.
- The must-use install isn't tested automatically; a change to how the plugin loads or sets up its schema
  needs a manual check of that install.
