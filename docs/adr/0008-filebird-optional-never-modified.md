# 0008 — FileBird is optional and never modified

Status: Accepted

## Context

Many sites organise media with FileBird, a third-party folders plugin; its free edition is Lite, and Pro adds
folder colours and sorting. Its data must stay valid for its own UI and its upgrades, and its internals change
between releases, including security releases. FileBird also has a per-user mode, in which each user sees
only their own folders. No Pro licence is available for testing.

## Decision

- **FileBird is optional.** Without it, the app has no folder UI at all.
- **Never modify FileBird:** no schema changes (not even an index), no direct writes to its tables, no changes
  to its options. Every folder change goes through FileBird's own PHP functions, so its hooks fire. Reads may
  query its tables read-only.
- Anything faster lives in the plugin's own tables: the media index keeps a copy of each item's folder,
  updated by the plugin's own folder routes and by FileBird's hooks for changes made elsewhere, and repaired
  by maintenance.
- **Pro features** (folder colours, sorting by name) are offered only when Pro is detected from public signals,
  and colours are written only through FileBird's own colour function. On Lite, folders show in FileBird's
  manual order only.
- **Per-user mode is read-only:** the column shows the user's own folders with a notice, browsing and
  filtering work, and every folder change is refused. FileBird resolves its user before WordPress
  authenticates an Application Password, so its own mutations misbehave for API clients.

## Alternatives considered

- **FileBird's internal `filebird/v1` REST routes.** Undocumented, changed in security releases, and tied to
  FileBird's user resolution. Rejected.
- **FileBird's public API.** Too limited (no rename, move or delete, no folder of an item).
- **An index on FileBird's relation table** to make Uncategorized and folder filters fast. Rejected as a
  modification of FileBird; the plugin's own index does the job.
- **Showing Pro features unconditionally, or hiding them always.** Unconditional would write data Lite doesn't
  read; always hidden would take colours away from Pro users. Detection with a filter to override it is the
  middle way, tested against simulated data only.
- **Sorting folders by name on Lite.** It is a Pro feature; Lite users keep FileBird's manual order and reorder
  by dragging or Move up / Move down.
- **Supporting per-user mode for writes.** Not possible reliably through an Application Password.

## Consequences

- FileBird's own UI and upgrades keep working unchanged.
- The plugin depends on FileBird's PHP functions and must feature-detect them; it reports FileBird's version,
  and a missing function fails its operation clearly. Compatibility is tested against one pinned FileBird
  version.
- Pro behaviour is unverified against a licensed site; the first Pro user's report is the first live check.
