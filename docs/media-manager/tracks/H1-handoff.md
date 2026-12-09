# H1 handoff: remove the old upload page

Branch `mm/h1`, from `5208324` (feature/media-manager with the M5 briefs). Not pushed.

## What works

- The app root opens the library; there is no `?view` switch any more. `App.tsx` lazy-loads
  `MediaManagerApp` behind the same `Suspense` boundary, so the entry and the initial media-manager
  chunk are still budgeted separately (H5 decides on a static import).
- An old `?view=library` bookmark (D99) still opens the library. The URL store drops the parameter
  with `history.replaceState` when it is created, keeping the path, hash, other parameters and
  `history.state`, without a history entry; `serializeUrlState` never writes it either. The store is
  created once the library has loaded, so on the login screen the parameter is still in the URL; it
  goes right after login.
- The server serves only `/healthz`, `/session`, `/api/library/*` and `/api/status`. Every other
  `/api/*` path, the retired ones included, answers the JSON 404. `/api/status` answers 401 without a
  session (no `WWW-Authenticate`) and 200 with one, now with only `{connected, user, reason}`.
- A set `FILEBIRD_API_KEY` logs one line at startup, `FILEBIRD_API_KEY is no longer used: folders come
  from the companion plugin.`, and never fails (checked in the Docker image too).
- Mock URL (no `?view` any more): `npm run dev:mock -w client`, then
  `https://<LAN address>:<port Vite prints>/?mock-scenario=large&mock-images=picsum` (what
  `client/scripts/mock-lan-cert.sh` now prints); locally `http://localhost:<port>/`.

### Removed, for H6 (upgrade notes, README, CLAUDE.md, durable docs)

- **Environment variable:** `FILEBIRD_API_KEY` (ignored with a startup warning). No other variable
  changed; `UPLOAD_CONCURRENCY` and `MAX_FILE_SIZE_MB` stay (the library reads them).
