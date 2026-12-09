// The install-sensitive subset of the contract tests. `dev/run test plugin-contract`
// runs every spec on the `plugin` install (the restored snapshot, plugin active)
// and on `oldest` (a different code version, so the whole contract can differ),
// and only these on `mu-plugin`, which starts from a site without plugin state
// (WPU_CONTRACT_SCOPE=install-sensitive, see vitest.config.ts).
//
// The rule for adding a spec here: it belongs in the subset when what it checks
// can differ with where or how the same code was installed. That is code reached
// through activation, deactivation or uninstall hooks (none run in mu-plugins),
// schema creation and upgrades without an activation hook (`maybe_upgrade`,
// `ensure_schema`), writes through the index hooks into a freshly created
// schema, anything reading `WPU_FILE`, `__FILE__`, `plugin_dir_*`,
// `WPMU_PLUGIN_DIR` or `is_plugin_active`, what /info reports about the install
// (version, API, features, `install`), the indexes built from an empty state,
// and load order: mu-plugins load before regular plugins, so before FileBird
// and Visual Portfolio, and code that looks for them at load time (rather than
// on `plugins_loaded` or later) sees them missing. Behaviour that only depends
// on the data (image work, facets, uploads) runs on the `plugin` install alone.
export const INSTALL_SENSITIVE_SPECS = [
  // Deactivation over core's REST API; returns early outside the `plugin` install.
  'lifecycle.spec.ts',
  // version, api, features and `install` (Plugin::install_mode, WPMU_PLUGIN_DIR).
  'info.spec.ts',
  // The wpu_rev option, created by the install/upgrade path (Plugin::maybe_upgrade).
  'rev.spec.ts',
  // The media index's schema and lifecycle: building from empty, stale, reconcile.
  'maintenance.spec.ts',
  // Queries served by an index built from an empty table, and the wp_posts fallback.
  'collection.spec.ts',
  // The wpu field, registered by boot() on plugins_loaded in both install modes.
  'field.spec.ts',
  // Writes through the index hooks on a freshly created schema.
  'media.spec.ts',
  // The usage index: its own schema (UsageIndex::ensure_schema) and backfill from empty.
  'usage.spec.ts',
  // FileBird's folders (loaded after a mu-plugin) and index-hook writes on folder moves.
  'folders.spec.ts',
  // Trash and restore write through the index hooks into a freshly created schema.
  'trash.spec.ts',
  // The dev eval route the PHP-level checks above use, beside a mu-plugins install.
  'dev-stack.spec.ts',
  // What runs on a page load (mu-plugins load first; the uninstall callback is a
  // regular plugin's) and the file's own URL.
  'page-footprint.spec.ts',
] as const
