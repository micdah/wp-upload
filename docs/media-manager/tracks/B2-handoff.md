# Track B2 (M4): upload — handoff

Branch `mm/b2`, based on `6cf589b` (feature/media-manager with M3, the wave B briefs and the bootstrap
`site.upload.concurrency` contract). Brief: [B2.md](B2.md); rules: [M4-wave-B.md](M4-wave-B.md).

## 1. What works

The upload on the old page's pipeline (D84), ported rather than re-derived:

- **The queue** (`features/upload/queue/{model,queue}.ts`): pure TS, no React or DOM, a port of
  `useUploadQueue.ts`, `uploadClient.ts` and `uploadStats.ts`. Statuses `checking → duplicate | queued →
  uploading → waiting | processing → success | error`, plus `rejected` and `skipped`.
  - The parallel-uploads setting is in localStorage under `wp-upload.concurrency` (default 3). It is clamped to
    `site.upload.concurrency`, and the stored value is written down when that limit is lower, as the old page
    did. Without a limit the range falls back to 1–6, and the stored value is kept.
  - An upload counts from the start of its transfer until its job settles. At most
    `MAX_PARALLEL_TRANSFERS = 5` transfers run at once (#37). Raising the setting starts more at once.
  - Polling: one batched `upload/jobs?ids=` per 1 s tick (chunked at 100 ids by the transport), aborted
    after 10 s. A failed poll is transient. Polling stops when nothing is processing.
  - Cancel:
    - a queued file leaves the queue;
    - a transfer still sending is aborted;
    - when the body was already sent, the queue waits for the 202, then cancels that job;
    - a processing job gets `DELETE upload/jobs/:id`.
  - Lost jobs and expired sessions use the old wording. A 401 also triggers core's dialog through the
    transport. On Retry, a file that failed on an expired session goes back through the duplicate check.
  - The duplicate check runs per file, 3 in flight. It fails open, except on a 401.
  - `details.applied: true` counts as uploaded and is never retried.
- **Entry points** (`features/upload/index.tsx`, eager):
  - the Upload button in the toolbar's `end` slot, icon-only below 600 px, still named "Upload";
  - `upload.pick` (`U`, and the empty states' Upload) opens the native picker, with `accept` built from
    `site.upload.mimes`;
  - drop anywhere: a window `dragover`/`drop` listener claims every file drop except over
    `[data-mm-drop-zone]`, and ignores tile drags;
  - offline: the button is disabled with the reason, drops are refused with a toast, and the overlay turns
    amber.
- **Destination**, taken when files are added (#38):
  - a FileBird folder uploads into that folder;
  - All files, Uncategorized and the Trash upload to Uncategorized (D76), and the overlay says so;
  - the folder's count goes up at once. It is re-applied after every folder refetch while uploads are still
    going, and restored on Skip, a rejection or a removal;
  - `folder.assigned: false` is stated in the done row ("not filed in “X”: …").
- **Pending tiles** (D63, D76):
  - `core/uploads/pending.ts` holds the rows, newest batch first, each in pick order. A row's box comes from
    the image read within 200 ms (`probe.ts`), else the type card's box.
  - The grid lays them out in their own justified or square rows before the collection's first row. They sit
    outside the ARIA grid, the selection, focus and dragging. They are `aria-hidden`, culled to the viewport,
    and keep the scroll position when they come and go.
  - They show only in the views that will contain the item, minus type and search exclusions.
  - A failed tile has a pointer Retry (`upload.retry { key }`) that never takes focus.
  - On success the item is seeded and the collection refetched (one refetch per tick). Then the pending tile
    goes and the real tile flashes (D64).
- **The tray** (`Tray.tsx`, lazy). Its header:
  - reads "Uploading 3 of 5" → "Processing 2 of 5" → "Done · 5 uploaded" or "4 uploaded · 2 failed", or
    "2 waiting for you";
  - shows the destination, the total size and "n waiting for the server" (D85), with the progress hairline;
  - holds Retry all failed, the settings menu ("Parallel uploads: n", "The server allows up to 8 at once"),
    collapse, and close (which clears what is done or failed).

  Its rows:
  - list duplicates, failures and rejections first, then the newest batch in pick order;
  - each has its status, its % or spinner, "Still processing…" after 8 s, Retry, and cancel/remove;
  - a duplicate shows the match's thumbnail or type and the file name as a link that opens the match,
    "(and N more)", and Upload anyway / Skip. "Apply to all remaining duplicates" appears with two or more
    held (D77);
  - a done row's name reveals and focuses its tile, or offers "Clear filters to show".

  The tray also:
  - hides 4 s after everything succeeded, but not while hovered or focused;
  - is a labelled region (`Uploads`); `upload.show-tray` ("Show uploads", for the palette) focuses it;
  - keeps keyboard focus inside after an action removes the pressed button;
  - starts collapsed and full-width below 600 px.
- **Announcements:** starts, failures, rejections, the first duplicate prompt of a batch, and the overlay's
  text all go through `announce`.
- **Logout:** cancels the queue and clears the tray and pending tiles (`onSessionReset`).

Mock (`mocks/handlers/upload.ts`): the upload routes run on the fake library. A marker in the file name picks a
failure:
- `mock-fail`: fails once, then Retry succeeds;
- `mock-lost`: the job reads `not_found`;
- `mock-401`: the session is logged out;
- `mock-slow`: 12 s of processing;
- `mock-wait`: 3 s waiting for a server slot.

Try it at `?view=library&folder=7` on the mock build, dropping files named like `x-mock-fail.png`; add
`&mock-job-speed=3` to slow every job.

## 2. Tests and gate

Added:
- unit: `queue/queue.spec.ts` (every rule the brief lists), `queue/model.spec.ts`, `files.spec.ts`,
  `core/uploads/pending.spec.ts`;
- browser: `upload.browser.spec.tsx`, `states.browser.spec.tsx` (offline, Trash, per-user, filters, logout);
- e2e: `e2e/mock/b2-upload.spec.ts` (both schemes, axe), `e2e/mock/b2-touch.webkit.spec.ts` (iPad),
  `e2e/live/b2-upload.spec.ts` (folder and Uncategorized; deletes its uploads and checks that they're gone),
  and `e2e/support/b2-upload.ts`.

| Step | Result |
|---|---|
| `npm ci`, `npm run check` | pass |
| `npm run typecheck -w client -w server -w e2e` | pass |
| `npm run build`, `npm run test -w server` | pass (828 tests) |
| `npm run test -w client`, twice in a row | 1363 pass; **only `bundle-budget.spec.ts` fails** (§3). Two earlier runs at load average 14 also had browser files fail to import ("Failed to fetch dynamically imported module", Vite reloading); rerun clean |
| `npm run budget -w client` | **151.85 kB of 150 kB** (§3) |
| `dev/run test plugin-static` | pass |
| `dev/run test e2e-mock` | 109 passed, a1-perf included |
| `dev/run test e2e-live` | 50 passed |
| `dev/run down` | done (volumes kept) |

## 3. Bundle

- **Initial chunk:** 148.72 kB before, 151.85 kB after (+3.13 kB against the 0.30 kB share). This is over;
  the orchestrator balances it.
- **Lazy chunk:** `lazy-*.js` is 11.22 kB gzip. It holds the queue, runtime, tray and overlay, plus their CSS.

The increase has two parts:

1. **Eager code, about 1.8 kB.** This is the commands, the Upload button, the picker, the drag/drop listener,
   the lazy loader and host binding, `pending.ts`, and the grid's pending rows and `PendingTile`. I measured
   it by stubbing the lazy chunk.
2. **Chunk splitting, about 1.2 kB.** Rolldown moves `toast`+`undoRegistry`+`announce` (1.17 kB),
   `notifications.store` (0.99 kB) and `renditions`+`IconFile` (0.44 kB) out of `MediaManagerApp` into
   separate initial chunks once the upload chunk exists. A static trace shows that none of these is reachable
   from the upload chunk, so the split comes from rolldown's grouping, not from what B2 imports.

What I tried:
- one lazy chunk instead of three (−0.5 kB);
- dropping Pragmatic's external adapter, whose shared core split off an 11.6 kB chunk;
- handing eager functions to the lazy chunk as values (`host.ts`);
- type labels instead of shared icons in the tray;
- folding the bridge module into the entry.

Each experiment moved the splits around rather than removing them.

**CR-1 (orchestrator, `client/vite.config.ts`):** make rolldown keep the modules the initial chunk loads in
`MediaManagerApp`. One option is `build.rolldownOptions.output.codeSplitting.groups` with a group for
`src/media-manager/(core|app|shell)/`, limited to what the initial chunk loads. Another is chunk-optimization
settings. Every wave B track that adds a lazy chunk will probably pay a similar split tax. I didn't change
the config, because it is a package file.

## 4. Grants used

- `core/uploads/pending.ts` (new) and its export in `core/uploads/index.ts`: the pending rows store and
  `pendingRowsIn` (the folder, type and search rule).
- `features/grid/GridView.tsx`:
  - `usePendingInView`;
  - the pending rows' own layout;
  - the collection starting at `start` instead of `PADDING_TOP`, across every scroll mapping;
  - scroll compensation;
  - `PendingRows`;
  - the empty state suppressed while pending tiles show;
  - empty-space clicks ignoring pending tiles.
- `features/grid/Tile.tsx`: `PendingTile`; `RetryButton` and `UploadOverlay` take a `TileKey`, and a pending
  tile's Retry never takes focus.
- `features/grid/Grid.module.css`: `.pending`.
- Specs: `features/grid/tiles.browser.spec.tsx` (Retry now says "Nothing to retry") and
  `features/grid/toolbar.browser.spec.tsx` (the empty states' Upload is enabled; two "Upload" buttons). The
  toolbar spec isn't strictly one of the granted files' specs; the change only updates expectations that said
  "B2 implements upload.pick".

## 5. Deviations

- **The overlay uses the entry's native `dragover` listener, not Pragmatic's external adapter.** The drag ends
  1 s after the last `dragover`, or on a `dragleave` past the window's edge, which also works in Safari. The
  reasons:
  - the adapter's shared core split an 11.6 kB chunk out of the initial chunk (§3);
  - an adapter loaded lazily misses the first drag, because it only starts on the `dragenter` that enters the
    window.

  B1's `[data-mm-drop-zone]` is honoured, and tile drags carry no `Files` type.
- **After the 202, an upload reads "Processing" until the first poll says the server queued it**
  ("Waiting for the server…"). This is the old page's `finalizing`.
- **Sizes in the upload UI are 1024-based**, so the 67 108 864-byte limit reads "64 MB", as WordPress states
  it. The inspector is 1000-based.
- **Files without a picture show their extension** ("PDF") in tray thumbnails, not the kind icon (bundle,
  §3).
- **Mantine's `user-select: none`:** the tray's buttons, menu items and the Upload button override it
  (iPad lesson). Mantine's ActionIcon and Button elsewhere in the app still have it (open question 1).

## 6. Final review (`final-reviewer`)

Fixed in `91c3427`:
- (1) Simultaneous successes cancelled each other's refetch, so pending tiles left before their real tiles.
  Successes now share one refetch per tick, and only the latest refetch finishes them.
- (2) Auto-hide stuck after Close: the hover and focus hold now resets.
- (3) Tray actions dropped focus to `<body>`. Focus now stays in the tray: on the same row's next control,
  else the row now at its place, else the tray. Close returns focus to the grid.
- (4) Tray Retry, Retry all and Upload anyway are gated by `can('upload')`.
- (6) "Apply to all" also skipped duplicates of later batches. It now answers only the batches that had a
  duplicate held (test added).
- (7) The 350 ms drag-end timeout could flicker. It is now 1 s, plus the edge test.
- (9) A failed chunk load now toasts.
- (10) A logout while pictures are read now drops those files.
- (12) Without FileBird, the destination reads "All files".
- (14) "Clear filters to show" now follows the URL.
- (17) The Apply-to-all e2e now includes a file that uploads meanwhile, and asserts focus stays in the tray.

Not fixed:
- (5) The Apply-all bar appearing, and a failed row moving to the top, re-lay out the tray under a possible
  press. This is on the iPad list below.
- (8) A logout cancels server jobs after the session is gone, so jobs already on the server still finish. A
  pre-logout hook would be core's (open question 2).
- (11) The "Processing" to "Waiting" flip is the old page's behaviour (§5).
- (13) A folder refetch landing mid-job can count an item twice until it lands. This is rare and corrects
  itself.
- (15) The mock's `mock-fail` memory is per page load, so specs use distinct names.
- (16) The tray and toasts share the bottom-right corner. Flagged for B6 and integration.

## 7. Check on the iPad

- Upload button by tap (Photos and Files in the picker) and `U` with the Magic Keyboard.
- Drag files from Files or Photos onto the window: the overlay names the folder, then hides when you leave
  or drop.
- Pending tiles: right size at once, never take focus, Retry on a failed one by tap.
- Tray:
  - the trackpad click still hands the page the keyboard;
  - collapse and expand;
  - Retry, cancel, Skip and Upload anyway by tap and by keyboard (focus stays in the tray);
  - the settings menu.
- Rows moving under a press: a failure jumping to the top, or the Apply-all bar appearing (review item 5).
- Landing: the pending tile turns into the real tile in its place, with one flash and no jump.
- The tray against toasts in the bottom-right corner.

## 8. Changelog, open questions, commits

Proposed changelog: "Upload in the media manager: drop files anywhere or use Upload/U; files appear at once at
the top of the grid and in an upload tray with progress, retry, cancel, duplicate warnings and the
parallel-uploads setting."

Open questions:
1. Should the theme override Mantine's `user-select: none` on every Button and ActionIcon (iPad lesson)? Today
   the toolbar's icon buttons from wave A still have it.
2. A pre-logout hook in core (before the session is cleared), so B2 can cancel the server jobs.
3. CR-1 (§3): rolldown chunk grouping.

Commits:
- `70b11c9` feat(upload): port the old page's upload queue as a tested scheduler (D84)
- `0b5a75c` feat(uploads): pending upload rows store (B2 grant)
- `0f341d6` feat(grid): pending upload tiles (B2 grant)
- `03d7042` test(grid): upload.pick and upload.retry are implemented now (B2 grant)
- `85067c8` feat(upload): drop anywhere, the Upload button, the tray and pending uploads
- `24341ab` test(upload): mock, WebKit and live e2e for uploads
- `82e5c33` test(upload): offline, Trash, per-user, filtered and logout uploads
- `91c3427` fix(upload): final-review findings
- (this note) docs: B2 handoff
