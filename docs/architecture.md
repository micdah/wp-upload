# Architecture

How the media manager is built, and why. For what the UI does see [behaviour.md](behaviour.md); for the
wire formats see [server-api.md](server-api.md) (browser ↔ server) and [plugin-api.md](plugin-api.md)
(server ↔ WordPress plugin); for the dev stack and tests see [development.md](development.md).

## Overview

```
browser ──── /api/library/*, /session ────▶ Express server ──── wp-json/wp-upload/v1 ────▶ companion plugin
 (React client)                              (thin proxy)   ──── wp-json/wp/v2 ─────────▶ WordPress core
```

Three parts, each with one job:

- **The companion plugin** (`plugin/wp-upload-companion/`, PHP) does all SQL: the ordered collection,
  facet counts, folders over FileBird, batch metadata, trash, the where-used index and in-place image
  operations.
- **The server** (`server/`, Express on Node 24, `.ts` run directly) holds the WordPress credentials, the
  login session and nothing else of importance. It proxies, normalises WordPress and plugin answers into the
  app's types, caches reads by library revision, runs long operations as in-memory jobs, streams downloads
  and bundles the plugin zip. It keeps no state that a restart would need.
- **The client** (`client/`, React 19, Mantine 9, Vite) holds the whole ordered collection and renders it.

`shared/` holds the wire types both sides compile against: `library-api.ts` (server ↔ client),
`plugin-api.ts` (server ↔ plugin), zod schemas and fixtures. Files the server imports at runtime have no
dependencies (types and `as const` lists only), because the image installs only the server's production
dependencies; the schemas and fixtures are for tests and mocks.

## Why a companion plugin

Core's REST API can't serve this app. It has no stable order across paging when items change, no sort or
filter by file size, dimensions, file name or missing alt text, no folder filter, no batch writes, no
"where is this used", no restore, regenerate or replace, and its image edit always creates a new attachment.
FileBird's public API can't rename, move or delete folders, can't tell which folder an item is in, and
`/wp/v2/media` can't be filtered by folder. Working around that from the server would mean a second index of
the site kept in sync by polling, which is exactly what WordPress's own database already is.

So the plugin is required, always, with or without FileBird: one capability set, no degraded modes. It
exists for these reasons:

- **One ordered query.** `GET /collection` returns the folder's whole filtered, sorted list in one SQL query
  over the plugin's own `wpu_media_index` table, with the item id as the tie-breaker, so the order is total
  and stable. Every view (grid, filmstrip, stepping in detail, Save & next) walks that same list.
- **Indexes.** `wpu_media_index` denormalises what sorting and filtering need (dimensions, size, file name,
  kind, alt-text presence, searchable text, the FileBird folder), with indexes for each, so `/collection`,
  `/facets` and Uncategorized stay within 300 ms at 50,000 items without scanning FileBird's relation table.
  The usage tables (`wpu_usage`, `wpu_usage_sources`) do the same for where-used.
- **In-place image edits.** Edits, restore, regenerate and replace keep the item's id and URL, as wp-admin's
  editor does, so posts that embed the image show the change. Core's `wp_save_image()` can't be used over
  REST and writes a new file name, so the plugin runs its own `WP_Image_Editor` pipeline with backups for
  undo (10 steps) and Restore original.
- **FileBird only through its own functions.** The plugin never writes FileBird's tables or options and adds
  no index to them; folder changes go through FileBird's PHP functions so its hooks fire, and reads may query
  its tables read-only. FileBird's internal REST routes are not used: they are undocumented, and FileBird
  resolves its user before Application Password authentication.

It does nothing else: no settings page, no front-end output, no WP-Cron (the server drives index
maintenance), and it never answers HTTP 401, because under `/api` a 401 means "your app session is gone";
missing capabilities are 403.

## The library revision and caching

The plugin keeps an option, `wpu_rev`, that every change to media, metadata, folders, trash or usage bumps
through hooks, wherever the change came from (the app, wp-admin, another plugin). Every plugin answer that
reads library data carries the revision it read *before* its query, so a response is never tagged newer than
its data. This one number replaces ETags per item and sweeps over ids:

- The server keeps the newest revision it has seen, refreshes it from `GET /rev` at most every 2 s, and keys
  a small in-memory LRU cache (30 s, 200 entries) on route, query and revision. A new revision makes older
  entries unreachable. Concurrent identical reads share one upstream call. Responses carry an ETag built
  from the revision, so an unchanged view costs a 304.
- The client polls `rev` every 15 s while the page is visible, and on focus and reconnect. A new revision invalidates the queries that depend on it
  (one map in `core/data/invalidate.ts`), so changes made elsewhere show up without a reload.

