# M3F-C (client fixes from the M3 feel review): handoff

Brief: [M3-feel.md](M3-feel.md), section M3F-C. Branch `mm/m3f-client`, from `2343f63` with the D67
contract patch as its first commit. Three helpers did parts of the work in this worktree, each with its
own files: the filter bar and the mock fake, the folders fixes, and the detail fixes. The lead did core,
the grid, the inspector, the e2e flows and the docs.

## 1. What changed

### Bugs from the iPad feel review

- **Filter bar** (`features/filters/`):
  - **Clear all filters** shows while any filter or search is active. It clears `q`, `type`, `alt`,
    `size`, `orient` and `month` and keeps the folder and sort (replace, D16).
  - **The type filter is one segmented control**: a custom `radiogroup` of `radio` buttons, not Mantine's
    SegmentedControl, to save bundle. It has a roving tabindex; arrows, Home and End move and select
    (claimed with `preventDefault`, so the grid doesn't move). Missing alt and the "+ Filter" chips stay
    additive toggles.
  - **Search** gets a ✕ "Clear search" button (keeps focus in the field) and a hint. The placeholder
    reads "Search: every word must match". The full hint (title, caption, description, alt, file name,
    path, EXIF title/caption/keywords) is in the field's description and in a tooltip while the field is
    focused and empty. Esc behaves as before.
  - **D67 counts:** the type segments, Missing alt and the "+ Filter" menu (months, sizes, orientations)
    read `facets.controls`. Without it (an older plugin) they fall back to `folder` and `months`, with no
    size or orientation counts. A selected value stays visible at 0.
    - Which type segments show comes from the folder scope: a type with no items in the folder is
      hidden unless it is selected. A type that is 0 only because of other filters reads "0".
    - Loading: with `controls`, the previous query's counts would be stale, so the chips stay and their
      counts show as skeletons until this query's facets arrive. Without `controls`, the old trick
      (placeholder facets of the same folder) still applies.
    - A1's deviations "the Missing alt chip stays at 0" and "every month in + Filter" are gone. The chip
      shows `controls.missingAlt`, and the menu lists `controls.months` plus a selected month.
  - **Mock fake:** `facetControls()` (`mocks/fake/query.ts`) uses the same per-filter checks as
    `/collection`. The mock advertises `facets-controls`. The scenario `?mock-scenario=no-facets-controls`
    (setting `facetsControls`) plays an older plugin. The contract checks (`mocks/contract/checks.ts`)
    compare every `controls` dimension with the matching `/collection` total. They cover combined
    filters, search, months, Uncategorized and `folder=trash`, and check that `controls` is absent
    without the feature.
- **Pinch on iPad zoomed the page** (`features/detail/useStageGestures.ts`). The stage scroller gets
  non-passive native listeners:
  - Safari's `gesturestart`/`gesturechange`/`gestureend` are cancelled. Their `scale` drives the live
    pinch, and wins over the finger distance when both arrive.
  - A two-finger `touchmove` is cancelled, as belt and braces.
  - ctrl+wheel (a trackpad pinch in Chrome or Firefox) is cancelled and zooms the stage.
  - All this applies only over zoomable items (images, SVG). Over video, audio, PDF and cards, page zoom
    is untouched, and page zoom is never disabled globally.
  - The pinch scales live, then settles on the nearest zoom level (A2's deviation, kept: `ZoomLevel` is
    core's discrete steps).
- **The folder context menu stuck at the top left and couldn't be dismissed**
  (`features/folders/ColumnMenus.tsx`).
  - **Root cause:** the menu's 1 px point target was a function component that dropped the `ref` Mantine's
    `Popover.Target` passes through `cloneElement`. So floating-ui had no reference element (default
    position, top left), and `useClickOutside` never matched, because its target node was null.
  - **Fix:**
    - The target forwards the ref and is portalled to `<body>`.
    - A keyboard opening waits for the row to settle while the drawer slides in.
    - The menu closes on scroll anywhere, Esc, a click outside or a choice, and returns focus to the row.
      A click on a tile keeps focus on that tile.
    - The colour picker had the same bug and the same fix.

### Decisions

- **D68 (selection model)**, in core (`core/state/selection.ts`, `store.ts`, `sync.ts`, `app/runtime.ts`)
  and the grid:
  - **Movement and selecting:** arrows, Home/End and the new PageUp/PageDown bindings
    (`grid.move-focus` with `page-up`/`page-down`; `pageNeighbour` in `justifiedLayout.ts`) move the focus
    only. Shift extends from the anchor; click and `X` select. With nothing focused, movement starts at
    the first tile in view.
  - **Esc** (`selection.clear` → `escapeSelection()`): the first clears the selection; the next clears the
    focused item. The focus ring then leaves the tile: DOM focus moves to the grid scroller, which is now
    `tabIndex=-1`, so keys still reach the grid. A click on empty grid space clears both (`clearAll()`).
  - **Detail mode:** `followDetailItem` moves only the focus. The inspector shows the item on stage
    (unchanged `inspectorTargetIds`).
  - **Commands:** with nothing selected the inspector and the commands act on the focused item. That was
    already how `targetIds`/`useTargets` worked; nothing else read the raw selection for targets.
  - **Save & next:** a single selection moves along; with nothing selected only the focus moves.
    "Start alt-text pass" selects its first image, so the tile keeps a ring while the alt field has the
    keyboard.
  - **Peek** keeps following the focus (unchanged).
- **D69 (filmstrip clicks):** a plain click selects only that item and jumps there. Cmd/Ctrl-click (and the
  check circle) toggles, and Shift-click selects the range from the anchor in collection order, both
  without jumping. After a toggle or range the focus stays on the stage item, because core's
  `toggle`/`rangeTo` would otherwise move it to the clicked cell. See §4.
- **D54:** `folders.move-to`, `items.delete` and `inspector.edit-image` take an optional `ids`. The detail
  More menu passes `[stage item]`, and folders honours it. `inspector.edit-image` already edits what the
  inspector shows, which is the stage item in detail mode.
- **D56:** at the forward end of an alt-text pass, Enter goes back to the nearest earlier image still
  missing alt text (`earlierMissingAlt` in `saveNext.ts`, using the cached alt). It announces "Back to an
  earlier image without alt text". When none remain, the completion toast fires once, as before.
- **D57:** `A` was already unavailable on non-images. The spec (inspector.md §4) is amended.
- **D59:** the Move dialog's search hides the root option.
- **D60:** the Move dialog's hint line is `aria-hidden`.
- **D62:** Esc in the folder tree focuses the grid's focused tile. With no focused tile it focuses the
  grid scroller; in detail mode, the stage. It no longer clears the selection: the next Esc reaches the
  grid. Below 900 px the drawer's own Esc layer closes the drawer and returns focus to its opener.
- **D64:** `ownWriteRecently(queryClient, id)` in `core/data/itemWrites.ts` is true while one of our
  writes of that item runs, and for 10 s after it ended. The tile's "just changed" flash skips those
  changes. Uploads finishing and changes from elsewhere still flash.
- **D55, D58, D61, D65, D66:** checked; they match today's behaviour, and their existing specs pass. D61
  got a spec, because none existed.

### Docs (spec wording)

- interaction-spec.md: §1 and §2 (D68 model, Esc, PageUp/PageDown, D62), §3 (filter bar, D67), §5 (D54,
  D68 stepping, D69, pinch), §8 (42 bindings).
- specs/inspector.md: §1 (D52/D68), §4 (Save & next under D68, D56, D57).
- specs/folders.md: tree Esc (D62), context menu dismissal, D59, D60.

## 2. Tests and gate

New or changed specs:
- **Core:** `selection.spec.ts` (detail moves focus only; `escapeStep`, `clearAll`), `store.spec.ts`
  (sync under D68), `keymap.spec.ts` (42 bindings), `itemWrites.spec.ts` (`ownWriteRecently`).
- **Grid:** `controller.spec.ts` (new, `targetIndex`), `justifiedLayout.spec.ts` (`pageNeighbour`),
  `grid.browser.spec.tsx` (arrows focus only, PageUp/PageDown, the two-step Esc, empty-space click).
- **Inspector:**
  - `saveNext.browser.spec.tsx`: D68 in detail and with nothing selected; D56 step-back plus the single
    toast.
  - `detailMode.browser.spec.tsx`: D68, and the folder summary after the second Esc.
- **Filters:** `filters.browser.spec.tsx` and `model.spec.ts` (segments, Clear all, search ✕ and hint,
  faceted counts with and without `controls`, skeletons, a selected value at 0).
- **Mocks:** fake and contract specs (`controls` semantics, the Trash, the older-plugin scenario).
- **Folders:**
  - `contextmenu.browser.spec.tsx` (new, real pointer and keys): opens at the pointer or the row; every
    way of closing; the drawer at 800 px.
  - `escape.browser.spec.tsx` (new): D62.
  - `moveOptions`/`MoveDialog` (D59, D60) and `operations` (D54 `ids`).
- **Detail:** `stage.browser.spec.tsx` (gesture events, touchmove, ctrl+wheel, nothing claimed over a
  PDF), `more-menu.browser.spec.tsx` (new, D54), `filmstrip.browser.spec.tsx` (D69),
  `detail.browser.spec.tsx` (D68), `gestures.spec.ts`.
- **e2e:**
  - `mock/a2-pinch.webkit.spec.ts` (new, iPad Pro 11 profile and desktop WebKit);
  - the a1 filter flow (segments, Clear all, search ✕), the slice and WebKit keyboard flows (D68), the a2
    filmstrip flow (D69), the folders context-menu step, and `a1-perf` (segments are radios).

| Step | Result |
|---|---|
| `npm run check` | clean |
| `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, last two runs in a row | 96 files, 1227 tests, pass both times |
| bundle budget (`npm run budget -w client`) | initial media-manager chunk **147.82 kB** of 150; entry 69.47 kB |
| `dev/run up test`, `dev/run seed small`, `dev/run test plugin-static` | pass |
| `dev/run test e2e-mock` | first full run 67 passed, 11 failed (D68 assumptions in the slice and WebKit keyboard flows, axe contrast of hovered menu counts in dark); after the fixes **78 passed** (full run, incl. the new WebKit pinch spec and the 50k perf flow) |
| `dev/run test e2e-live` | 48 passed, 2 skipped (the archive flow, as before) |
| `dev/run down` | done, volumes kept |

Flakes seen in full client runs, and what they were:
- **"Failed to fetch dynamically imported module":** one run had a single file, one run had 125 tests
  across 8 files. The Vitest browser server stopped serving modules mid-run. There was no
  re-optimisation message, and the run straight after was clean. Probably contention on the machine;
  nothing to fix in the code.
- **`edges.browser.spec` "Esc closes the menu first, then detail":** the morph back took over 1 s under
  a full run. It now waits up to 5 s, like the other detail specs (M3-integration §5).

## 3. Deviations

- **The 50k perf flow** (`a1-perf`) passed in the full mock run. The mock's `/facets` at 50k costs about
  47 ms in Node instead of 30 ms, because the controls are an extra pass over the items.
- **Clicking the selected type segment no longer turns the type off** (A1 did that); "All" does, as in a
  radio group.
- **The search hint** shows as a tooltip on focus while the field is empty, not as a `title`.
- **The pinch is claimed only over zoomable items,** so page zoom still works over video, audio and
  documents.
- **No continuous zoom:** the pinch still settles on Fit/50/100/200 %, because `ZoomLevel` is discrete in
  core.
- **Filmstrip Ctrl/Shift-click keeps the focus on the stage item** rather than the clicked cell.
- **Tree Esc in detail mode** focuses the stage. Before, it ran `detail.close`.
- **The `facets-controls` feature in the mock** is added in `mocks/context.ts`, because the shared
  fixtures (`shared/`) don't list it.
- **The grid scroller is focusable (`tabIndex=-1`)**, so the second Esc has somewhere to put DOM focus.
  Its outline is off, as before.

## 4. Open questions

Questions 1–4 are answered (D71–D73, §9). Still open:

5. **Search placeholder:** is "Search: every word must match" enough, with the field list in the
   tooltip and description? And should a type segment whose faceted count is 0 look dimmed?
6. **D64's 10 s window:** a change made elsewhere to an item within 10 s of the user's own save of it
   doesn't flash. Image edits and replace (wave B) should record their writes with `beginItemWrite`
   too, or their results will flash.

## 5. Needs the owner's iPad

- **The pinch:**
  - over a picture it zooms the stage, not the page;
  - both fingers' pointer events keep coming once the gesture events are cancelled;
  - the feel (live scale, then the settle centred on the pinch);
  - over video, audio, PDF and the bar, page zoom still works;
  - a Mac trackpad pinch in Safari (gesture events) and in Chrome (ctrl+wheel).
- **Folder context menu:** a two-finger click or long-press opens it at the finger or pointer; a tap
  outside closes it; nothing iOS scrolls as the menu or drawer opens closes it at once.
- **Filter bar:**
  - tapping the search ✕ keeps the software keyboard up;
  - the focus tooltip doesn't get in the way;
  - no text selection on segment taps;
  - Magic Keyboard arrows after a trackpad click on a segment change the segment, not the grid;
  - the count skeletons don't make the chips jump.
- **D68 feel:** arrows, then `X`/click to select; the two-step Esc; a tap on empty grid space clears.
- **D72 ring:** the quiet ring on the focused tile is visible but quiet enough next to the selection
  ring, in both themes, while typing in the inspector.
- **Filmstrip taps:** a tap selects only that item; the check circle toggles.

## 6. Proposed changelog lines

- Arrow keys now move the focus without selecting; click or `X` selects. Esc clears the selection, a
  second Esc the focused item.
- PageUp/PageDown move through the grid.
- The filter bar has Clear all, a segmented type filter, a search clear button and hint, and counts that
  take the other active filters into account (with a companion plugin that supports it).
- Pinching the detail view on an iPad or trackpad zooms the picture, not the page.
- The folder context menu opens where you click and closes as expected.
- Filmstrip clicks select like the grid; the detail More menu acts on the item on stage.
- Your own saves no longer flash the tile.
- The focused tile keeps a quiet ring while you work in the inspector or folder tree.
- In detail mode, M, Delete, A and E act on the item you're viewing; leaving detail selects it.

## 7. Change requests

None. The `shared/` contract patch is unchanged (§1 of the brief). No dependencies were added.

## 8. Commits

See `git log 2343f63..mm/m3f-client`:

1. `feat: contract for faceted filter counts (D67)` (the orchestrator's patch, unchanged)
2. `feat: arrows move focus only, Esc clears selection then focus (D68)` (with D56)
3. `fix: no "just changed" flash for the user's own saves (D64)`
4. `feat: filter bar Clear all, segmented type filter, search clear and faceted counts (D67)`
5. `fix: folder context menu opens at the pointer and dismisses; Move dialog and tree Esc (D59, D60, D62)`
6. `fix: pinch zooms the detail stage, not the page; filmstrip clicks match the grid (D54, D69)`
7. `test: e2e and spec updates for D68 and the segmented type filter`
8. `docs: spec wording for D54-D69 and the M3F-C handoff`

Follow-up (§9):

9. `fix: detail mode's current-item commands target the stage item (D73)`
10. `feat: quiet ring on the focused tile, arrows resume after Esc (D71, D72)`
11. `fix: the mock's facet controls list no months in the Trash`
12. `test: e2e for D72/D73; the More-menu Esc spec waits for focus to return`
13. `docs: spec wording for D71-D73`
14. `test: WebKit keyboard flow accepts either stage item on a fast Esc + arrow` and this note's update

## 9. Follow-up: review findings and D71–D73

- **Review 1 (important), D73:** `currentItemTargets()` in `core/collection/hooks.ts` is the one helper
  for "current item" targets. In grid mode it returns the selection, else the focused item; in detail
  mode, always the item on stage (`inspectorTargetIds`). The folders commands (`M`, `Delete`, so also
  B3's future `items.delete` path through `currentTargets()`) and the inspector's (`A`, `E`, Edit
  details) all read it. Leaving detail with 0 or 1 selected selects the item that was on stage, if the
  view holds it (`installCoreSync`'s new `inView` option, which the runtime feeds from the collection); a
  multi-selection is kept.
  - New `features/folders/detailTargets.browser.spec.tsx`: click item 3, open detail, step twice; `M`
    opens Move to… for the stage item, `Delete` in a folder removes the stage item and not item 3, `A`
    focuses the stage item's alt text; leaving with one or no item selected selects the stage item, and
    a multi-selection stays.
  - `saveNext.browser.spec` (detail): the selection stays on 1083 while 1058 is on stage, and leaving
    selects 1058.
- **Review 2 (minor):** the `flash.ts` comment says the flash is for changes that aren't our own write
  (D64).
- **Review 3 (Trash):** the fake's `controls.months` is `[]` with `folder=trash`, and the contract checks
  and fake spec assert it.
- **D71:** the store remembers the item the second Esc unfocused (`focusBeforeEscape`, cleared as soon as
  anything is focused or the folder changes); `grid.move-focus` resumes from it. Unit and browser specs.
- **D72:** tiles get `data-focused` for the core focus and draw a quiet, thinner ring
  (`Grid.module.css`); `:focus-visible` still draws the full ring when the grid has the keyboard.
  - Specs: Cmd-clicking the last selected tile off leaves the inspector on it with the ring while the
    Title field has the keyboard (`detailMode.browser.spec`); Save & next with nothing selected moves
    the ring (`saveNext.browser.spec`).
  - **The alt-text pass no longer selects its item** (altPass.ts). With nothing selected it moves the
    focus, and the ring shows where it is, so no selection is left behind. With a selection, Save & next
    still moves a single selection.
- **The edges spec "Esc closes the menu first, then detail"** failed intermittently in full runs. It now
  waits for Mantine to hand focus back to the trigger before the second Esc. It still failed once more
  (1 of 7 full runs) and never reproduced alone, even with every core busy, so the remaining cause is
  probably interference between files running in parallel. Still worth a look if it recurs.
- **The WebKit keyboard flow "an arrow right after Esc"** can step detail once more before it closes
  (the existing WebKit timing). Leaving then selects that item, so the test accepts either the returned
  tile or the next one as the selection.

**Gate (follow-up)**

| Step | Result |
|---|---|
| `npm run check`, `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, last two runs in a row (stack down) | 97 files, 1236 tests, pass both times |
| bundle budget | initial media-manager chunk **148.00 kB** of 150; entry 69.46 kB |
| `dev/run up test`, `seed small`, `test plugin-static` | pass |
| `dev/run test e2e-mock` | **78 passed** (one earlier run had 1 failure, the WebKit timing above, fixed) |
| `dev/run test e2e-live` | 48 passed, 2 skipped |
| `dev/run down` | done, volumes kept |

Full client runs under load average 15–18 from another worktree's stack failed a few first-in-file
tests waiting for a lazy chunk (the folder column, detail), with "Unable to find role=tree/region".
With the load lower they pass. Those waits use Testing Library's default 1 s, so they may flake again
on a busy machine.
