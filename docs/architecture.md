# Architecture

How the media manager is built. The reasons behind its main choices, and the alternatives that were
considered, are in the [decision records](adr/README.md); this document links to them ("ADR 0001") instead of
repeating them. For what the UI does see [behaviour.md](behaviour.md); for the wire formats see
the generated API docs and [server-api.md](server-api.md) (browser ↔ server), and [plugin-api.md](plugin-api.md) (server ↔ WordPress
plugin); for the dev stack and tests see [development.md](development.md).

## Overview

```
browser ──── /api/library/*, /session ────▶ Hono server ────── wp-json/wp-upload/v1 ────▶ companion plugin
 (React client)                              (thin proxy)   ──── wp-json/wp/v2 ─────────▶ WordPress core
```

Three parts, each with one job:

- **The companion plugin** (`plugin/wp-upload-companion/`, PHP) does all SQL: the ordered collection,
  facet counts, folders over FileBird, batch metadata, trash, the where-used index and in-place image
  operations. It is always required (ADR 0001).
- **The server** (`server/`, Hono on Node 26, `.ts` run directly) holds the WordPress credentials and the
  login session. It proxies, normalises WordPress and plugin answers into the app's types, caches reads by
  library revision, runs long operations as in-memory jobs, streams downloads and bundles the plugin zip. It
  has no database (ADR 0002).
- **The client** (`client/`, React 19, Mantine 9, Vite) holds the whole ordered collection and renders it
  (ADR 0004, ADR 0013).

`shared/` holds the API contract (ADR 0023): zod schemas with the types inferred from them (`schemas/`), the
routes declared from the schemas (`routes/`), and constants. The server validates requests with it, the client
and the mock library are type-checked against it, and the API's documentation is generated from it. The client
imports only `library-api.ts` and `plugin-api.ts` at runtime, which hold constants and types and no zod. The
fixtures are for tests and mocks.

## The plugin's data