Details: [server-api.md, “Revision, caching and compression”](server-api.md#revision-caching-and-compression).

## The collection and hydration

The client loads the whole ordered collection of the current view at once, as compact rows of
`[id, width, height, kind]` (about 224 kB gzip at 50,000 items, parsed in about 14 ms). Knowing every item's
aspect ratio up front lets the justified grid lay out the full height, scroll to any position and step
through detail mode without paging. It then **hydrates** only what is on screen: titles, URLs and the rest
come from `items?ids=` in chunks of at most 100 ids, through TanStack Query, and seed the per-item cache.

The collection is deliberately not chunked: one payload is simpler and fast enough. A library well beyond
about 55,000 items would be the point to revisit that.

Bulk operations are chunked by the client (100 ids per batch, delete or restore request; 5,000 per folder
assign; 1,000 per regenerate) with progress in the UI, instead of server-side bulk jobs: a reload stops the
rest, and Undo covers what was done.

## Jobs

Anything that can take minutes in WordPress runs as a job on the server: image edits, undo, restore,
regenerate, replace, and uploads. The route validates the request, answers `202` with a job id, and the
client polls `jobs?ids=` (or `upload/jobs?ids=`) in one batched request. Generating an image's smaller sizes
can take minutes on a busy host, so these calls get no short timeouts; ordinary reads do.

Jobs share one concurrency budget, `UPLOAD_CONCURRENCY`, so the server never sends WordPress more heavy work
than configured, from any number of tabs. A large regenerate releases its slot between items. The job
registry is in memory: a server restart loses running jobs, and the client says it lost track of them and
refetches.

## The upload pipeline

1. **Browser → server.** The client's upload queue (`features/upload/queue/`) sends each file to `POST
   upload` as multipart. The number of files in parallel is a per-browser setting (default 3, up to the
   server's `UPLOAD_CONCURRENCY`), but at most 5 transfers run at once, which keeps one of the browser's
   six connections per host free for polling and the UI. Each file first gets a duplicate check
   (`upload/check`); a likely duplicate waits for the user, and a failed check counts as "no duplicate"
   rather than blocking the upload.
2. **On the server.** The file lands in a temp file, and the job waits for a slot. The request ends there,
   so a closed tab or a proxy timeout no longer affects the upload.
3. **Server → WordPress.** The job streams the file to `POST /wp/v2/media` as multipart, with a random
   **upload token** that the plugin stores on the new item. It then files the item into its folder through
   the plugin's `POST /folders/assign` (not FileBird's `?fbv=` parameter, which doesn't check that the
   folder exists) and reads the item back.

**Recovery, and why the token exists.** WordPress creates the attachment first and generates its smaller
sizes afterwards. For a big photo under parallel load that can outlast PHP's `max_execution_time` (30 s on
many hosts): the request dies with a 500 or a proxy's 502, and the item exists without its sizes. Failing
then invited a retry that uploaded a duplicate (`photo-1.jpg`). Instead, like the block editor, the server
finds exactly that item and finishes it with core's `post-process` endpoint, within a 10-minute budget. It
finds the item by WordPress's `X-WP-Upload-Attachment-ID` header, which is sent before the sizes, or, when
PHP died before any answer, by the upload token, which the plugin looks up among the user's own items
(several matches are a conflict, not a choice). **It never guesses** by file name or date: on a busy site
another upload of the same name is likely, and finishing the wrong item would be worse than failing. When
the lookup can't answer (WordPress down, the request cancelled), the token is kept, so a retry of the same
file asks again before uploading anything. An item found after a 4xx is finished too, and the job reports
WordPress's error as a warning.

The token is meta on the item, visible only in the `edit` context and only to its uploader. It stays after
the upload: only the server knows when an upload has finished, and removing it on metadata save would break
exactly the case it exists for. Uninstalling the plugin removes the tokens.

## Bundle and lazy loading

The page's entry chunk holds only the login and the app's boot. The media manager is one lazily loaded chunk
with its own Mantine provider and theme, and what isn't needed for the first grid is lazy again: detail mode
and peek, the image editor, the Trash view, onboarding and the plugin screens, the command palette and
shortcut sheet, the upload tray, the phone chrome and the selection bar's actions. Budgets, checked by `npm run budget -w client` and in the unit
tests:

- the initial media-manager chunk, all its files together: at most **200 kB gzip**;
- the entry chunk: at most 5 kB above its original baseline (today's limit is 74.10 kB);
- no media-manager code in the entry, and no mock code (MSW, `mocks/`) in a production build.

The rule behind the number: simple, maintainable code beats sub-kilobyte savings, so nothing is made
clever to save less than about 1 kB, and a feature that most sessions never open is lazy.

<!-- TODO(H7): update if the perf work changes the budget's definition (for example a static import of the
media manager with one combined budget for the initial load). -->

## Client structure

```
client/src/
  main.tsx, App.tsx       entry: login and session, then the lazy media manager
  lib/api.ts              apiFetch, the 401 listener, login/logout/session calls
  media-manager/
    app/                  MediaManagerApp, boot (bootstrap → onboarding, plugin screens or the shell),
                          auth screens, providers, notifications
    shell/                layout, toolbar, panels, breakpoints, folder column resizer
    core/                 the shared foundation every feature builds on (below)
    features/             one directory per area: grid, filters, peek, detail, folders, breadcrumb,
                          inspector, editor, upload, trash, system, command-ui, phone
    theme/                Mantine theme from the design tokens, self-hosted Geist and Geist Mono fonts
    mocks/                a stateful fake library behind MSW, for the mock build and tests (never shipped)
    test/                 render helpers, the fake library harness, timing-budget helpers
```

`core/` is the contract between features:

| Module | Holds |
|---|---|
| `core/state` | One Zustand store for UI state that crosses features: selection and anchor, focus, overlay, zoom, panels, connectivity, bootstrap |
| `core/url` | `useUrlState`: every piece of state worth sharing or going Back to lives in query parameters (never path segments, so any sub-path works); entering detail pushes a history entry, everything else replaces |
| `core/data` | TanStack Query keys, the HTTP layer over `apiFetch`, queries and mutations per area, the invalidation map, optimistic updates and Undo's current-value reads |
| `core/collection` | `useCollection`, `useItem`, `useTargets`, renditions, `centerApi` (reveal an item, find its tile) |
| `core/commands` | The command registry: features implement commands; buttons, menus, keys and the palette run them (`useCommand` → `run`, `enabled`, `reason`, `shortcut`) |
| `core/keymap` | `registerBindings`, the single key dispatcher, Esc layers (`useKeyLayer`) |
| `core/perms` | `can(action, item)` and `partition()`: one permission check in front of every mutation |
| `core/ui` | `toast()`, Undo, `announce()` and the live region, `confirm()`, focus return, the iPad helpers (`noSelect`, `pageOverscroll`, `pressTarget`, `taps`) |
| `core/dnd`, `core/uploads` | Drag sources and the drag preview; the upload transport and pending-tile state |

Library choices: TanStack Query for server state and Zustand for UI state; TanStack Virtual for the grid,
filmstrip and folder tree (the justified layout is a pure module computing exact row offsets); a custom
flattened ARIA tree, because Mantine's `Tree` has no virtualisation or drop zones; Pragmatic drag-and-drop;
the View Transitions API for the grid ↔ detail morph, with no transition where it is unsupported;
Mantine's notifications behind the app's own `toast()`.

## Server structure

```
server/src/
  index.ts, app.ts        startup, middleware order, static client with SPA fallback, /healthz
  config/                 env.ts (every setting), wpClient.ts (WordPress axios client, connection state)
  middleware/             requireSession, sameOriginOnly (CSRF), errorHandler
  routes/session.ts       login, logout, current user
  routes/status.ts        GET /api/status
  routes/library/         one router per area under /api/library
  lib/library/            pluginClient, cache, errors (toLibraryError), jobs, normalise/<area>
  lib/                    session, login lockout, upload slots and filing, upload recovery
```

<!-- TODO(H7): lib/wpUpload.ts and lib/uploadJobs.ts no longer upload or hold jobs; use their new names. -->

Errors from WordPress are mapped in one place: a WordPress 401 (the Application Password was rejected)
becomes 502 `wp_auth_failed`, never a 401, so the browser keeps its session; 403 stays 403; `wpu_*` codes,
409, 413 and 415 pass through; 5xx becomes 502 and a timeout 504
([server-api.md, “Mapping upstream errors”](server-api.md#mapping-upstream-errors-tolibraryerror)).

**Downloads** stream the file through the server, because `<a download>` is ignored across origins. They use
a separate HTTP client that never sends the Application Password (files may be on a CDN), opens a new
connection per hop and ignores `HTTP(S)_PROXY`, so the address check runs on the address actually used: a
file may come from a private address only on `WP_URL`'s own host and port or a host in
`DOWNLOAD_PRIVATE_HOSTS`, and every other host and every redirect must resolve to public addresses.
Without that, any user who can register media by URL could make the server fetch from its own network.

## Plugin structure

```
plugin/
  wp-upload-companion/    the shipped source: the entry file, src/ (Rest controllers, Index, Query,
                          FileBird/Adapter, Images, Usage, Field, Mutation, Support)
  scripts/build.mjs       builds one PHP file, its zip, plugin.json and changelog.json into plugin/dist/
  scripts/check-version-bump.mjs
  tests/contract/         Vitest contract tests over HTTP against the dev stack's WordPress
  tests/phpstan/          a PHPStan rule that fails on SQL interpolating a value outside prepare()
  CHANGELOG.md            user-facing release notes; the build turns dated sections into changelog.json
```

The build produces **one PHP file** that works both as a regular plugin and dropped into `mu-plugins/`.
Because must-use plugins don't fire activation hooks, schemas are created and upgraded from a db-version
option checked on `plugins_loaded`. Deactivating a regular plugin marks the indexes stale; after
reactivation the server's maintenance loop (`POST /maintenance/step`, time-budgeted) catches up. The same
loop builds the indexes after the first install.

The `wpu` field on `/wp/v2/media` (folder, per-item permissions, edit state, pending sizes, usage count)
collects its values from providers registered by each area, so the field has one owner and each area adds
to it.

**Privacy of posts the user can't read.** Where-used and "Attached to" never reveal a post the current user
can't read (another user's draft or private post): the plugin only counts such places (`unreadable`), and
the server sends `attachedToUnreadable` instead of the post. The count still matters, so an item used only
there is not shown as unused before a delete.

## Plugin versioning and updates

The plugin has two version numbers: `Version:` in its header, mirrored by `WPU_VERSION` (semver), names the
release; `WPU_API` (`major.minor`) names the API level. `GET /info` reports both plus `features[]`, and its
shape never changes, so any plugin, even an incompatible one, can be identified.

The server declares what it needs: `PLUGIN_API_REQUIRED` (a major and a minimum minor; blocking) and
optional features (non-blocking). The plugin build writes `plugin.json` beside the zip, which the server
reads at startup, so the app knows which version it bundles. From these, `bootstrap` reports one plugin
state: `ok`, `missing` (onboarding), `forbidden` (the user lacks `upload_files`), `outdated` or `too-new`
(blocking screens), or `update-available` (the app runs, missing features say "Needs plugin x.y", and an
update notice shows). See [server-api.md, “GET `bootstrap`”](server-api.md#get-bootstrap).

Plugin updates are manual for users, so the policy keeps them rare and safe:

- solve problems in the server or client whenever possible;
- within a major, plugin changes only add: routes, params and fields are never renamed or removed, and new
  capabilities ship as optional `features[]`, so an older plugin degrades instead of blocking;
- raise the minimum minor (a blocking update) only for a security or data-correctness fix;
- every app release keeps working with the oldest plugin in its supported range: CI runs the contract tests
  against the current build, against the oldest supported release (built from its `plugin-v*` tag), and the
  install-sensitive subset as a must-use plugin;
- shipped plugin source never changes without a `WPU_VERSION` bump (`check-version-bump.mjs`), so a site can't
  run stale code under a version it already has.

## Security model

- **Who can do what is WordPress's decision.** Every plugin route needs `upload_files`; every per-item
  change checks `edit_post` or `delete_post` on that item, and batch routes answer per item instead of
  failing the whole request. The client mirrors this with `can()` and `partition()` to explain and to avoid
  doomed requests, never as the only check. Folder changes follow FileBird's own rule (`upload_files`).
- **SQL** uses `prepare()` or integer and whitelist values only; a PHPStan rule fails the build on
  interpolated values.
- **Image files** must resolve inside the uploads folder, and nothing outside it is ever deleted; error
  messages carry no server paths.
- **The server** keeps the credentials; the browser only has its session cookie. Cross-site non-GET
  requests are refused. Downloads follow the host rule above.

## Vocabulary

<!-- TODO(H7): the vocabulary table (one word per concept across feature folders, commands, stores, query
keys, mock handlers, server routes and plugin controllers). -->

## Key trade-offs

| Choice | Why |
|---|---|
| The plugin is always required | One capability set with no degraded modes; the alternative was a second index of the site in the server |
| A thin server without a database | Nothing to migrate or back up; WordPress's own database is the source of truth, and only running jobs are lost on a restart |
| The whole ordered collection in the client | Exact layout, instant stepping and selection over any range; one payload is fast enough at 50,000 items |
| One revision number for all changes | Simple, correct cache keys and change detection, including changes made in wp-admin |
| Never modify FileBird | Its data stays valid for FileBird's own UI and upgrades; anything faster lives in the plugin's tables |
| Edits in place, keeping the URL | Posts that embed the image show the edit, as with wp-admin's editor |
| Uploads go through the server as jobs | A shared concurrency budget, a free browser connection, uploads that survive a closed tab, and exact recovery |
| Never guess which item an upload created | A wrong guess finishes or files someone else's item; failing is safer |
| Client-chunked bulk operations | Progress and Undo per chunk without server-side job state |
| Downloads without WordPress credentials | The Application Password never travels to a file host |
| State in query parameters only | The app works at `/` and under any sub-path, with one entry URL |
| A small initial bundle, rare UI lazy | Fast first load, without contortions for sub-kilobyte gains |
