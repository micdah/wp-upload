# M4 (wave B) integration

Wave B ([M4-wave-B.md](M4-wave-B.md)) built six tracks in parallel: [B1](B1-handoff.md) image editor,
[B2](B2-handoff.md) upload, [B3](B3-handoff.md) delete, Trash and download, [B4](B4-handoff.md) system states,
[B5](B5-handoff.md) shortcut sheet and palette, [B6](B6-handoff.md) responsive layouts. This note records the
integration on `mm/m4-int`, from `6cf589b` (the local `feature/media-manager`).

## 1. Merges

| Order | Branch (head) | Conflicts |
|---|---|---|
| 1 | `mm/b4` (6cfe47f) | none |
| 2 | `mm/b2` (14e8b7b) | none |
| 3 | `mm/b3` (537d92a) | none |
| 4 | `mm/b5` (cfb67e5) | none |
| 5 | `mm/b6` (93baae3) | none |
| 6 | `mm/b1` (7bdaaf3), last because it finished last | none |

Every track kept to its files and grants, so git merged cleanly. The integration problems were semantic: the
bundle, two specs written before another track existed (B3 CR-1, and B5's sheet test meeting B3's Backspace
alias), and load-sensitive tests (§5).

No track touched `plugin/**`, `server/**`, `shared/**`, the contracts or the package files. `dev/run test
version-bump --base 6cf589b`: "No shipped plugin source changed; no version bump needed."

## 2. Bundle budget (D31, D82): 154.21 → 149.83 kB, budget kept at 150

