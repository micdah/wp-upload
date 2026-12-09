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

## 11. Follow-ups

After the fix pass: an upload bug and a rotation bug from the owner's iPad review, and the findings of the
independent review of the fix pass (`1c40105..b738bff`), then the fixes from a second review of these
follow-ups (`b738bff..b80fc8f`), folded into the text below. Commits: `git log --oneline b738bff..mm/m4-int`.

### Uploads from an iPad in mock mode

On a real iPad every file dropped on the mock failed as "The upload is not valid multipart data", the mock's
answer when `request.formData()` throws.

- **First guess, disproven below: WebKit bug 319985** (Safari 26.5 and later, fixed in WebKit main in October 2026). A File
  picked or dropped from Photos or Files is backed by a disk path the network process can't read, and goes out
  as an empty body. The service worker then forwards 0 bytes (or the part headers without the bytes), which
  `formData()` can't parse. Linux WebKit has no such sandbox, so it can't be reproduced here; the new
  diagnostics confirm it on the device.
- **Our wrapper worker and MSW are not at fault.** `mock-sw.js` only bypasses navigations and other origins.
  MSW's worker forwards `await request.arrayBuffer()` and every header, and the page rebuilds the request from
  them unchanged.
- **A second WebKit gap, found by the new e2e:** WebKit's `formData()` turns a file part whose name isn't ASCII
  into an empty text field (the mock then said "No file was sent.").