- **`wpu_media_index`**, one row per attachment, denormalises what sorting and filtering need (dimensions,
  size, file name, kind, alt-text presence, searchable text, the FileBird folder), with an index for each.
  `GET /collection` returns the view's whole filtered, sorted list from it in one query, with the item id as
  the tie-breaker. Its budgets are in [development.md](development.md#performance).
- **`wpu_usage` and `wpu_usage_sources`** hold the where-used index (ADR 0009).
- **Image edits** run in the plugin's own `WP_Image_Editor` pipeline, with backups for undo and Restore
  original (ADR 0007).
- **FileBird** is reached only through its PHP functions for writes, and read-only queries (ADR 0008).

The plugin has no settings page, no front-end output and no WP-Cron (the server drives index maintenance),
and it never answers HTTP 401 (ADR 0012). Table layouts are in
[plugin-api.md, “Tables and options”](plugin-api.md#tables-and-options).

## The library revision and caching

The plugin's `wpu_rev` option is bumped by hooks on every library change, and every read carries the revision
read before its query (ADR 0003).

- The server keeps the newest revision it has seen, refreshes it from the plugin every few seconds, and keys
  a small, short-lived in-memory cache on route, query and revision. Concurrent identical reads share one
  upstream call, and an unchanged view costs a 304.
- The client polls the revision while the page is visible, and on focus and reconnect. A new revision
  invalidates the queries that depend on it, through one invalidation map in `core/data`.

Details: [server-api.md, “Revision, caching and compression”](server-api.md#revision-caching-and-compression).

## The collection and hydration

The client loads the current view's whole collection as compact rows of `[id, width, height, kind]`, lays out
the full justified grid from it, and **hydrates** only what is on screen: titles, URLs and the rest come from
the items route in chunks, through TanStack Query, and seed the per-item cache (ADR 0004).

Bulk operations are chunked by the client to the limits each route documents in
the [API document](openapi.json), with progress in the UI (ADR 0005).

## Jobs

Image edits, undo, restore, regenerate, replace and uploads run as jobs on the server (ADR 0005). The route
validates the request, answers `202` with a job id, and the client polls the job states in one batched
request. Jobs share the `UPLOAD_CONCURRENCY` budget; a large regenerate releases its slot
between items. The registry is in memory.

## The upload pipeline

The reasons for each step are in ADR 0006.

1. **Browser → server.** The client's upload queue (`features/upload/queue/`) sends each file to the server
   as multipart. The number of files in parallel is a per-browser setting, bounded by the server's
   `UPLOAD_CONCURRENCY`, and transfers and duplicate checks together stay below the browser's connection
   limit. Each file
   first gets a duplicate check; a likely duplicate waits for the user, and a failed check counts as "no
   duplicate".
2. **On the server.** The file lands in a temp file, and the job waits for a slot. The browser's request ends
   there.
3. **Server → WordPress.** The job streams the file to core's media route with a random upload token, which
   the plugin stores on the new item. It then files the item into its folder through the plugin and reads
   the item back.
4. **Recovery.** When the create fails, the server looks for the item by WordPress's attachment-id header,
   else by the upload token among the current user's own items, and finishes a found item with core's
   `post-process` within a time budget. A lookup that can't answer keeps the token for a retry. An item
   found after a 4xx is finished with a warning.
5. **Reconnecting.** The server lists its upload jobs, and `rev` carries a value that changes with that
   list. When it changes, every tab reads the list and adopts the jobs it doesn't have: after a reload, or
   when another tab or device started them. Adopted jobs are followed by the same poll, outside the
   per-browser parallel-uploads setting. Removing a row removes the job from the list for every tab.

Details: [server-api.md, “Upload recovery”](server-api.md#upload-recovery).

## Bundle and lazy loading

The page's entry chunk holds React and the few lines in `main.tsx` that load the media manager and render it
once its chunk has arrived. The media manager is one lazily loaded chunk with its own Mantine provider and
theme, from the login screen on. What isn't needed for the first grid is lazy again: detail mode and peek,
the image editor, the Trash view, onboarding and the plugin screens, the command palette and shortcut sheet,
the upload tray, the phone chrome and the selection bar's actions (ADR 0014). Budgets, checked by
`npm run budget -w client` and in the unit tests:

- the initial media-manager chunk, all its files together: at most **200 kB gzip**;
- the entry chunk: at most 5 kB above its original baseline (today's limit is 74.10 kB);
- no media-manager code in the entry, and no mock code (MSW, `mocks/`) or schema (zod) in a production build.

The built files' names carry content hashes, so the server serves them as immutable and the page itself
revalidates (ADR 0014).

## Client structure

```
client/src/
  main.tsx                entry: loads the media manager's chunk and renders it
  lib/api.ts              apiFetch, the 401 listener, login/logout/session calls
  media-manager/
    app/                  MediaManagerApp, boot (bootstrap → onboarding, plugin screens or the shell),
                          auth screens, providers, notifications
    shell/                layout, toolbar, panels, breakpoints, folder column resizer
    core/                 the shared foundation every feature builds on (below)
    features/             one directory per area: grid, filters, peek, detail, folders, breadcrumb,
                          inspector, editor, upload, trash, item-menu, system, command-ui, phone
    theme/                Mantine theme from the design tokens, self-hosted Geist and Geist Mono fonts
    mocks/                a stateful fake library behind MSW, for the mock build and tests (never shipped)
    test/                 render helpers, the fake library harness, timing-budget helpers
```

`core/` is the contract between features (ADR 0013):

| Module | Holds |
|---|---|
| `core/state` | One Zustand store for UI state that crosses features: selection and anchor, focus, overlay, zoom, panels, connectivity, bootstrap |
| `core/url` | `useUrlState`: state worth sharing or going Back to, as query parameters; entering detail pushes a history entry, everything else replaces |
| `core/data` | TanStack Query keys, the HTTP layer over `apiFetch`, queries and mutations per area, the invalidation map, optimistic updates and Undo's current-value reads |
| `core/collection` | `useCollection`, `useItem`, `useTargets`, renditions, `centerApi` (reveal an item, find its tile) |
| `core/commands` | The command registry: features implement commands; buttons, menus, keys and the palette run them (`useCommand` → `run`, `enabled`, `reason`, `shortcut`) |
| `core/keymap` | `registerBindings`, the single key dispatcher, Esc layers (`useKeyLayer`) (ADR 0018) |
| `core/perms` | `can(action, item)` and `partition()`: one permission check in front of every mutation (ADR 0011) |
| `core/ui` | `toast()`, Undo, `announce()` and the live region, `confirm()`, focus return, the iPad helpers (`noSelect`, `pageOverscroll`, `pressTarget`, `taps`; ADR 0022) |
| `core/dnd`, `core/uploads` | Drag sources and the drag preview; the upload transport and pending-tile state |

Library choices: TanStack Query for server state and Zustand for UI state; TanStack Virtual for the grid,
filmstrip and folder tree (the justified layout is a pure module computing exact row offsets); a custom
flattened ARIA tree; Pragmatic drag-and-drop; Mantine's notifications behind the app's own `toast()`. The grid ↔
detail morph is the app's own (`core/ui/morph`): a copy of the picture flies between tile and stage with the Web
Animations API. It doesn't use the View Transitions API, because WebKit kept tens of MB per transition, until a
tab on an iPad ran out of memory.

## Server structure

```
server/src/
  index.ts, app.ts        startup, middleware order, the static client (hashed assets immutable, a
                          missing one a 404) with SPA fallback, /healthz
  config/                 env.ts (every setting), wpClient.ts (WordPress axios client, connection state)
  middleware/             requireSession, sameOriginOnly (CSRF), errorHandler
  routes/session.ts       login, logout, current user
  routes/status.ts        GET /api/status
  routes/library/         one router per area under /api/library
  lib/library/            pluginClient, cache, errors, jobs, concurrency budget, file names, normalise/<area>
  lib/                    session, login lockout, upload recovery
```

Errors from WordPress are mapped in one place: a WordPress 401 (the Application Password was rejected)
becomes 502 `wp_auth_failed`; a 403 with a WordPress error body stays 403; `wpu_*` codes, 409, 413 and 415
pass through; a body that isn't a WordPress error, and any 5xx, become 502; a timeout becomes 504 (ADR 0012;
[server-api.md, “Mapping upstream errors”](server-api.md#mapping-upstream-errors)).

**Downloads** stream the file through the server, because `<a download>` is ignored across origins. A
separate HTTP client never sends the Application Password, opens a new connection per hop and ignores
`HTTP(S)_PROXY`; a file may come from a private address only on `WP_URL`'s own host and port or a host in
`DOWNLOAD_PRIVATE_HOSTS` (ADR 0012).

## Plugin structure

```
plugin/
  wp-upload-companion/    the shipped source: the entry file, src/ (Rest controllers, Index, Query,
                          FileBird/Adapter, Images, Usage, Field, Mutation, Support)
  scripts/build.mjs       builds one PHP file, its zip, plugin.json and changelog.json into plugin/dist/
  scripts/check-version-bump.mjs
  scripts/build-oldest.mjs  builds the oldest release the server still supports, for CI's compatibility run
  tests/phpstan/          a PHPStan rule that fails on SQL interpolating a value outside prepare()
  CHANGELOG.md            user-facing release notes; the build turns dated sections into changelog.json
```

The build produces one PHP file that works both as a regular plugin and in `mu-plugins/`. Schemas are created
and upgraded from a db-version option checked on `plugins_loaded`; deactivation marks the indexes stale, and
the server's maintenance loop (`POST /maintenance/step`, time-budgeted) builds and repairs them (ADR 0010).

The `wpu` field on `/wp/v2/media` (folder, per-item permissions, edit state, pending sizes, usage count)
collects its values from providers registered by each area, so the field has one owner and each area adds
to it.

Where-used and "Attached to" never reveal a post the current user can't read: the plugin only counts such
places (`unreadable`), and the server sends `attachedToUnreadable` instead of the post (ADR 0011).

## Plugin versioning and updates

`Version:` and `WPU_VERSION` (semver) name the release; `WPU_API` (`major.minor`) names the API level.
`GET /info` reports both plus `features[]`, and its shape never changes. The server declares
`PLUGIN_API_REQUIRED` (a major and a minimum minor; blocking) and optional features, reads the bundled
build's `plugin.json` at startup, and `bootstrap` reports one plugin state: `ok`, `missing` (onboarding),
`forbidden` (the user lacks `upload_files`), `outdated` or `too-new` (blocking screens), or
`update-available` (the app runs, missing features say "Needs plugin x.y", and an update notice shows). See
[server-api.md, “The plugin check”](server-api.md#the-plugin-check).

The update policy (additive within a major, optional features, the minimum minor raised only for security or
data-correctness fixes, CI against the oldest supported release, a version bump for every shipped change) is
ADR 0010; releasing is in [development.md](development.md#releasing).

## Security model

- Every plugin route needs `upload_files`; every per-item change checks `edit_post` or `delete_post` on that
  item; batch routes answer per item. The client mirrors this with `can()` and `partition()` (ADR 0011).
- SQL uses `prepare()` or integer and whitelist values only; a PHPStan rule fails the build on interpolated
  values.
- Image files must resolve inside the uploads folder, and nothing outside it is ever deleted; error messages
  carry no server paths.
- The server keeps the credentials, refuses cross-site non-GET requests and follows the download host rule
  (ADR 0012).

## Vocabulary

The same word names the same thing in every layer, so it is clear what belongs together.

| Concept | Client feature (`features/`) | Client data (`core/data/`) | Server route (`routes/library/`) | Plugin (`src/Rest/`, `src/`) | Integration tests (`test/`) |
|---|---|---|---|---|---|
| The grid, its selection, filters and quick peek | `grid`, `filters`, `peek` | `collection`, `facets` | `collection`, `facets`, `items` | `CollectionController`, `Query/` | `grid/` |
| Detail mode | `detail` | `items` | `items` | `Field/` (the `wpu` field) | `detail/` |
| Folders and the breadcrumb | `folders`, `breadcrumb` | `folders`, `folderTree` | `folders` | `FoldersController`, `FileBird/` | `folders/` |
| Inspector (Info, Edit and Usage tabs; batch edit) | `inspector` | `inspector`, `items`, `itemWrites` | `items`, `batch`, `usage`, `posts` | `MediaController`, `UsageController`, `Usage/`, `Index/UsageIndex` | `inspector/` |
| Image editor | `editor` | `editor` | `images`, `jobs` | `ImagesController`, `Images/` | `editor/` |
| Upload | `upload` | `core/uploads/` | `upload` | `UploadTokenController` | `upload/` |
| Trash, delete and download | `trash` | `trash` | `trash`, `delete`, `download` | `TrashController`, `MediaController` (delete) | `trash/` |
| System: boot, onboarding, plugin state, banners, revision polling | `system` (and `app/boot`) | `system` | `bootstrap`, `rev`, `pluginDownload` | `InfoController`, `MaintenanceController`, `Rev` | `system/` |
| The item menu (media items' context menu) | `item-menu` | — | — | — | — |
| Command palette and shortcut sheet | `command-ui` | `command-ui` | — | — | `command-ui/` |
| Layout by width (phone, tablet, desktop) | `phone` (and `shell/`) | — | — | — | — |

Two differences are deliberate. The image editor is `editor` in the client, because the user sees an
editor, while the API resource is `images`. Delete and download live in the client's `trash` feature,
because they share its menu, while the server keeps one route file per API path. The mock library follows
the client's words (`mocks/handlers/editor.ts`, `upload.ts`, `system.ts`, and `mocks/routes/` for the rest).
