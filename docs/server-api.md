# The server's `/api/library/*` API

The media-manager client talks to WordPress only through these routes (plus `session`). The server, in turn,
talks to the companion plugin through the contract in [plugin-api.md](plugin-api.md), and to WordPress core
REST.

**The routes themselves are not described here.** Every path, parameter, body, answer and error code is
declared once, in [`shared/routes/`](../shared/routes/) and [`shared/schemas/`](../shared/schemas/), and
generated from there (ADR 0023):

- as Swagger UI at `<mount>/api/docs` on a running server, after logging in, where requests can be tried;
- as the OpenAPI document [`openapi.json`](openapi.json), which the server also serves at
  `<mount>/api/openapi.json`.

This page covers the behaviour that spans routes.

## Contents

- [Conventions](#conventions)
- [Errors](#errors)
- [Mapping upstream errors](#mapping-upstream-errors)
- [Revision, caching and compression](#revision-caching-and-compression)
- [Timeouts](#timeouts)
- [The plugin check](#the-plugin-check)
- [Jobs](#jobs)
- [Upload recovery](#upload-recovery)
- [Batches and the plugin's time budget](#batches-and-the-plugins-time-budget)
- [Maintenance loop](#maintenance-loop)

## Conventions

- **Relative URLs only.** The client calls `api/library/<route>` with no leading slash, so the app works
  at `/` and under any sub-path such as `/wp-upload/`.
- **Session.** Every route under `/api` needs a valid session cookie. Without one the answer is **401
  `unauthorized`**, and that is the *only* way any of them ever answers 401. No route sends
  `WWW-Authenticate` (ADR 0012).
- **Cross-site requests.** A non-GET request the browser marks as sent by another site is refused.
- **Bodies** are JSON with camelCase keys, except multipart uploads and file downloads.
- **Times** are ISO 8601 UTC with whole seconds and a `Z`.
- **Text** is plain text unless a field says otherwise: titles and folder names are never HTML-entity
  encoded. Captions and descriptions are the raw stored values and may contain HTML.
- **The API only grows.** Fields are never renamed or removed. New optional fields may appear at any time, so
  clients ignore keys they don't know. The server does the opposite with requests: it refuses unknown
  parameters and body fields, so a typo surfaces.
- **Limits** are part of the schemas (`LIMITS` in `shared/constants.ts`). The client splits larger selections
  into several requests; the server doesn't.

## Errors

Every non-2xx JSON answer is an `ApiError`: a `code` for programs, a `message` safe to show, and optional
`details`. For a refused request, `details.param` names the parameter or field, with its path in nested
bodies (`items[0].set.alt`).

A failure of one item in a batch is reported in that item's result and never fails the request.

The client treats `wp_unreachable` and `wp_timeout` as **connectivity** problems (offline banner, back-off),
`wp_auth_failed` as the "WordPress rejected the app password" state, and everything else as an error of that
one action. It decides by `code`, never by status alone.

Plugin codes (`wpu_*`) pass through unchanged; [plugin-api.md, “Errors”](plugin-api.md#errors) lists them with
their `details`.

## Mapping upstream errors

Every failed WordPress or plugin call is answered by these rules, **top-down; the first matching row
wins**. Errors the server raises itself are answered as they are.

| # | Upstream (WordPress or plugin) | Browser gets | Notes |
|---|---|---|---|
| 1 | Timeout (the call's own timeout, or the call was cancelled) | 504 `wp_timeout` | |
| 2 | No response | 502 `wp_unreachable` | DNS, refused, reset, TLS |
| 3 | 3xx | 502 `wp_redirect` | |
| 4 | **401, any code or body** (including any `wpu_*`) | **502 `wp_auth_failed`** | Also marks the WordPress connection down. **This rule wins over every pass-through:** nothing under `/api` may answer 401 except the session check |
| 5 | Any other status with a body that isn't a WordPress JSON error | 502 `wp_unexpected_response` | `details.upstreamStatus`. A WAF page, a maintenance page, a PHP fatal or a wrong `WP_URL` path. So a non-JSON 403 or 404 is not `forbidden` or `not_found` |
| 6 | 403 with a WordPress JSON body, any code | 403 `forbidden` | `message` from upstream; `details.upstreamCode` keeps e.g. `wpu_forbidden`. A 403 means "this WordPress user may not do that", not "credentials rejected" |
| 7 | 404 `rest_no_route` | 409 `plugin_missing` | The namespace or route vanished |
| 8 | Any `wpu_*` code with status 400–599 | Same status, same code | Passed through. `details` = upstream `data` minus `status` |
| 9 | 409, 413, 415 with a core code | Same status, same code | e.g. `rest_upload_file_too_big`. `details` = upstream `data` minus `status` |
| 10 | Other 400 (e.g. `rest_invalid_param`) | 400 `invalid_request` | `details.upstreamStatus`, `details.upstreamCode`, plus `details.params` from WordPress's `data.params` |
| 11 | Other 404 | 404 `not_found` | e.g. `rest_post_invalid_id` |
| 12 | 5xx | 502 `wp_error` | `details.upstreamStatus`, `details.upstreamCode` |
| 13 | Any other status (e.g. 405, 410, 429) | 502 `wp_error` | `details.upstreamStatus`, `details.upstreamCode` |

Rows 6–13 only see WordPress **JSON** error bodies, because row 5 takes every other body.

The plugin never answers 401 itself ([plugin-api.md, “The plugin never answers
401”](plugin-api.md#the-plugin-never-answers-401)); a 401 always comes from WordPress core's Application
Password check.

## Revision, caching and compression

### The library revision

The plugin keeps a revision that every change to media, metadata, folders, trash or usage bumps
([plugin-api.md, “The library revision (`wpu_rev`)”](plugin-api.md#the-library-revision-wpu_rev), ADR 0003).
Every plugin response that reads library data carries the revision it read *before* running its query. A
response is therefore never tagged with a newer revision than the data it holds, and a cache keyed by
revision can't serve stale data under a new one.

- The server keeps the newest revision it has seen from any plugin response. It asks the plugin again at most
  every couple of seconds, with one request however many clients are polling.
- A write through WordPress core REST (an upload) carries no revision, so the read after one asks the plugin
  at once. That answer may lower the known revision (a restored database), except when a write was seen while
  the question was in flight: then it only raises it.
- Every answer that knows a revision sends it in the header **`X-Library-Rev`**, and most bodies carry `rev`.

### Server cache

Reads of the library are cached in memory, keyed by route, normalised query and revision, for a short time and
up to a size limit (`CACHE_LIMITS`). A new revision makes older entries unreachable. Concurrent requests for
the same key share one upstream call, and failures are never cached. Mutations never read the cache, and their
answers move the known revision on, so the next read misses.

### HTTP caching

| Routes | `Cache-Control` | ETag |
|---|---|---|
| Reads of the library (those that document a 304) | `private, no-cache` | The revision and a hash of the normalised query; `If-None-Match` with the current one answers **304** without asking WordPress |
| States, lists of jobs, searches and all mutations | `no-store` | none |
| An item's file | `private, no-store` | none |
| The plugin zip | `private, max-age=0, must-revalidate` | The bundled version |

### Compression

JSON answers above about 1 kB are compressed with gzip. Files are sent as they are. A reverse proxy in front
of the app may add Brotli.

## Timeouts

Reads and mutations have a wall-clock limit. The plugin check behind `bootstrap` has a shorter one, so the app
can show "WordPress unreachable" quickly when WordPress hangs. Image operations and uploads have only the idle
timeout of `WP_REQUEST_TIMEOUT_MS`, never a shorter one: WordPress may need minutes to make sub-sizes. The
values are `TIMEOUTS` in `server/src/lib/library/pluginClient.ts`.

## The plugin check

`bootstrap` always answers 200 and describes what it found, so the client can always decide which screen to
show. The server asks the plugin for its `/info`:

| Answer to `/info` | `wp.state` | `plugin.state` |
|---|---|---|
| None, a timeout, 5xx, 3xx or not JSON | `unreachable` | — |
| 401 | `auth_failed` | — |
| 404 `rest_no_route` | `ok` | `missing` |
| 403 `wpu_forbidden` | `ok` | `forbidden` |
| Any other 403 | `unreachable` | — |
| 200, with a lower major or minor API level than required | `ok` | `outdated` |
| 200, with a higher major | `ok` | `too-new` |
| 200, and a newer version is bundled or an optional feature is missing | `ok` | `update-available` |
| 200 otherwise | `ok` | `ok` |

The plugin's identity is read first and leniently ([plugin-api.md, “The identity (read
first)”](plugin-api.md#the-identity-read-first)); the rest only when the plugin is compatible. The bundled
plugin's version, API level, features and changelog are read once at startup. Without a bundled build the
check uses only the required API level.

**Guards.** Every library route except `bootstrap` and `plugin/download` checks the last known state, which is
refreshed when it gets old. While the plugin isn't usable they answer 409 `plugin_incompatible`. A route that
needs a plugin feature the installed plugin lacks answers 409 `feature_unavailable`. When WordPress itself
can't be reached, the route runs and reports that error.

## Jobs

Uploads and image operations validate their input, answer 202 with a job id, and run in the background
(ADR 0005). What WordPress answers arrives in the job's `error`, mapped as above.

- Jobs share one budget of WordPress calls, `UPLOAD_CONCURRENCY`; a job waits as `queued` until a slot is
  free. Most hold their slot until they finish. A `regenerate` job takes the slot per item and releases it in
  between, so uploads interleave with a long one instead of queueing behind it. It stays `running` while it
  waits for the next item's slot.
- One item failing doesn't fail a `regenerate` job. An error that means WordPress or the plugin is gone does,
  because every remaining item would fail the same way.
- If the operation succeeded in WordPress but reading the item back failed, the job fails with
  `details.applied` and `details.itemId`. The client then refetches the item instead of retrying: a retried
  upload would create a duplicate.
- Finished jobs stay readable for 10 minutes. The registry is in memory, so a restart loses every job.

## Upload recovery

WordPress creates an item before it makes its sub-sizes, which can outlast PHP's `max_execution_time` for big
photos under load. The server then finds exactly the item it created and finishes it (ADR 0006). Every create
carries a fresh upload token ([plugin-api.md,
“`GET /media/by-upload-token/{token}`”](plugin-api.md#get-mediaby-upload-tokentoken)). When the create fails
in any way, the job finds its item:

1. from WordPress's `X-WP-Upload-Attachment-ID` header, sent before the sub-sizes, so a PHP fatal error keeps
   it;
2. else by the token, among this user's items only. This covers PHP being killed outright, a lost connection
   and a timeout. It also covers errors WordPress gave on purpose, because several steps between the insert
   and the header can fail that way. After a failure before the insert the lookup simply finds nothing;
3. else the job fails with the create's own error, unchanged. So it does when the item is in the Trash.

A found item is finished with core's `post-process` calls, which continue where the last one died, within a
limited number and time. The job keeps its slot and stays `processing`.

- **An item found after a 4xx** exists, so the job finishes it and succeeds: failing would invite a retry and a
  second item. `result.warning` says which part WordPress refused.
- **When post-processing keeps failing,** the job fails with `wp_upload_unfinished`. The item exists without
  every sub-size.
- **A retry** sends the same file again. When the server has an unfinished item, or an unanswered token, on
  record for a file of the same name, size and hash (in memory, for a day), it resumes that item instead of
  uploading. It reads the item's status first: one deleted or trashed since is forgotten and the file is
  uploaded afresh, because post-processing would redo the sub-sizes of a trashed item. While WordPress still
  can't answer about a token, the retry fails with that answer and uploads nothing.
- **Cancelling** a running upload keeps its token or item in the same way, because WordPress may already have
  created the item.

The job files the item into its folder through the plugin, never with FileBird's own upload parameter, which
doesn't check that the folder exists. A filing failure is reported in the result and never fails the upload.

## Batches and the plugin's time budget

The plugin stops starting items when its time budget is spent and returns the rest ([plugin-api.md, “Time
budgets”](plugin-api.md#time-budgets)). The server sends those again until none are left. When a later round
fails, the answer is still 200: it keeps the results of the changes already made, and gives each item that
wasn't reached the failure as its own error. Only a failure of the first round fails the request.

The server sends real `PATCH` and `DELETE` requests to the plugin, and retries once as `POST` with
`X-HTTP-Method-Override` when the host answers 405.

## Maintenance loop

The plugin's indexes are kept current by hooks, but are built (first install) and repaired (after the plugin
was deactivated) in time-budgeted steps ([plugin-api.md,
“`POST /maintenance/step`”](plugin-api.md#post-maintenancestep)). The server drives them, not WP-Cron:

- When `bootstrap` or `rev` sees an index that isn't `ready`, the server starts **one** background loop per
  process. It also runs the loop once after the first successful `bootstrap` of each process, whatever the
  state says: a step is cheap when nothing is left, and it catches gaps the plugin couldn't flag itself
  ([plugin-api.md, “Deactivation and reactivation”](plugin-api.md#deactivation-and-reactivation)).
- It stops when nothing is left, after repeated errors (the next trigger restarts it), or when another server
  holds the plugin's lock for several steps in a row.
- It also stops when several steps in a row did nothing although the plugin said there was more, and then
  isn't restarted for a while, so a plugin that keeps saying so isn't stepped forever.