- **Fixes:**
  - The app sent `new File([file], name, …)`, a blob reference without the disk path, for uploads, replace and
    the legacy uploader (`sendableFile`). Removed again: see the last two points.
  - The mock routes (upload, replace, the editor's replace) read the body once and parse it with a small
    parser of their own (`mocks/multipart.ts`, zero-copy views into the body). The browser's `formData()` runs
    only when that fails. When neither can read the body, the error names the content type, the byte count and
    both errors.
  - `?mock-uploadlog` lists every multipart request on screen (route, content type, size, how it was read,
    the files or the error). `__wpuMock.uploads()` returns the same for tests.
- **Production:** the Express route parses with multer (busboy) and keeps UTF-8 names, so the non-ASCII gap
  doesn't apply. The empty body doesn't happen there (see the last point).
- **Tests:**
  - unit tests for the parser (boundary quoting, CRLF and bare LF, binary data, raw UTF-8 and RFC 5987 names,
    several parts, every error);
  - a browser test per uploader that checked the FormData held a File built from the picked one (removed with
    `sendableFile`);
  - a WebKit e2e (`b2-upload-sw.webkit.spec.ts`) that uploads five files from disk at once (one of 8 MB, two
    with non-ASCII names) through the mock's service worker.
- **To retry on the iPad:** drop the same 5 files with `?mock-uploadlog`. If an upload still fails, its tray
  message and the log say what arrived.
- **Retried on the iPad: still 0 bytes, with `sendableFile`.** The content type and boundary arrive but the body
  doesn't, so iPad WebKit doesn't pass a FormData body into the service worker's fetch event at all. Production
  has no service worker, so the fix is mock-only: in the mock build (`VITE_MOCK`), upload and replace build the
  multipart body in memory and send it as bytes over the same XHR (`core/data/multipartSend.ts` loads
  `mocks/multipartBytes.ts` with `import()`). Production still sends FormData, and `bundle-budget.mjs` checks
  that none of the byte path reaches its build. The upload log records how each body was sent (`bytes` or
  `form`).
- **`sendableFile` removed.** Uploads from the iPad against the real local stack, from a build without it
  (`1f49753`), arrived whole. The empty body happens only through the mock's service worker, so the WebKit bug
  319985 premise didn't hold here, and the workaround went (D89: simple beats speculative). Production sends
  the picked File in its FormData; `multipartSend.browser.spec.ts` checks that no File is built from it.

### Editor: turns and flips with a crop

With a 1:1 crop on a non-square image, the dimmed outside lagged the picture during a turn and flickered.

- **Cause:** the picture turned with a 220 ms `transform` transition. The frame, the crop box and the shade's
  hole moved their boxes over 150 ms, the box in a straight line rather than around the centre.
- **Fix (FLIP):** a turn or flip lays the frame out in its new orientation at once, with the parts' own
  transitions off (`data-reorienting`, set before anything reads style). The whole frame (picture, shade and
  crop box) then animates from where it was on screen (`features/editor/reorient.ts`). Under reduced motion it's
  a short fade.
- **Quick changes keep their direction.** The start is kept as numbers (angle, flip signs, scale) and animated as
  `rotate() scale()` keyframes, which interpolate per function. A single `matrix()` (the first version) is
  interpolated the short way: a third quick turn spun backwards, and a flip mid-turn could spin and scale
  through 0. A change during an animation carries on from where the frame is (three quick rights keep turning
  clockwise; right then left, or Undo, turns back). A turn halfway through a flip snaps.
- **A new session doesn't turn.** The orientation is stored with the session's token, so Start over (or the
  panel following another item) starts without an animation.
- **Tests:** unit tests for the math (every turn and flip against the image's own transform, and the carry-on
  cases), and browser checks for crop then turn, turn then crop, flips, reduced motion, three quick rights,
  right then left, a flip mid-turn, Undo mid-turn and Start over. The picture, hole and crop box start exactly
  where they were; only the frame animates; at the end nothing is left over.

### Review findings and fixes

| # | Finding | Done |
|---|---|---|
| 2.1 | A second held navigation while "Discard your edits?" is open queued a second prompt (Back twice; palette, then Back) | One prompt at a time: what comes while it is open is held without asking (a Back still has its URL put back), and an answer for a session that has ended does nothing (token check). Browser specs for both scenarios |
| 2.2 | A held Forward left a duplicate grid entry and lost Forward | It goes back to the grid entry with a pending marker, so that popstate isn't another user navigation; Discard pushes the detail entry again. Spec updated |
| 2.3 | Held folder changes were announced and closed the drawer | `navigate()` takes `onApplied`, run when the change applies (at once, or once a held one proceeds), never for one a guard drops. The tree, the palette and the breadcrumb announce, focus and close the drawer there: nothing while held (also in detail mode, going to the folder shown), and everything after Discard |
| 2.4 | `editor.regenerate` availability walked the whole selection | The user-level verdict first; the walk stops at the first target the cache doesn't have and after 200 targets at most (then the user-level verdict; the run checks each target again); the reason is the first target's |
| 2.5 | Move to… with 50k selected | The first read is one pass over the cache (`cachedItemsById`) instead of two key hashes per target, stopping once 1,000 targets are missing; no second full read. The first 1,000 targets, cached or not, are followed, each change read with one lookup (`moveTargets.ts`, unit-tested). After a scroll through the grid, select all then M went from a 64–100 ms task to none in the median run |
| 2.6 | Select all wasn't checked in parallel runs | Parallel runs hold the median select-all and select-all-then-M runs to 1,000 ms; alone, to 50 ms |
| 2.7 | The breadcrumb never re-expanded | It measures the room the path could take (its width plus the toolbar centre's slack) and starts over from the whole path when that grows |

Also from the second review: `cleanupLibrary()` now dismisses prompts a test left open (a no-trash "Delete
permanently?" left by one folders test, depending on the fake's dates, hid the next test's Move dialog), and the
unused `confirmDiscard` and `api.replaceImage` are gone.

### Gate (follow-ups, after the second review)

| Step | Result |
|---|---|
| `npm run check`, typecheck (client, server, e2e), build | clean |
| `npm run test -w client` | 145 files, 1772 passed, twice in a row. One earlier run failed once in `banners.browser.spec.tsx` ("names every collapsed banner"): a full-item request from the test before it reached MSW after its handlers were reset. It fails 1 in 8 runs of that file without these changes too; not fixed |
| `npm run budget -w client` | 158.43 kB of 200; entry 69.69 of 74.10; no mock code in `client/dist` |
| e2e-mock | **220 passed** (the parallel select-all and Move checks included) |
| e2e-live | **81 passed, 2 skipped** |
| a1-perf alone | scrolling 0 long tasks; select all 0 in every run, inspector open and closed; select all then M 0 in the median run (two runs of five at 53 and 57 ms) |
| `dev/run down` | done, volumes kept |

## 12. Upload fixes merged

Commits: `git log --oneline 0b8f088..mm/m4-int`.

### Merges

`mm/m4-upload-mock` (the mock build sends multipart uploads as bytes, `sendableFile` removed again), then
`mm/m4-upload-resume` (D92: finishing uploads whose sub-sizes outlast PHP's time limit, through the
`X-WP-Upload-Attachment-ID` header, else an exact upload token, else failing; `wp_upload_unfinished`;
plugin 1.0.0-dev.7, API 1.2, `minMinor` 2). Both `--no-ff`, with no conflicts. Plan §0 lists D86–D92 in order
and says "D12–D92".

### Review of the D92 rework (`24f2a02`)

| # | Finding | Done |
|---|---|---|
| 1 | The "deliberate JSON error without the header means nothing was created" skip was wrong: meta, REST fields, terms or a hook's `wp_die()` can fail between the insert and the header | Dropped. The token is looked up whenever the header is missing after a 5xx or no answer. server-api.md §7.15 and D92 updated |
| 2 | A lookup that couldn't answer (5xx, no answer, cancel) threw the token away, so a retry uploaded a duplicate | The token is remembered with the file's name, size and SHA-256. A retry looks it up before uploading: its item is finished; none, or one in the Trash, means a fresh upload; while WordPress still can't say, the retry fails without uploading |
| 3 | A remembered item trashed since was post-processed (core redoes a trashed item's sub-sizes) | A retry reads `GET /wp/v2/media/<id>?context=edit&_fields=id,status` first; `trash`, 404 and 410 mean a fresh upload without post-process. A lookup answering `status: trash` is never post-processed either |
| 4 | Security: the token showed in every view-context media response, anonymous ones included, and any uploader could copy a victim's token onto their own older item, which the lookup (`ORDER BY ID ASC`) then returned | The meta's schema is `context: ['edit']`. The lookup finds only the current user's own items (the uploader is the one who looks up), keeps the `edit_post` check, and answers 409 `wpu_upload_token_conflict` when several carry the token (never a guess; the server treats it as not found). Contract tests: the token is absent anonymously and in the view context; an Author finds their own upload; another user's item with a copied token is never returned; two items with one token answer 409 |
| 5 | The invalid-token contract test left an item behind | It finds and deletes it. plugin-api.md §5.22 says an invalid token is refused with 400 but the item is still created (core checks meta after `wp_insert_attachment()`) |
| 6 | Old upload page: a post-process 403 marked the WordPress connection broken | Only a 401, or a 403 on the create itself, does. Tests for both |
| 7 | Nits | `bootstrapPluginOutdated` mirrors the requirement (installed API 1.1 without `upload-token`, required `{1, 2}`, bundled API 1.2); unit tests for a lookup answering 403, 409 and `status: trash`; the plugin "PHP dies" contract test uses a 2 s limit, and still reproduces the kill |

The plugin stays at 1.0.0-dev.7: version-bump passes against `feature/media-manager` and against `0b8f088`.

Not changed (for the orchestrator; closed in §13): a 4xx after the insert (for example `handle_terms` answering 400) still fails
without a lookup, so a retry would make a second item. A job cancelled *during the create* doesn't remember its
token either; only a cancel during the lookup does.

### The "U opens the picker" flake

- **Cause: Playwright, not the app.** Playwright intercepts file choosers only while a `filechooser` listener
  exists, and it turns that on and off with a fire-and-forget `updateSubscription`. So every
  `waitForEvent('filechooser')` re-enabled interception (the first pick's wait had disabled it again).
  `keyboard.press('u')` is a single message and could reach the page before Chromium applied it. Headless
  Chromium then cancels the un-intercepted chooser, and the wait timed out after 30 s. The Upload button
  survived because a click's locator and actionability round trips give it time.
- **Why it hid:** tracing adds work before every action. Every earlier repro attempt and gate run used
  `--trace retain-on-failure`, which always passed (0 of 16, 0 of 18, and here 0 of 60 and 0 of 168 under
  load).
- **How it was found:** without tracing, under load, it failed at least 30 of 100 runs. A diagnostic spec showed
  the app doing everything right:
  - a trusted `u` keydown, with focus on the gridcell;
  - `navigator.userActivation.isActive` true;
  - `input.click()` called synchronously in the handler;
  - then the input's `cancel` event 1–10 ms later, and no `filechooser`.
  The candidates in the brief were ruled out: focus, keymap layer, user activation, the lazy chunk.
- **Fix (test only):** the shared fixtures add one `filechooser` listener for the whole test, before the first
  navigation (`e2e/support/fixtures.ts`). Interception then stays on, and `pickFiles` no longer toggles it.
- **Proof:** without tracing, at load average 15–28:
  - the test passed 100 of 100 (`--repeat-each 50`, 10 workers), against 30+ failures before;
  - every spec that uses the picker passed 115 of 115 (`--repeat-each 5`): `b2-upload`, `b2-upload-bytes`,
    `b2-upload-sw.webkit`, `b2-touch.webkit` and `b5-touch.webkit`.

### `banners.browser.spec` "names every collapsed banner" (§11's known flake)

It failed 3 of 4 full client runs here. The test before it ends with a dismissal that sends focus to the first
tile. The inspector then requests that tile's full item about 50 ms later, after the test's last assertion.
Under load the request reached MSW after the handlers reset, and failed the next test as unhandled. The test
now waits for that request. It then passed 8 of 8 alone, and the full client suite twice in a row.

### Gate (`mm/m4-int` at `a252e74`, no tracing)

| Step | Result |
|---|---|
| `npm ci` | lockfile unchanged from `0b8f088`; not run |
| `npm run check` | clean (737 files) |
| `npm run typecheck -w client -w server -w e2e` (and `-w plugin`) | clean |
| `npm run build` | ok |
| `npm run test -w server` | 41 files, 878 passed |
| `npm run test -w client` | **146 files, 1784 passed, twice in a row.** Earlier runs failed the banners test above (fixed), and once the `test/spikes/c1` width-change test (load, as in §10) |
| `npm run budget -w client` | initial media manager 158.42 kB of 200; entry 69.69 of 74.10 |
| `npm run build -w plugin` | 1.0.0-dev.7, API 1.2, 14 features |
| `dev/run up test`, `dev/run seed small` | ok |
| plugin-static | PHPStan: no errors |
| plugin-contract | 16 files, 239 passed, 1 skipped, in each of the three installs |
| server-live | 5 files, 54 passed |
| e2e-mock | **222 passed** |
| e2e-live | **81 passed, 2 skipped** |
| version-bump | passes (default base; `--base 0b8f088`: dev.6 → dev.7) |
| `dev/run seed large`, perf | pass. Budgeted p95 at most 170.7 ms (facets, four filters) against 300; search + filters 292.5 ms (unbudgeted); core media search 1356 ms (baseline) |
| `dev/run down` | done, volumes kept |

## 13. Feel-review fixes

The owner's feel review of `mm/m4-int` (at `06dbc76`) gave two decisions (D93, D94, plan §0) and six fixes.
Four helpers did the work in parallel on exclusive files; the orchestrator applied the cross-cutting
changes (the `shared/` warning field, the tray line, the icon in `core/ui/icons.ts`), the docs and the gate.
Commits: `git log --oneline 06dbc76..mm/m4-int`.

### D93: consistent delete keys and a Trash confirm

- `items.delete` takes `{ permanent?, ids? }` instead of `{ fromLibrary?, ids? }`. Plain `Delete`/`Backspace`
  is Move to Trash after a small confirm ("Move “title” to Trash?" / "Move N items to Trash?", the restore
  window from `site.trash.days`, D33's hidden and D9's skipped lines, no type-to-confirm). It is undoable,
  so focus starts on Move to Trash and the button isn't red (`tone: 'danger'` would focus Cancel); the toast
  keeps its Undo. `Shift+Delete`/`Shift+Backspace` delete permanently with the rich confirm, with the Trash
  on or off; in the Trash view and on trashed targets with the "removed from the server" wording.
  `deleteModeFor()` no longer looks at the folder.
- **The bug:** `Shift+Delete` was `{ fromLibrary: true }`, which meant "to the Trash when it's on". Tested
  now in grid, detail (stage item while something else is selected) and the Trash view, for both keys.
- **Trash off, or targets already trashed:** the key deletes nothing and toasts "Trash is off — use
  Shift+Delete to delete permanently" / "Already in the Trash — use Shift+Delete to delete permanently".
  *Deviation:* the command stays *available* to the keymap, because `core/keymap/dispatch.ts` does nothing
  at all for an unavailable command, so the key couldn't say why (the "a press always explains itself"
  pattern of folders.md §9 and D88). It is available only when Shift+Delete is (`can('delete')`), so offline
  or without the rights the key stays silent like Shift+Delete, and before bootstrap no refusal applies
  ("Still loading"). The palette uses `offeredDeleteAvailability()`, which reports it unavailable with the
  refusal, or with `can()`'s reason when that denies. The selection bar's Delete button and detail's More
  menu pick Delete permanently in the Trash view even before the stage item has loaded. Making it truly
  unavailable would need the dispatcher to toast an unavailable binding's reason (a core-wide change, not
  done).
- **Remove from folder** has no key. The Delete button's menu in a folder lists Move to Trash (⌫/Del), or
  Delete permanently… (⇧⌫/Shift+Del) with the Trash off, then Remove from “Folder” without a hint. Detail's
  More menu gains Remove from “Folder” inside a folder (stage item, D73; `folders.remove-from-folder` takes
  `{ ids? }`). There is no item right-click menu in the app, so nothing else changed. The palette lists Move
  to Trash and Delete permanently… with a target, and Remove from folder in a folder.
- The `?` sheet's Files rows read "Move to Trash: Del or ⌫" and "Delete permanently…: Shift+Del or ⇧⌫" (the
  `Backspace` aliases still mirror core's Delete rows). system.md §2, §4, §6, §7 and interaction-spec §8
  are amended.
- `e2e/support/folders.ts`: removing from a folder goes through the inspector's Delete menu now, and
  `createFolder` waits for the new row to take focus. That fixed a live race the change exposed: the row
  took focus after the next tile click, so `M` opened the folder's Move dialog.

### D94: the plugin update icon

- `features/system/update/UpdateButton.tsx`, in `shell/Toolbar.tsx` before the account menu at 600 px and
  wider (`registerToolbarItem`'s slots all come before the panel toggles). Only `plugin.state ===
  'update-available'` shows it. Tooltip and `aria-label` "Plugin update available"; Mantine's Popover gives
  `aria-haspopup="dialog"`, `aria-expanded` and `aria-controls` (the Tooltip wraps `Popover.Target` from the
  outside, or the button loses them).
- The popover is a `role=dialog` named by its `h2`; only its header is `data-mm-no-select`, the body text
  stays selectable and scrolls on its own. The dropdown is `data-mm-local-keys`, so app shortcuts
  (Backspace, arrows, `?`, `U`, …) don't act on the grid underneath; it closes on Esc itself (Mantine's own
  Esc would also refocus the icon after an outside click), and a key layer takes Esc while focus is on the
  icon. Focus returns to the icon; the Close button takes focus on open, because the lazy content
  suspends once and Mantine's focus trap would otherwise land on the empty dropdown.
- The content reuses B4's pieces: the banner's sentence and the install note became `UpdateSummary` and
  `UpdateSteps` (`shared/Update.tsx`), used by the banner, the outdated screen and the popover, plus
  `Changelog` and `PluginDownload`. `UpdatePanel` and the phone's `UpdateDialog` live in B4's existing lazy
  `ui` chunk (fetched at start for the hairline anyway), so no new chunk.
- Phone: the More menu's first entry "Plugin update available…" opens a Mantine `Modal` with the same
  content; Esc or Close returns focus to More.
- **Bundle:** +0.96 kB on the initial media-manager chunk, about 0.43 kB of it the button; the rest is
  Rolldown splitting Mantine's `Popover`, `Tooltip` and `FocusTrap` into their own small initial chunks. Left
  as is (D89). The `ui` chunk grew 6.40 → 6.80 kB JS, 1.88 → 2.04 kB CSS.

### Fixes

| # | Fix | Cause and change |
|---|---|---|
| 1 | Image editor: Reset changes | It was `variant='subtle' color='gray'`, bare grey text with almost no hover. Now `variant='default'` like the panel's other buttons: a surface, border, hover and Mantine's focus ring; disabled uses the theme's disabled colours |
| 2 | Regenerate many | `regenerateSummary()` (`features/editor/wording.ts`, unit-tested): "Thumbnails regenerated for 5 images (38 sizes)", "…for 4 of 5 images (38 sizes) · 1 failed (reason)", plus skipped, unknown and stopped tails, and "No thumbnails regenerated · …". The app's ` · ` separator, not `;`. Success when all worked, warning when partial or only skipped, error when none. One image keeps "(X sizes)" |
| 3 | Mock: edits on uploaded images | The fake's edit, undo and restore jobs changed only `width`/`height`; seed images are drawn per size, but an uploaded item's `mock-media` route served its original blob. `mocks/fake/render.ts` now draws rotate, flips, crop and scale into the bytes (`createImageBitmap` + `OffscreenCanvas`; unchanged in Node or when undecodable), with `blobBeforeEdit` and `pristineBlob` for Undo and Restore original; `variant=original` serves the untouched upload (§7.16). A thumbnail-only edit keeps the file's bytes, so it doesn't show in the mock |
| 4 | Mock: downloads | Chromium hands a click on `<a download>` to its download manager, which fetches past the service worker, so `plugin/download` reached the dev server (`mock_worker_bypassed`; `download.html` in the static mock build). Hidden-frame and plain-link navigations already went through the worker. `mocks/downloads.ts` answers plain left-clicks on same-origin backend links in the page: it fetches through MSW and saves a `blob:` link named from `Content-Disposition`, or navigates to the URL when the mock answers with an error. Covers the plugin zip everywhere (onboarding, plugin-state screen, banner, the D94 icon) and the detail bar's and stage's links. Mock build only |
| 5 | Shortcut sheet | A hard `max-height: min(820px, 100dvh - 48px)`: at 1920×1200 the body was 697 px for 861 px of content. Now Mantine's own max-height with `yOffset={24}`, so it's as tall as its content up to the viewport less 48 px, and only the body scrolls. Phone full screen unchanged |
| 6a | Upload: 4xx after the insert | `createAttachment` now looks for the item after any failed create except a cancel: the `X-WP-Upload-Attachment-ID` header, else the token lookup. Not found, or trashed: the create's own error, unchanged (401 stays `wp_auth_failed`; failures before the insert cost one 404 lookup). Found: finished (post-process, folder, read-back) whatever the status, because the lookup returns only this user's item with this exact token. A 4xx also adds a `warning` ("WordPress saved the file but then refused part of the upload (HTTP 400: …). Some of its details may be missing."), since whatever failed after the insert wasn't applied; a 5xx or no answer gets none (post-process repairs that). `UploadJobResult.warning?: string` (shared types and schema, optional), shown after the size in the tray's success line and in yellow on the old page. server-api.md §7.15 |
| 6b | Upload: cancel during the create | The token is remembered with the file's name, size and SHA-256 when the create fails after an abort, so a re-upload looks it up first, as after an unanswered lookup |

Not changed: a re-upload whose lookup runs before WordPress has inserted the cancelled item finds nothing
and uploads afresh (unavoidable without waiting); a real 4xx after the insert can't be produced live
without a dev hook, so the live test turns a completed create's answer into a 400 without the header.

### Tests

- D93: model mode table, refusals and key hints; the trash confirm (title, restore line, focus, Esc, Enter,
  hidden line, no typing at 25); folder, detail and Trash-view keys in browser specs; the Delete menu with
  the Trash on and off; detail's More menu; the palette; `keymap.spec` args. `delete.browser` was rewritten
  (its Trash-view case moved into `trashView.browser`, the D81 alias test folded into the new ones);
  e2e mock `b3.spec` checks the menus and runs axe on the menu and the trash confirm in both schemes, and
  its old "Delete in a folder removes" test merged into the menu test; the shared `support/b3.ts` flows
  (mock and live) go through the confirm and the refusal.
- D94: `updateIcon.browser.spec.tsx` (4, including keys inside the popover) and
  `e2e/mock/m4-feel-update-icon.spec.ts` (5: axe on the popover and the phone's More entry and dialog in
  both schemes, the icon after a dismissed banner, the toolbar fits at 834 px; the behaviour stays in the
  browser spec). The banner is lazy and the
  icon isn't, so the browser spec waits for the banner (it failed once on that race here).
- Fixes: `sheetLayout.browser.spec.tsx` (3; 1 px tolerances, and the viewport grows if the content ever
  outgrows 1200 px); the Reset changes state and its focus in `editor.browser.spec`;
  `wording.spec.ts`; `render.browser.spec.ts` (real pixels), fake `library.spec` (edits, undo, restore,
  both download variants, Node keeps bytes); `downloads.spec.ts`; e2e `m4-feel-downloads` in Chromium and
  WebKit (shared flows in `m4-feel-downloads-flows.ts`) and `m4-feel-edit-upload` (upload a red|blue PNG,
  rotate, check tile pixels and peek, Undo, Restore original); server `uploadResume.spec` (4xx by token and
  by header, 413/401 rethrown, cancel during the create both ways), `upload.spec` (a 400 after the insert
  succeeds with `result.warning`; a re-upload after a cancel finishes without a second create),
  `wpUpload.spec`, a live `upload.live.spec` case; the tray warning in `upload/states.browser.spec`; the old
  page's `FileQueueItem.browser.spec.tsx`.

### Gate (`mm/m4-int` at `56153a3`, run once)

Wall times from one sequential run on the reference machine (second resolution), for the test-speed task.

| Step | Result | Wall time |
|---|---|---|
| `npm ci` | lockfile unchanged; not run | |
| `npm run check` | clean (756 files) | < 1 s |
| `npm run typecheck -w client -w server -w e2e` | clean | 2 s |
| `npm run build` | ok | 3 s |
| `npm run test -w server` | 41 files, 884 passed | 2 s |
| `npm run test -w client` | 152 files, 1817 passed | 56 s |
| `npm run budget -w client` | initial media manager 160.55 kB of 200; entry 69.71 of 74.10 | 1 s |
| `npm run build -w plugin` | 1.0.0-dev.7, API 1.2, 14 features | 1 s |
| `dev/run up test` | ok | 33 s |
| `dev/run seed small` | ok | 85 s |
| plugin-static | PHPStan: no errors | 20 s |
| plugin-contract | not run: `plugin/**` unchanged since `06dbc76` | |
| server-live | 5 files, 55 passed | 82 s |
| e2e-mock | **233 passed** | 193 s (tests 3.1 min) |
| e2e-live | **81 passed, 2 skipped** | 376 s (tests 6.0 min) |
| version-bump | passes (no plugin change) | 3 s |
| `dev/run down` | done, volumes kept | 11 s |

No test failed or was retried in the gate. During the pass, one browser test failed once on a real race
(the D94 spec read the lazy banner synchronously) and was fixed; one live race in `support/folders.ts` was
root-caused and fixed (above). Perf was skipped: no performance-relevant code changed.

### For the owner

- **D93**, iPad with the Magic Keyboard: in a folder, `Backspace` opens "Move … to Trash?" with focus on
  Move to Trash (`Enter` trashes, Undo in the toast, `Esc` cancels); `Shift+Backspace` opens the
  permanent-delete confirm with the Trash on; in the Trash view `Backspace` explains and `Shift+Backspace`
  deletes; in detail with other items selected, both keys name the item on stage; the selection bar's and
  detail's More menus in a folder (Move to Trash ⌫, Remove from “…”); the `?` sheet's Files rows; with the
  Trash off (`?mock-scenario=normal`), `Backspace` explains and the palette offers only Delete permanently….
  Is the not-red Move to Trash button right?
- **D94:** `./?view=library&mock-scenario=plugin-update-available`: the icon next to the account menu, its
  tooltip, the popover (selectable text, its own scroll, Esc), Download; dismiss the banner and the icon
  stays; in portrait or a narrow Split View, the More menu's entry and dialog; `mock-scenario=author` and
  `offline` show no icon.
- **Editor:** Reset changes in both themes; Regenerate on several images (the sizes total); upload a photo,
  rotate or crop it, save: tile, peek and detail show it; Undo and Restore original.
- **Downloads in the mock:** Download plugin on `no-plugin`, `plugin-outdated` and the update banner/icon;
  detail's Download and the inspector's Download, in Safari.
- **Sheet:** `?` in landscape is as tall as its content.
- **Reset changes** (owner's review) now puts focus on the crop box, by click and by keyboard, instead of
  dropping it to the page.

### Review fixes

An independent review of `06dbc76..a09a433` found five things, all fixed (targeted tests only, as another
agent was timing the suites):

| # | Finding | Fix |
|---|---|---|
| 1 | App shortcuts acted under the open update popover (a `role=dialog` without `aria-modal` or local keys): Backspace opened the trash confirm, arrows moved the grid | `data-mm-local-keys` on the dropdown, which handles its own Esc; the key layer stays for Esc on the icon. Browser test: Backspace, Delete, Shift+Delete, arrows, `?`, `U` inside change nothing |
| 2 | The plain-Delete refusal hid the real reason: offline it said "use Shift+Delete" though that couldn't run; before bootstrap it said "Trash is off" | The command is available only when `can('delete')` is; the refusal is skipped without `site`; `deleteTargets` checks `guard('delete')` first; `offeredDeleteAvailability()` gives `can()`'s reason when it denies. Browser test |
| 3 | In detail in the Trash view, the More menu offered "Move to Trash" until the stage item loaded | DetailBar and DeleteButton treat the Trash view as trashed. Browser test with the item request held |
| 4 | The D94 e2e duplicated the browser spec; the sheet test's `toBeCloseTo(x, 0)` fails at .5 px and its first test assumed the content fits 1200 − 48 px | The e2e keeps only axe, the dismissed banner and the 834 px fit; the sheet test uses a 1 px tolerance and grows the viewport from the content's size |
| 5 | (Owner) Reset changes dropped focus to the page | Focus goes to the crop box. Browser test by click and by keyboard |