- **Routes:** `GET /api/media/check`, `POST /api/media`, `GET /api/media/jobs`,
  `DELETE /api/media/jobs/:id`, `GET /api/folders`, `POST /api/folders` (FileBird's public API),
  `GET /api/server-load`. `/api/status` lost `wpUrl`, `maxFileSizeMb`, `uploadConcurrency` and
  `filebirdEnabled`.
- **The `?view` URL parameter** (accepted and dropped, see above).
- **Server files:** `routes/{media,folders,serverLoad}.ts`, `config/{serverLoad,filebirdClient}.ts`,
  `lib/filebird.ts` (and their specs); from `lib/uploadJobs.ts`: `createJob`, `getJob`, `cancelJob`,
  the job registry, `FINISHED_JOB_TTL_MS` and the `assignToFolder` default; from `lib/wpUpload.ts`:
  `uploadToWordPress`, `findExistingMediaBySlug`, `upstreamErrorStatus`, `onCoreWrite`, the
  multipart envelope and `UploadResult`/`ExistingMedia`; the `WpError` branch of
  `lib/library/errors.ts` (nothing throws those objects any more); the core-write listener in
  `lib/library/cache.ts`; the startup server-load sampler in `index.ts`.
- **Client files:** `src/legacy/**`, `src/components/**` (Uploader, FileQueue, FileQueueItem and its
  browser spec, FolderPicker, FolderIcon, Dropzone, NyanUnicorn, ServerLoadStats, SummaryBar,
  ConnectionStatus, AppHeader, LoginForm), `src/hooks/useUploadQueue.ts`,
  `src/lib/{uploadClient,folderClient,uploadStats}.ts`, `src/cyberpunk.css`, `src/theme.ts`, and the
  Google Fonts links in `client/index.html` (the media manager self-hosts its fonts).
- **Dependencies:** `@mantine/dropzone` (client), `systeminformation` (server).
- `client/src/lib/api.ts` stays where it is, unchanged: the media manager uses every export
  (`apiFetch`, `notifyUnauthorized`, `setUnauthorizedListener`, `fetchSession`, `login`, `logout`,
  `Session`, `LoginResult`). Moving it into `core/` would only rewrite eight import lines in files
  this track doesn't own.

## Tests

### Added

| Test | Covers |
|---|---|
| `core/url/codec.spec.ts`: "opens the library from an old `view=library` bookmark", "drops an old bookmark’s `view` parameter", `withoutRetiredParams` (5 cases) | the codec reads and writes no `view` |
| `core/url/history.spec.ts`: "an old `?view=library` bookmark" › "opens the library and drops the parameter without a history entry", "leaves a URL without it untouched" | the on-load `replaceState` |
| `e2e/support/smoke.ts`: "an old ?view=library bookmark opens the library without the parameter" (mock and live) | the same in a real browser under the sub-path; replaces "?view=library loads the library chunk" |
| `server/src/config/env.spec.ts`: "starts with a leftover FILEBIRD_API_KEY, warning once that it is unused", "says nothing about FILEBIRD_API_KEY when it is …" (3) | M5 Q5 |
| `server/src/app.spec.ts`: "answers the retired … with the JSON 404" (4 paths) | an old tab left open across the upgrade |
| `routes/library/upload.spec.ts`: "files nothing when the upload itself fails", "keeps a non-ASCII file name intact on its way to WordPress", "closes the temp file when WordPress fails part-way through the body", "lets the filing finish when the upload is cancelled meanwhile" | moved from the old page's tests (below) |
| `lib/library/jobs.spec.ts`: "labels a file without a MIME type application/octet-stream", "uses a new boundary for every body", `removeTempFile` › "logs a temp file it can’t remove, without throwing" | moved from the old page's tests (below) |
| `lib/uploadJobs.spec.ts`: `fileIntoFolder` (3) | the shared filing helper, formerly tested through `createJob` |

"closes the temp file…" was mutation-checked: without `body.body.destroy()` in `send()` it fails.

### Removed, and what covers it now

Before deleting each legacy test I listed what it checked that the library's tests didn't, and moved
that (table above). Everything else already had a library counterpart:

| Removed | Still covered by |
|---|---|
| `routes/media.spec.ts` duplicate check (400, matches, mapped errors, 401/403 → 502) | `routes/library/upload.spec.ts` "GET upload/check" block; `lib/library/errors.spec.ts` row 4 (401 → `wp_auth_failed`) |
| `routes/media.spec.ts` POST (400 without a file, 202 at once, UTF-8 name) | "answers 400 upload_error without a file", the `settled()` helper's 202 check, **new** "keeps a non-ASCII file name intact…" |
| `routes/media.spec.ts` jobs and cancel (400 without ids, mapped result and error, unknown ids `not_found`, DELETE aborts and forgets, 404 unknown) | "GET … → 400 (param …)", "fails the job with WordPress’s mapped error", "jobs answers every kind, in request order, deduplicated", "cancels a running upload (204), then it reads not_found…", "answers 404 job_not_found for an unknown or finished job" |
| `routes/media.spec.ts` FileBird filing (files into folder, failure still succeeds, folder ignored when FileBird off, no filing after a failed upload) | "uploads, files into the folder through the plugin…", "reports a filing failure without failing the upload", "ignores the folder when FileBird is …", **new** "files nothing when the upload itself fails". (An invalid `folderId` is now a 400 by contract: "rejects folder=%s with 400 invalid_request".) |
| `lib/uploadJobs.spec.ts` job lifecycle (processing → success, WpError and unexpected errors, cancel aborts/frees the slot/forgets, cancelled while queued never starts, unknown cancel false, TTL purge) | `lib/library/jobs.spec.ts`: "runs a job to succeeded with its result", "reports running, progress and processing while it works", "maps a failure with the server’s error mapping", "aborts a cancelled upload’s step and frees its slot", "never starts a step cancelled while it waited for its slot", "stops a queued upload before it starts and frees its file at once", "refuses finished, unknown and non-upload jobs", "forgets finished jobs after LIMITS.finishedJobTtlMs" |
| `lib/uploadJobs.spec.ts` "logs but does not fail the job when removing the temp file errors" | **new** `removeTempFile` test; the job has settled before cleanup runs ("runs cleanup once the job settles") |
| `lib/uploadJobs.spec.ts` filing (none without folder, processing until filed, failure reported, cancel during filing lets it finish, none after a failed upload) | "leaves the item in Uncategorized when folder is %s", "uploads, files into the folder…", "reports a filing failure…", **new** "lets the filing finish when the upload is cancelled meanwhile", **new** "files nothing when the upload itself fails" |
| `lib/wpUpload.spec.ts` `uploadToWordPress` (result, rev poll after success, abort, 401 invalidates the connection) | "uploads, files…and reads the item back", "makes the next cached read see the new item at once (polls /rev again)", "cancels a running upload…", `errors.spec.ts` row 4 |
| `lib/wpUpload.spec.ts` sub-size recovery (post-process, post-process 401, 4xx after the insert with a warning, retry resumes) | `upload.spec.ts` "POST upload when WordPress dies making the sub-sizes" block, `uploadResume.spec.ts` |
| `lib/wpUpload.spec.ts` multipart body (token then file, exact length, no redirects, file closed on failure, distinct boundaries, UTF-8 names, octet-stream fallback) | "multipartFileBody › streams fields, then the file, with an exact length and progress", `upload.spec.ts` "finds the item by its upload token…" (reads the token from the body), `pluginClient.spec.ts` (`maxRedirects` 0), **new** "closes the temp file…", **new** "uses a new boundary…", **new** "labels a file without a MIME type…", `multipartFilename` cases (kept) |
| `lib/wpUpload.spec.ts` `findExistingMediaBySlug` | the "GET upload/check" block; `filenameToSlug` cases (kept) |
| `lib/wpUpload.spec.ts` "invalidates the connection on a create 403, after a lookup finds nothing", "keeps the connection on a post-process 403" | not ported: the library maps a 403 as a capability answer by contract (`errors.ts`), only a 401 marks the connection down |
| `lib/library/errors.spec.ts` "maps the WpError objects of the legacy upload code" | removed with the branch it tested |
| `components/FileQueueItem.browser.spec.tsx` (warning shown; none for a plain upload) | `features/upload/states.browser.spec.tsx` "shows the warning of an upload WordPress partly refused after saving it"; the tray rows in `upload.browser.spec.tsx` |
| `routes/{folders,serverLoad}.spec.ts`, `config/serverLoad.spec.ts`, `lib/filebird.spec.ts`, `status.spec.ts` "reports whether FileBird support is enabled", `env.spec.ts` "treats a blank FILEBIRD_API_KEY as unset…" | behaviour removed (D85, D1c) |
| `upload.live.spec.ts`'s fifth, old-page upload in "finish in parallel, with every sub-size and no duplicate" | the four library uploads in the same test (counts now 4) |

### D84: each ported behaviour and the test that covers it

| Behaviour | Tests |
|---|---|
| Parallel-uploads setting, clamped to `site.upload.concurrency` | `features/upload/queue/queue.spec.ts` "the parallel-uploads setting" › "ranges from 1 to the server’s limit, clamping a stored value down", "falls back to 1–6 without a server limit…", "stores a change under wp-upload.concurrency"; server side `lib/uploadJobs.spec.ts` "queues an acquire once the cap is reached…", `lib/library/jobs.spec.ts` "waits in queued for a slot of the shared upload budget" |
| The #37 transfer cap | `queue.spec.ts` "caps transfers at 5 even when the setting is higher (#37)", "counts an upload from its transfer until its job settles" |
| Batched polling | `queue.spec.ts` "asks for every job in one request per tick and retries a failed poll", "aborts a poll that takes longer than 10 s"; `upload.spec.ts` "jobs answers every kind, in request order, deduplicated" |
| Cancel after the body was sent | `queue.spec.ts` "cancels the job of a transfer whose body was already sent", "cancels a processing job and frees its slot"; `upload.spec.ts` "cancels a running upload (204)…", **"lets the filing finish when the upload is cancelled meanwhile"**; `jobs.spec.ts` "aborts a cancelled upload’s step and frees its slot", `cancelUploadJob` block |
| Lost job | `queue.spec.ts` "says the server lost track of a job that reads not_found"; `jobs.spec.ts` "forgets finished jobs after LIMITS.finishedJobTtlMs"; `upload.spec.ts` "answers 404 job_not_found…" |
| Expired session | `queue.spec.ts` "sends a file that failed on an expired session back through the check", "does not fail open when the check itself finds the session expired"; `app/auth/AuthGate.browser.spec.tsx` "shows the session-expired dialog over the app after a 401" |
| Fail-open duplicate check | `queue.spec.ts` "fails open: a failed check uploads as if there were no duplicate", "holds a likely duplicate, which takes no slot"; `upload.spec.ts` "GET upload/check" block |
| D92 recovery (token in the body, post-process, retry resumes, warning after a 4xx) | `uploadResume.spec.ts` (all of `createAttachment`), `upload.spec.ts` "POST upload when WordPress dies making the sub-sizes" block, `upload.live.spec.ts` and `upload.heavy.live.spec.ts`, `states.browser.spec.tsx` warning test |

## Gate

| Step | Result | Wall |
|---|---|---|
| `npm ci` | ok | ~10 s |
| `dev/run test all` | all 9 suites passed (stack 24 s, lint 1 s, typecheck 3 s, unit 73 s, plugin-static 20 s, plugin-contract 325 s, server-live 45 s, e2e-mock 131 s, e2e-live 270 s) | 459 s |
| `npm run budget -w client` | within budget (numbers below) | ~10 s |
| `dev/run test perf-tier` (budgets enforced) | passed: client timing, a1-perf (select all then M: 0 tasks over 50 ms in 5 of 5), heavy upload, perf at 50k | 407 s |
| ci.yml host steps: `npm run check`, `typecheck -w client`, `build`, `typecheck -w server`, `test -w server` | all ok; server 36 files, 761 tests | < 10 s |
| ci.yml Docker steps, local `docker build` with ci.yml's env | `/healthz` 200, `/` 200 without a session, `/api/status` 401 without `WWW-Authenticate`, login 200, then `/api/status` 200; again with `FILEBIRD_API_KEY` set: same, plus the one warning line | ~1 min |
| Flake stress (`axe-sweep` "Trash on…", `WPU_CPUSET=0,1`, 2 workers) | before the fix 3 of 40 failed; after it 80 of 80 passed | 4.2 + 8.3 min |

## Bundle

| | Before (5208324) | After |
|---|---|---|
| Entry chunk (gzip) | 69.71 kB | 69.83 kB |
| Initial media manager (gzip) | 160.82 kB in 29 files (27 JS, 2 CSS) | 167.41 kB in 47 files (45 JS, 2 CSS) |

The media-manager code didn't grow. With the old page gone, Rollup no longer puts the Mantine
modules both views shared into one chunk (`api-*.js`, 38 kB); it splits them by which media-manager
chunks use them (`UnstyledButton`, `floating-ui.react`, `Input`, `Popover`, …), and 18 more small
files gzip less well. That is the request count H5 measures as part of first tiles (the "26 initial
files" item in M5's carried-over table); I left the chunking alone, as H5 owns that decision.

## Dead-code check

The brief's `npx --yes knip@6.54.0` run was refused by the environment's permission classifier
(downloading and running a package), so I used what is installed plus a throwaway script:

- `npx tsc -p {client,server,e2e}/tsconfig.json --noEmit --noUnusedLocals --noUnusedParameters`: no
  output for any project.
- `/tmp` script (not in the repo): an import graph over `client/src`, `client/scripts`, `server/src`,
  `shared` and `e2e` from every entry (`main.tsx`, `index.ts`, the Playwright and Vite/Vitest configs,
  every spec), exports no other file names, and `package.json` dependencies no file imports. Run on
  `5208324` and on this branch, then diffed:
  - **Unreached files:** the same 13 on both. Six are unused barrels,
    `client/src/media-manager/core/{collection,commands,data,ui,uploads,url}/index.ts` (CR 2); the
    other seven are the mock entry chain (`mocks/entry.ts` and what it loads, reached through
    `vite.mock.config.ts`'s absolute path, which the script doesn't resolve) and
    `mocks/spikes/c5-collection-payload.ts` (a hand-run spike, H7's).
  - **Exports:** the removal deleted 7 dead exports and made none dead. The diff names 7 "new" ones,
    but they were only masked before by the legacy code reusing their names: `getActiveUploadCount`
    and `CONCURRENCY_KEY`/`UploadStatus` serve specs of shipped behaviour (slot release, the stored
    setting); `WpAttachment` is used by `uploadResume.spec.ts`; `AuthState`, `DEFAULT_CONCURRENCY`
    and `UploadStats` are exported but used only in their own file. That last kind is common across
    the media manager (a few hundred exported types and constants used in one file), predates this
    track and isn't dead code; I left it.
  - **Dependencies:** `@mantine/dropzone` and `systeminformation` removed. What remains unreferenced
    by imports is tooling and types (`@biomejs/biome`, `concurrently`, `husky`, `typescript`,
    `@types/*`, `@vitest/browser` as `@vitest/browser-playwright`'s peer): all used.
- I'm not proposing knip as a check: with the media manager's export style it would need a large
  ignore list to be quiet, and `tsc --noUnusedLocals` plus Biome already catch unused locals and
  imports.

## Grants used

| Commit | Files | What |
|---|---|---|
| `b72ab39` | `client/package.json`, `package-lock.json` | `@mantine/dropzone` removed |
| `494207c` | `client/scripts/bundle-budget.mjs`, `client/scripts/mock-lan-cert.sh` | LegacyApp guard removed; plain mock URL |
| `83037db` | 72 spec, e2e and `test/renderLibrary.tsx` files | the mechanical `?view=library` sweep |
| `42bd129` | 14 e2e files | follow-up to the sweep (final review): openers build `./?folder=7` instead of `./?&folder=7` |
| `10d5944`, `7b8102d` | `core/url/codec.ts` (+ spec), `app/MediaManagerApp.tsx` (comment), **`core/url/history.ts` (+ spec)**, `e2e/support/{smoke,fixtures}.ts` | the `view` removal (deviations 1–2) |
| `01d153c` | `server/package.json`, `package-lock.json`, `docker-compose.yml`, `server/.env.example` | `systeminformation`, `FILEBIRD_API_KEY` |

`Dockerfile` and `.dockerignore` name no removed file; unchanged.

## Deviations

1. **`core/url/history.ts` and its spec** are outside the grant (which names `codec.ts`). The
   on-load `replaceState` belongs to the URL store, which is what touches history; the codec stays
   pure. Six lines plus two tests.
2. **`e2e/support/fixtures.ts`:** removed the `scriptUrls` fixture, which only the replaced smoke test
   used.
3. **Server files beyond the brief's list,** under M5's overlap table ("H1 owns the server in batch
   1"), only where the removal required it: `lib/library/cache.ts` (the dead core-write listener),
   `lib/library/errors.ts` (+ spec; the dead `WpError` branch), `lib/library/jobs.ts`,
   `routes/library/upload.ts`, `middleware/errorHandler.ts` (comments naming removed code), and the
   specs that gained ported cases.
4. **`/api/status`** keeps `connected`, `user` and `reason`, not an empty body: the library's error
   mapping still marks the connection down on a WordPress 401, so the route stays a meaningful
   authenticated WordPress probe for health checks. All four other fields went.
5. **`createJob` is gone, not kept with a required strategy.** The brief says the library's upload
   route uses it; it doesn't (it has its own registry in `lib/library/jobs.ts`), so `createJob` and
   its registry were dead once `/api/media` went. Only the live spec used it, for one extra upload.
6. **`uploadResume.ts`** had no branch that exists only for plugin-less sites: a 404 from the token
   lookup is also the plugin's "no such token" answer, so it stays. Only its comment changed.
7. **`client/index.html`** (not in the brief's list) lost the old page's Google Fonts links.
8. **Extra commit, by request:** `fa7be54` fixes the `axe-sweep` "Trash on…" flake (Enter pressed
   before the confirm's focus trap had moved focus to its button). Reproduced and proven under stress
   (Gate table). The other dialog-then-key steps were checked: Escape on a Mantine modal is a
   window-level capture listener and the detail menus close through key layers, so neither depends on
   focus; the post picker focuses its search field on mount, before its options load.

## Change requests

**CR 1: comments in media-manager files that still mention the old page** (deliverable 7; outside
H1's media-manager grant). Comment-only; touched lines also lose their process references.

```diff
diff --git a/client/src/media-manager/app/auth/LoginForm.tsx b/client/src/media-manager/app/auth/LoginForm.tsx
index 937aa55..8f2bce6 100644
--- a/client/src/media-manager/app/auth/LoginForm.tsx
+++ b/client/src/media-manager/app/auth/LoginForm.tsx
@@ -18,9 +18,8 @@ function errorMessage(result: Exclude<LoginResult, { ok: true }>): string {
   }
 }
 
-// The media manager's login form, in its own theme (a copy of the old page's
-// form without the old styling). A real <form> with standard field names and
-// autocomplete hints, so password managers offer to fill and save it.
+// The login form. A real <form> with standard field names and autocomplete
+// hints, so password managers offer to fill and save it.
 export function LoginForm({
   onLoggedIn,
 }: {
diff --git a/client/src/media-manager/app/auth/useAuthSession.ts b/client/src/media-manager/app/auth/useAuthSession.ts
index 0597e33..f3a9210 100644
--- a/client/src/media-manager/app/auth/useAuthSession.ts
+++ b/client/src/media-manager/app/auth/useAuthSession.ts
@@ -1,5 +1,4 @@
-// The auth state machine, extracted from legacy/UploaderApp.tsx (copied, not
-// moved: the old page keeps its own until it is removed in M5, D1c).
+// The auth state machine.
 //
 // checking → anonymous | authenticated | unreachable. While authenticated, a
 // 401 from any API call (apiFetch's listener) or a failed re-check when the
diff --git a/client/src/media-manager/app/providers.tsx b/client/src/media-manager/app/providers.tsx
index cd84e20..da23cfe 100644
--- a/client/src/media-manager/app/providers.tsx
+++ b/client/src/media-manager/app/providers.tsx
@@ -1,7 +1,6 @@
-// The media manager's providers: the theme (F3's MediaManagerThemeProvider:
-// tokens, fonts, its own colour-scheme key so the old page's choice never
-// leaks in), notifications, the data layer's QueryClient (F2), and the
-// single confirm dialog and live region.
+// The media manager's providers: the theme (MediaManagerThemeProvider:
+// tokens, fonts, its own colour-scheme key), notifications, the data layer's
+// QueryClient, and the single confirm dialog and live region.
 //
 // The colour scheme follows the OS until the user picks one with the theme
 // toggle; the choice is remembered under `wpu-mm-color-scheme` (D48).
diff --git a/client/src/media-manager/features/system/screens.browser.spec.tsx b/client/src/media-manager/features/system/screens.browser.spec.tsx
index aefd0cd..0f72830 100644
--- a/client/src/media-manager/features/system/screens.browser.spec.tsx
+++ b/client/src/media-manager/features/system/screens.browser.spec.tsx
@@ -64,7 +64,7 @@ describe('onboarding (plugin missing)', () => {
     expect(within(steps).getByText('wp-content/mu-plugins/')).toBeTruthy()
     expect(within(steps).getByText(/needs an Administrator/)).toBeTruthy()
 
-    // The zip is a relative URL; no link to the old upload page (D1c).
+    // The zip is a relative URL, and the only link.
     const links = within(main).getAllByRole('link')
     expect(links).toHaveLength(1)
     expect(links[0]?.textContent).toBe('Download plugin 1.0.0')
diff --git a/client/src/media-manager/features/system/screens/Onboarding.tsx b/client/src/media-manager/features/system/screens/Onboarding.tsx
index c10fc14..2fb533f 100644
--- a/client/src/media-manager/features/system/screens/Onboarding.tsx
+++ b/client/src/media-manager/features/system/screens/Onboarding.tsx
@@ -1,6 +1,6 @@
 // Onboarding (system.md §3 "Plugin-missing onboarding", screens.md S14):
 // `plugin.state: 'missing'`. What the plugin is and why, what it adds,
-// three steps, and Check again. No link to the old upload page (D1c).
+// three steps, and Check again.
 
 import type { ReactNode } from 'react'
 import {
diff --git a/client/src/media-manager/features/upload/index.tsx b/client/src/media-manager/features/upload/index.tsx
index ec94290..9fcebde 100644
--- a/client/src/media-manager/features/upload/index.tsx
+++ b/client/src/media-manager/features/upload/index.tsx
@@ -1,6 +1,5 @@
-// The `upload` feature (track B2): drop anywhere, the Upload button and `U`
-// (the native picker), the upload queue ported from the old page (D84),
-// pending tiles (D63, D76) and the tray (system.md §1).
+// The `upload` feature: drop anywhere, the Upload button and `U` (the native
+// picker), the upload queue, pending tiles and the tray.
 // The shell imports these exports directly: keep their names.
 //
 // This entry is in the initial chunk, so it only holds what must be there
diff --git a/client/src/media-manager/features/upload/queue/model.ts b/client/src/media-manager/features/upload/queue/model.ts
index e980da3..324a0fa 100644
--- a/client/src/media-manager/features/upload/queue/model.ts
+++ b/client/src/media-manager/features/upload/queue/model.ts
@@ -9,10 +9,10 @@ import type {
   UploadJobResult,
 } from '../../../../../../shared/library-api'
 
-/** The old page's localStorage key, so the owner's setting carries over. */
+/** Kept from the earlier upload page, so an existing setting carries over. */
 export const CONCURRENCY_KEY = 'wp-upload.concurrency'
 export const DEFAULT_CONCURRENCY = 3
-/** The old page's range when the server's limit isn't known. */
+/** The range when the server's limit isn't known. */
 export const FALLBACK_MAX_CONCURRENCY = 6
 
 // Browsers allow ~6 concurrent HTTP/1.1 connections per origin. Transfers
@@ -54,7 +54,7 @@ export const SESSION_EXPIRED_MESSAGE =
  * - `uploading`: bytes on the way to our server.
  * - `waiting`: on our server, waiting for a slot there (job `queued`).
  * - `processing`: going to WordPress, which generates the sub-sizes (job
- *   `running` or `processing`; the old page's `finalizing`).
+ *   `running` or `processing`).
  * - `skipped`: a duplicate the user skipped.
  */
 export type UploadStatus =
@@ -294,7 +294,7 @@ export function trayOrder(entries: readonly UploadEntry[]): UploadEntry[] {
     .map(({ entry }) => entry)
 }
 
-/** The setting's upper bound: the server's limit, else the old page's 6. */
+/** The setting's upper bound: the server's limit, else 6. */
 export function maxConcurrency(serverLimit: number | null): number {
   return serverLimit !== null && serverLimit >= 1
     ? Math.floor(serverLimit)
diff --git a/client/src/media-manager/features/upload/queue/queue.ts b/client/src/media-manager/features/upload/queue/queue.ts
index 1546af3..2877da1 100644
--- a/client/src/media-manager/features/upload/queue/queue.ts
+++ b/client/src/media-manager/features/upload/queue/queue.ts
@@ -1,5 +1,5 @@
-// The upload scheduler, ported from the old page's useUploadQueue (D84) as a
-// plain class with no React or DOM, so its rules are unit tested:
+// The upload scheduler, a plain class with no React or DOM, so its rules are
+// unit tested:
 //
 // - each file gets its own duplicate check (a few in flight), so a slow
 //   answer for one doesn't hold up the others; a failed check counts as no
@@ -701,7 +701,7 @@ export class UploadQueue {
   /**
    * The server's UPLOAD_CONCURRENCY (bootstrap's `site.upload.concurrency`),
    * or null when unknown. A stored value above a known limit is clamped down
-   * (and stored, as the old page did).
+   * (and stored).
    */
   setServerLimit(limit: number | null): void {
     const next = limit !== null && limit >= 1 ? Math.floor(limit) : null
diff --git a/client/src/media-manager/theme/MediaManagerThemeProvider.tsx b/client/src/media-manager/theme/MediaManagerThemeProvider.tsx
index f2840eb..6ddb8db 100644
--- a/client/src/media-manager/theme/MediaManagerThemeProvider.tsx
+++ b/client/src/media-manager/theme/MediaManagerThemeProvider.tsx
@@ -12,9 +12,8 @@ import { mediaManagerCssVariablesResolver } from './resolver'
 import { mediaManagerTheme } from './theme'
 
 /**
- * The localStorage key of the media manager's colour scheme. It differs from
- * Mantine's default key, which the old upload page uses, so the two views
- * keep separate choices.
+ * The localStorage key of the colour scheme. Not Mantine's default key: the
+ * earlier upload page stored its own, always-dark choice there.
  */
 export const COLOR_SCHEME_STORAGE_KEY = 'wpu-mm-color-scheme'
 
diff --git a/client/src/media-manager/theme/fonts.ts b/client/src/media-manager/theme/fonts.ts
index c87334c..ffa31ce 100644
--- a/client/src/media-manager/theme/fonts.ts
+++ b/client/src/media-manager/theme/fonts.ts
@@ -1,15 +1,13 @@
 // Self-hosted Geist and Geist Mono (variable, upright only). Imported only by
 // the theme provider, so the font CSS and files belong to the lazily loaded
-// media-manager chunk and never to the entry chunk or the old upload page.
+// media-manager chunk and never to the entry chunk.
 // Each subset is a separate woff2 behind a unicode-range, so a browser only
 // downloads the subsets a page actually renders (normally just latin).
 //
 // The faces register as 'Geist Variable' and 'Geist Mono Variable'; the font
 // stacks in tokens.ts name them first.
 //
-// Orbitron (600 only) is the wordmark's face (--font-brand). Self-hosting it
-// here replaces the old page's Google Fonts request for the media manager;
-// index.html's link goes with the old page in M5.
+// Orbitron (600 only) is the wordmark's face (--font-brand).
 import '@fontsource-variable/geist'
 import '@fontsource-variable/geist-mono'
 import '@fontsource/orbitron/600.css'
```

Left as they are: the test titles "defaults to 3 and reads the old page’s storage key"
(`queue.spec.ts`), "stores the parallel-uploads setting under the old page’s key"
(`upload.browser.spec.tsx`) and "stores the scheme under its own key, not the old page’s"
(`test/harness.browser.spec.tsx`). They describe compatibility that stays (an upgraded user's stored
setting carries over); H7 may want to rename them.

**CR 2: delete the unused barrels** `client/src/media-manager/core/{collection,commands,data,ui,
uploads,url}/index.ts`. Nothing imports them (every importer names the module file), at `5208324`
already. `git rm` of the six files; no other change. Owner: H7 or the orchestrator.

**Notes for H7 (names), not CRs:** `server/src/lib/wpUpload.ts` no longer uploads anything (it holds
`WpError`, `isWpError`, `filenameToSlug`, `multipartFilename`, `normaliseWpError`), and
`server/src/lib/uploadJobs.ts` holds no jobs (the slot gate and `fileIntoFolder`); both names now
mislead. Its `FolderAssignment` is a different type from `shared/library-api.ts`'s, which
`routes/library/upload.ts` maps it to. I didn't rename, so H2's server diffs still apply.

**Notes for H6:** the repo `CLAUDE.md` still says the server proxies to "the optional FileBird API";
README and the durable docs need the removed-items list above.

## final-reviewer

Run on `git diff 5208324...HEAD` with H1.md and M5.md as the plan. No behaviour bugs. Fixed:

- Stale comments naming removed code in `middleware/errorHandler.ts` and `app.spec.ts`; two
  hand-wrapped paragraphs in `lib/library/jobs.ts` reflowed (`37a3923`).
- e2e openers started from `./?&folder=7`, a URL the app never writes, so a no-op navigation there
  ran the guards and rewrote history, unlike a user's `?folder=7` (`42bd129`). e2e-mock (135 passed,
  118 s) and e2e-live (42 passed, 1 skipped as before, 160 s) rerun.
- "lets the filing finish when the upload is cancelled meanwhile" couldn't fail if the job's abort
  signal were ever passed to the folder assignment; it now asserts the filing request's signal was
  never aborted (`37a3923`).
- `RETIRED_PARAMS` was a set for one parameter; now a constant (`7b8102d`).
- Handoff gaps (H7 naming notes, H6's `CLAUDE.md` line) added above.

Not acted on: none. The reviewer checked the on-load `replaceState` edge cases (hash, `history.state`,
re-encoding, a second store creation, detail markers from before the upgrade), `/api/status` against
`ci.yml`, the JSON 404, the env warning, every test title the coverage tables cite, the D100 rule on
added lines, sub-path safety and the lockfile, and found them fine.

## What to check on the iPad

- The app root opens the library (login first if needed).
- An old bookmark `…/?view=library` opens the library; after login the address bar shows the URL
  without `view=library`, and Back doesn't return to it.
- Login, logout, and an upload (with a folder open) work as before; the parallel-uploads setting kept
  its value.
- Quick look that the login screen and wordmark fonts look the same (the Google Fonts link is gone;
  the media manager already self-hosted them).

## Proposed changelog lines

- App: "The media manager is the only page: the old upload page, its server routes
  (`/api/media`, `/api/folders`, `/api/server-load`) and `FILEBIRD_API_KEY` are gone. A leftover
  `FILEBIRD_API_KEY` only logs a warning, and old `?view=library` links still open the library."
- Plugin: none (no plugin change).

## Open questions

- None blocking. For H5: the initial media-manager chunk went from 29 to 47 files (Bundle, above).

## Commits

- `f182c35` refactor: remove the old upload page's client
- `b72ab39` chore: drop @mantine/dropzone (H1 grant)
- `494207c` test: drop the old page's bundle guard and the mock URL's view (H1 grant)
- `83037db` test: drop ?view=library from specs (H1 grant)
- `10d5944` feat: drop an old bookmark's ?view=library on load (H1 grant)
- `fa7be54` fix(e2e): wait for the Trash confirm's focus before pressing Enter
- `6f4877e` test: cover the upload internals only the old page's tests checked
- `c9fa895` refactor: remove the old upload page's server routes
- `01d153c` chore: drop systeminformation and FILEBIRD_API_KEY from the config (H1 grant)
- `42bd129` test: open e2e specs at canonical library URLs (H1 grant)
- `7b8102d` refactor: one retired URL parameter, not a set (H1 grant)
- `37a3923` test: check a cancel never reaches the filing request; fix stale comments
- (this handoff, committed last)