| State | Initial media-manager chunk (gzip) | Entry |
|---|---|---|
| `6cf589b` | 148.72 kB | 69.46 kB |
| B4 + B2 + B3 + B5 + B6 merged | **154.21 kB** | 69.49 kB |
| + the chunk group (below) | 150.28 kB | 69.31 kB |
| + the phone chrome imports directly (B6's `kit.ts` gone) | 149.36 kB | |
| + the CRs and integration items in §3–§4 | 149.26 kB | |
| + B1 merged, its CRs | 149.70 kB | |
| + the rotation backstop restored (§4) | **149.83 kB** (0.17 kB headroom) | 69.29 kB |

### The re-splitting fix (B2 CR-1, B3 CR-4)

**Cause.** Rolldown places each module by the set of entries, lazy chunks included, that reach it. A module that
`MediaManagerApp` loads statically and a lazy chunk also imports leaves `MediaManagerApp`'s chunk for a shared
chunk. Every wave B lazy chunk therefore split the initial chunk further (`toast`, `notifications.store`,
`renditions`, `announce`, `queryOptions`, `middleware`, icons…), and every split costs gzip bytes: imports and
exports between chunks, and lost compression context.

**What didn't work.**
- A `codeSplitting.groups` test built from the module graph in `buildEnd`. Barrel modules (`@mantine/core`,
  `@tabler/icons-react`) list every re-export in `importedIds`, so the group captured Modal, the notifications
  host and `react-remove-scroll`, which are lazy-only: 166.6 kB.
- The same set limited to `src/media-manager/` and `shared/`: 152.76 kB. It was correct, but the media-manager-only
  node_modules (TanStack Query, zustand, Mantine's store, icons) still split.
- `experimental.lazyBarrel` doesn't change `importedIds`. `experimentalInlineCommonChunks` duplicates modules
  into each consumer, which would duplicate the stores.

**What's in place** (`client/vite.initialChunk.ts`, wired in `client/vite.config.ts`):
- A plugin runs a **probe build** of the same config without the group, in memory (about 1 s; a marker
  plugin stops it from recursing).
- From the probe's output it takes the modules of every chunk `MediaManagerApp` loads statically. It leaves out
  chunks the entry or the old upload page can reach without going through `MediaManagerApp`, so those never
  load media-manager code.
- One `codeSplitting` group (`includeDependenciesRecursively: false`) puts exactly those modules into one chunk.
- The set of initial modules is the probe's, so the group cannot pull anything in. I checked this by diffing the
  module lists.
- What stays split: the five Mantine chunks the old page shares (`api`, `Input`, `CheckIcon`, `Tooltip`,
  `TextInput`).

`scripts/bundle-budget.mjs` now finds the chunk that holds `MediaManagerApp.tsx` when that chunk has no facade
(the group absorbs it). The entry also got smaller, because `App.tsx`'s preload list is shorter. The production
build, the mock build and every test and e2e suite run on this output.

### Workarounds simplified

- **B6 `kit.ts` removed.** `chrome.tsx` imports Mantine and core directly, as plain module-level components. The
  kit's namespace object had kept every export alive: −0.92 kB.
- **B4's `ports` kept.** I measured the `ports` object at 0.06 kB of the initial chunk. Unwinding it touches ten
  files in the lazy chunk, so it isn't worth it now. B4's handoff warns that `ports` breaks if the shell imports
  certain icons statically. With the group in place, that no longer causes a split.
- **B5's `shared` prop and B6's `matchMedia` in `NotificationsHost` kept.** Both are tiny and correct. Neither
  is needed for the bundle any more.
- **Not done: phone-only CSS in a lazy chunk.** It would save about 0.2 kB, but it means attribute selectors
  outside the granted modules, and a tablet-looking first paint on a phone. Not needed while the chunk is within
  budget.

## 3. Change requests

| CR | What | Status |
|---|---|---|
| A3 CR-1 (from B4) | `#mm-folder-search` sets `aria-controls` only while the tree renders (`Column.tsx`). B4's axe exclusion is removed | done. Browser test: holding `GET folders`, the box has no `aria-controls`, then points at the tree (fails without the fix). B4's e2e tree wait came back for a different reason (§5) |
| B3 CR-1 | the A1/A2 specs that assumed Delete and Download were unbuilt | done, using B3's diffs |
| B3 CR-2 | `DetailBar.tsx`'s danger item uses `--menu-item-color: var(--danger)` | done; A2's axe e2e passes in both schemes |
| B3 CR-3 | `folders.remove-from-folder` outside a folder: "Only inside a folder" (code `no-folder`) | done |
| B3 CR-4 | Rolldown chunking | done (§2) |
| B2 CR-1 | Rolldown chunking | done (§2) |
| B6 CR-1 | `ZoomOutIcon` in `core/ui/icons.ts`, used by the phone chunk | done |
| B4: `app/boot/Boot.module.css` deleted | nothing references it (grep of `client/`, `e2e/`, docs) | deletion kept |
| B1 CR-1 | the editor's six icons in `core/ui/icons.ts`; `features/editor/icons.ts` re-exports core's | done |
| B1 CR-2 | `can('regenerate')` allows PDFs (plugin-api §5.14); B1's `regenerateSubject` workaround is removed | done, with a unit test (PDF: regenerate ok, edit-image `unsupported-type`) |
| B1 CR-3 | the fake regenerates PDF previews | done |
| B1 CR-4 | the fake keeps the main file's size for `applyTo: 'thumbnail'` | done |
| **Optional, listed only** | B6 CR-2 `viewport-fit=cover` and the safe-area insets; B4 CR-2 (forbidden screen names the user: a contract change); B4 CR-3 (`connectivity.ts` keeps an earlier `nextRetryAt` for non-probe failures) | not implemented (owner's call, §8) |

## 4. Cross-track items

- **Tray and toasts.**
  - The tray publishes the room it takes at the bottom of the viewport as `--mm-tray-h` on `<html>` while it
    shows. A ResizeObserver and window resize keep it current, and it is removed on hide.
  - The notifications root (`app/NotificationsHost.module.css`, in its lazy chunk) sits above that room:
    `bottom: max(md, tray + --space-2)`. It animates with `--dur-2`.
  - So toasts stack above the tray at every width: bottom-right at ≥ 600 px, full width above the full-width
    tray on a phone.
  - Browser test at 1280, 834 and 390 px. It fails without the change.
- **B4's banners on a phone.** Below 600 px only the first banner shows: offline, else update, else Author.
  - A "More notices" toggle (the count shown beside it, `aria-expanded`, `aria-controls` naming the hidden
    banners) opens the rest under it. It resets once one banner is left (fix pass).
  - The others are `display: none` until then, so the grid keeps its height.
  - Dismissing hands focus to the next banner, now the visible one (B4's `focusAfterDismiss` is unchanged).
  - Wider screens show all banners and no toggle.
  - Browser tests at 390 px and the desktop width.
- **B3's Delete as `.barAction`.** Already so: B3 built the selection bar's Delete from the same `Button` with
  `classes.barAction`. B6's WebKit phone test now checks Edit details, Download and Delete are all ≤ 36 px wide.
- **Mantine `user-select: none`.** One rule in `theme/theme.css`, unlayered so it beats Mantine's
  `@layer mantine`, with zero specificity so a module's own value wins. It sets `.mantine-Button-root`,
  `.mantine-ActionIcon-root`, `.mantine-CloseButton-root` and `.mantine-Menu-item` to `user-select: text`.
  - Removed: B2's inline style on the Upload button, its `.tray button` and `.menuItem` rules, B4's rules in
    `Screens.module.css` and `Banners.module.css`, and B1's `.bar button` and `.panel button` rules.
  - Decorative icons inside buttons keep their own `user-select: none`.
  - Browser test in `theme.browser.spec.tsx` covers all four. B2's and B4's WebKit specs still assert their
    buttons aren't `none`.
- **Rotation anchor (B6 open question 1).**
  - `scrollTopForAnchor(layout, anchor, viewportHeight?)` now clamps the anchor's offset, so its row stays
    inside the scroller's current height. `GridView`'s re-layout passes `element.clientHeight`.
  - Unit test added. Without the clamp, B6's rotation browser test fails.
  - I first dropped the shell's post-resize reveal in `useViewport.ts`. With the clamp alone, that test then
    failed once in five full client runs at load average about 15: rotating back to portrait.
  - So B6's reveal is back as a backstop, and the clamp makes it a no-op in the normal case. Cost: 0.13 kB.
  - I didn't find the remaining race. Ruled out: a stale `viewportHeightRef` (the resize observer sets it in
    the same call that triggers the re-layout).
- **B1 and B6.** Browser test (`features/editor/responsive.browser.spec.tsx`) at 834 and 390 px with the sheet
  open and the real canvas:
  - the canvas and the inspector are live, with no scrim;
  - the toolbar is inert;
  - the canvas ends where the sheet starts: 360 px on the right on a tablet, the bottom 72 dvh on a phone.
  - B6's `data-overlay` fade and inert rules work with B1's canvas.
  - The canvas still sits below the filter bar (owner question, §8).
- **B5's command contract** after B1: `npm run typecheck -w client` is clean, and
  `vitest --project browser …/command-ui/commands` passes 4 of 4.

## 5. Flakes and their causes

| Flake | Cause | Fix |
|---|---|---|
| `MoveDialog.browser.spec` "Current" lookups (B1, B4, B6) | `renderLibrary` returns once gridcells exist, but a tile reads "Loading" until its chunk's items hydrate. The dialog reads the targets' folders from the item cache when it opens, so M on an unhydrated tile shows no Current and no "From …" line. Reproduced deterministically by holding `items?ids=` | the spec's `renderLibrary` waits until no rendered tile is Loading |
| trash `inspector.browser.spec` "several items have … Delete" (1 of 10 runs) | `BatchPanel` shows Delete once a loaded target allows it; the spec read the buttons as the panel appeared | `waitFor` the list |
| system `banners.browser.spec` offline countdown (1 run) | the 1 s display tick ran between the announcement and the read ("29 s" for "30 s") | accepts the value or one tick less |
| shell rotation (1 run) | §4 | backstop kept |
| e2e `b4-system` "counts down, retries now…" (both schemes, deterministic) | after I removed B4's "wait for the folder tree" (thinking it was only the A3 CR-1 axe workaround), going offline also failed the tree request, so the banner started one back-off step later | the wait is back, with the real reason in its comment; the axe exclusion stays gone |
| `test/spikes/c1` long task 57 ms > 50 (1 run, load average about 15) | load-sensitive timing (B5 saw it too) | not changed |
| "Failed to fetch dynamically imported module" on a first browser run after `npm ci` | Vite re-optimising dependencies | none (passes on rerun) |

## 6. Gate (final, `mm/m4-int` with B1)

| Step | Result |
|---|---|
| `npm ci` | ok |
| `npm run check` | clean (709 files) |
| `npm run typecheck -w client -w server -w e2e` | clean |
| `npm run build` | ok |
| `npm run test -w server` | 40 files, 828 passed |
| `npm run test -w client` | 136 files, **1676 passed, twice in a row** (runs 9 and 10, at load average 15–18). Earlier runs failed one test each, all in §5 |
| `npm run budget -w client` | **149.83 kB** of 150; entry 69.29 of 74.10 |
| `npm run build -w plugin` | ok (1.0.0-dev.6, API 1.1) |
| `dev/run up test`, `dev/run seed small` | ok |
| `dev/run test plugin-static` | ok (no errors) |
| `dev/run test plugin-contract` | 15 files, 231 passed, 1 skipped, in each of the three installs |
| `dev/run test server-live` | 4 files, 52 passed |
| `dev/run test e2e-mock` | **208 passed** (the first run failed B4's offline test in both schemes, §5) |
| `dev/run test e2e-live` | **75 passed, 2 skipped** (A2's archive tests, as before) |
| `dev/run test version-bump` (and `--base 6cf589b`) | pass; no plugin change |
| `dev/run seed large`, `dev/run test perf` | pass (§7) |
| `dev/run down` | done, volumes kept |

## 7. Perf

Large seed: 50k attachments, 300 folders, 5000 posts. Load average about 1.3. Times in ms.

| Request | p50 | p95 | Budget (p95 ≤ 300) |
|---|---|---|---|
| plugin collection, All files | 87.0 | 92.4 | ok |
| plugin collection, Uncategorized | 44.7 | 49.1 | ok |
| plugin collection, one folder | 25.6 | 31.2 | ok |
| plugin facets, All files | 156.7 | 169.1 | ok |
| plugin facets, Uncategorized | 76.3 | 81.2 | ok |
| plugin facets, four filters | 156.2 | 167.9 | ok |
| plugin facets, Uncategorized + type + month | 75.4 | 80.4 | ok |
| plugin facets, search + filters | 276.7 | 293.4 | unbudgeted (plan §9) |
| plugin collection, search | 169.0 | 178.0 | unbudgeted |
| core media, all (100) | 207.7 | 216.7 | baseline |
| core media, search | 1329.1 | 1365.1 | baseline |
| FileBird get-folders | 80.4 | 86.2 | baseline |

These are in line with M3F's numbers (no backend change in wave B).

**50k grid flow, alone** (`e2e/mock/a1-perf.spec.ts --workers=1`, load average about 1.3):
- scrolling: **0 long tasks over 50 ms**, with real pictures and with the placeholders;
- switches: density +1 (58 ms), layout 0, Esc 0, type chip 1 (65 ms);
- **select all: 3 (max 109 ms)**. M3 measured 0 and M3F didn't record it. The flow doesn't enforce switches,
  but this looks like a regression from wave B's new selection subscribers: the Delete menu, the palette, the
  phone chrome and the Trash runtime are candidates. Not profiled here (§8).

In the full parallel e2e run, the flow reported long tasks of up to 94 ms. It only reports them there (D46).

## 8. For the orchestrator and the owner

**Integration**
1. **Budget headroom is 0.17 kB.** M5 needs room. Options, smallest UX cost first:
   - phone-only CSS into the phone chunk (about 0.2 kB; a brief tablet-looking first paint on a phone);
   - unwinding B4's `ports` (0.06 kB);
   - making the rotation backstop a lazy import (about 0.1 kB).
2. **Select all at 50k:** 3 long tasks, up to 109 ms (§7). Worth profiling before M5.
3. **The Move dialog on an unhydrated tile** shows no Current and no "From" line. Seen in tests only, but it is
   an app edge. The dialog could observe the targets' item queries instead of reading the cache once.
4. **The rotation race** behind the backstop (§4) is not understood.

**B1:** (1) Should a folder change or Back/Forward ask before discarding edits? (2) Should the canvas cover the
filter bar, as in the design? Today the shell's editor layer sits below it. (3) Should "Lost track of your save"
compare `modifiedAt` after the refetch?

**B2:**
- (2) A pre-logout hook in core, so uploads can cancel their server jobs.
- Review item (5): rows can move under a press. This is on the iPad list.

**B3:**
- (1) Delete with nothing targeted: keep the announcement, or require a target?
- (2) Should Shift+Delete in the Trash do nothing?
- (3) Peek in the Trash?

**B4:**
- (1) +348 B (the share question is moot now that the chunk is regrouped).
- (2) Should a logout clear the Author dismissal?
- (3) CR-2: name the user on the forbidden screen (a contract change).
- CR-3: optional, core.

**B5:**
- (1) A touch entry point for the palette (phone chrome).
- (2) WebKit e2e for "Upload files" from the palette, now that B2 is in.
- (3) Theme label wording.

**B6:**
- (2) The desktop breadcrumb.
- (3) Log out in More on a phone.
- CR-2: `viewport-fit=cover` and safe areas.

## 9. Commits on `mm/m4-int`

`git log --first-parent 6cf589b..mm/m4-int`. In order:

1. the five merges;
2. the chunk group;
3. the phone kit removal with B6 CR-1;
4. A3 CR-1;
5. B3 CR-1 to CR-3;
6. the theme `user-select` rule;
7. tray/toast stacking;
8. phone banners;
9. the rotation clamp;
10. the Move dialog wait;
11. the B1 merge and its CRs;
12. B1's local overrides removed;
13. the editor layout test;
14. the sheet's Backspace row;
15. the trash and banner waits;
16. the rotation backstop;
17. B4's e2e tree wait;
18. this note.

## 10. Fix pass

The fix pass covered the owner's decisions D86–D91 (plan §0), the independent review of the integration
commits, and the orchestrator's small decisions. Three helpers worked in parallel on separate files, and I
committed their work by area. The commits are listed by `git log --oneline 1c40105..mm/m4-int`.

### Owner decisions

- **D86: the editor asks before discarding.**
  - `core/url` gains `UrlStore.guard(guard)`. `navigate` and `popstate` ask the guard before the URL changes.
    A Back/Forward that is held writes the shown URL back, re-pushing the app's own detail entry, so history
    doesn't loop.
  - While a session is open, the editor registers a guard. A change of folder or item goes through its
    "Discard your edits?" prompt. Filters and sort pass without a prompt, and an unchanged session closes
    silently.
  - This covers the tree's `openFolder`, the palette's Go to folder, the breadcrumb, and Back/Forward. While
    editing, the tree itself is inert.
  - Tests: unit (7 cases in `core/url/history.spec.ts`), browser (`features/editor/urlGuard.browser.spec.tsx`),
    and mock e2e (`e2e/mock/m4-editor-guard.spec.ts`).
- **D87: the canvas covers the filter bar.**
  - The editor layer moved into `main`, over the filter bar. Fade and inert are unchanged.
  - On a tablet the canvas stopped one rail's width (48 px) short of the sheet. It now ends exactly where the
    sheet starts.
  - The layout spec runs at 1280, 1024, 834 and 390 px.
- **D88: implemented.**
  - Space peeks at a trashed item, read-only.
  - A logout clears the Author banner's dismissal.
  - Kept as they were: Delete with nothing targeted announces; Shift+Delete in the Trash asks to confirm; Log
    out sits in the phone's More menu.
  - Declined: B6 CR-2 and B4 CR-2.
- **D89: the budget is 200 kB.**
  - `bundle-budget.mjs` checks that the entry's and LegacyApp's static closures hold no `src/media-manager/`
    module.
  - Plan §9 and the D31/D82 rows are updated.
- **D90:** no palette button on touch, so nothing to build.
- **D91: the toolbar breadcrumb.**
  - Where: at 600 px and wider, always, including while the folder column is open. A tablet gets the desktop
    treatment; the phone keeps B6's compact breadcrumb.
  - Content: "All files", then the ancestors, then the current folder.
    - Ancestors are link-style buttons. They open the folder with a URL replace and go through the D86 guard.
    - The current folder is not a button and has `aria-current="page"`.
    - "All files", "Uncategorized" and "Trash" each show as a single segment.
    - A folder the tree doesn't have shows as "All files › Folder".
    - Without FileBird it shows "All files" only.
  - Long paths: collapse is decided by measured width. The top ancestors go first, behind a "…" menu; the first
    and last segments stay.
  - Markup: `nav aria-label="Folder path"` with an `<ol>`. The row is `data-mm-no-select`, and the buttons have
    `touch-action: manipulation`.
  - **To check:** the "Media" wordmark now hides below 1200 px instead of below 900, to give the path room. This
    is one CSS rule.
  - The trail model and the cached-tree hook are shared with the phone breadcrumb.
  - Tests: unit, browser, and mock and live e2e with axe in both schemes.

### Review findings and fixes

| # | Finding | Done |
|---|---|---|
| 1 | Select-all regression | Root causes, in order of cost: Edit details' availability called `cachedItem` for each of 50k targets on every store change (about 280 ms of a 480 ms profile); `items.download` used `currentItemTargets().length`; `useTargets()` copied the selection per subscriber; the batch panel sorted the ids for its key and made several full passes; the editor's `single()` built the whole target list. Fixes: `currentItemTargetsUnordered()` (O(1)), one shared `useTargets` result, an unsorted O(N) batch key, one pass in the batch panel and a deferred batch render; the editor counts via the selection size. Run alone: select-all at 50k has **0 long tasks in the median run, with the inspector open and closed**. The worst single run was 53 ms, against 3 tasks up to 109 ms before. `a1-perf.spec.ts` enforces it when the flow runs alone (D46). In a parallel run one select-all took 382 ms, at a load average over 20 from another session, so parallel runs only report it |
| 2 | Chunk plugin failed silently | The plugin first got loud errors, `path.relative` matching and CLI overrides, and the budget script got the LegacyApp guard. D89 then removed the plugin; the guards stay |
| 3 | The anchor clamp applied to every re-layout | The anchor records the viewport height at capture and clamps only when the viewport is shorter now. Unit tests for both cases. With B6's backstop removed again, rotation failed 1 of 5 full client runs, so **the backstop stays** |
| 4 | No-select regions | `data-mm-no-select` now covers the banners' toggle row, the inspector's item, batch and Trash action rows, toast buttons, and the confirm dialog's footer. Values, messages and inputs stay selectable. Browser assertions for each |
| 5 | Assertion that couldn't fail | The editor layout spec checks that the toolbar exists first |
| 6 | Nits | The banner toggle is named "More notices" (the count is `aria-hidden`), has `aria-expanded` and `aria-controls`, and resets when banners go. The `useViewport` comment is shorter |

### Small decisions implemented

- **Pre-logout hooks.** `beforeLogout(fn)` in `core/state/sessionReset.ts`. AuthGate's logout waits for the hooks
  (3 s at most; a failing hook doesn't block), while still authenticated. The upload queue's `cancelAll()`
  cancels transfers and processing jobs there.
  - Caveat: if the server then refuses the logout, the uploads were already cancelled.
- **"Lost track of your save".** The editor refetches the item. If `modifiedAt` changed, the save counts as
  saved, with Undo only if the edit is undoable. Otherwise it offers Start over. The mock gains a `lost-applied`
  fault.
- **Move to… on a tile that hasn't loaded.** The dialog follows the targets' item cache entries, so Current and
  "From …" appear once the items load.
- **WebKit e2e for the palette's Upload files.** The picker opens by Enter and by tap.

### D89 simplification pass

| Step | Initial media-manager total | Initial files (JS + CSS) |
|---|---|---|
| Before the pass, with the chunk plugin | 150.00 kB | 5 + 1 |
| Plugin removed | 154.49 kB | 17 + 2 |
| B4 ports unwound | 155.86 kB | 21 + 2 |
| B5, B1, B3 and B2 unwound | 157.08 kB | 21 + 2 |
| + the D91 breadcrumb, the shared kind icons | **157.63 kB** of 200 | 24 + 2 |

The entry chunk is 69.64 of 74.10 kB; its preload list is longer.

**Removed:**
- **The chunk plugin.** Vite's preload list for `import('./MediaManagerApp')` holds the whole static closure,
  so the files load in parallel. Several are sub-kB icon and helper chunks.
- **B4's `ports.ts` and `useCoreValue.ts`.**
- **B5:**
  - the `shared` prop;
  - the palette's copy of the folder-tree query;
  - the bare chunk-grouping import.
- **B1:**
  - the copy of the focus context (core exports `keyEventElement`);
  - the hand-written no-select attribute.
- **B3's local `plural` and Mac check.**
- **B2:**
  - `host.ts`;
  - the extension text in place of kind icons. The tray now shows kind icons from `core/ui/kindIcons.ts`,
    which the tiles and the filmstrip share too.

**Kept, with the reason:**
- **B5's themed `<kbd>`:** it is simpler than restyling Mantine's `Kbd`.
- **B1's `features/inspector/bridge` imports:** nine specs mock the inspector index wholesale.
- **B2's native `dragover` listener:** a lazily loaded adapter misses the first drag, and the native listener
  works the same in Safari. Its code comment says so.
- **B6's `matchMedia` NotificationsHost and CSS search visibility.**
- **Every lazy boundary.**

The budget script checks that the entry and the old page load no media-manager code; that check passes.

### Flakes in this pass

| Flake | Cause | Fix |
|---|---|---|
| server-live "collection … ETag and 304" (every run after a while) | Cron events in the restored snapshot become due by wall-clock time, and the site's maintenance bumps the rev between the two calls | The contract check follows a 200 that carries a newer ETag |
| e2e folders axe on the delete dialog (1 run) | A rename toast still showing under the dialog's overlay | That axe pass leaves the notifications root out |
| e2e a1-perf select-all in a parallel run (1 run) | CPU contention (load average over 20) | Enforced when the flow runs alone |
| b2-upload "the Upload button and U open the picker" | The helper saw 2 of 8 at HEAD before its changes. I couldn't reproduce it: 0 of 16 alone, 0 of 18 under load | Not changed. The gate's e2e runs use `--trace retain-on-failure` to catch it; it didn't recur |
| `test/spikes/c1` width-change long task (1 run, load average about 25) | Load | Not changed |

### Gate (fix pass)

| Step | Result |
|---|---|
| `npm run check`, typecheck (client, server, e2e), build | clean |
| `npm run test -w server` | 828 passed |
| `npm run test -w client` | **141 files, 1727 passed, three times in a row** (load average about 24) |
| `npm run budget -w client` | 157.63 kB of 200; entry 69.64 of 74.10; no media-manager module in the entry or LegacyApp closures |
| `npm run build -w plugin`, plugin-static | ok |
| plugin-contract | 231 passed, 1 skipped (×3 installs) |
| server-live | 52 passed (after the contract fix above) |
| e2e-mock | **219 passed** |
| e2e-live | **81 passed, 2 skipped** |
| version-bump `--base 6cf589b` | no plugin change |
| a1-perf alone | scrolling 0 long tasks; select-all 0 in the median run, inspector open and closed |
| perf (large seed) | pass; budgeted requests at most 167.5 ms p95 (facets, All files), search + filters 294.3 ms p95 (unbudgeted); unchanged from §7 |
| `dev/run down` | done, volumes kept |

### For the owner

- **The wordmark below 1200 px** (D91 above).
- **Initial file count: 26 files, 157.63 kB, without the plugin.** All of them load in parallel through
  modulepreload. If the request count matters (HTTP/1.1, or a slow proxy), the plugin can come back from
  `d7cc19e` and its fixes in `21cc570`: about 152 kB in about 7 files.
- **The rotation backstop's race** is still not understood; the backstop is kept.
- **Pre-logout:** a refused logout leaves uploads cancelled.
