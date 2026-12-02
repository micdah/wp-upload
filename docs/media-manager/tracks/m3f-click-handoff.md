# M3F click and trackpad pinch (D75): handoff

Branch `mm/m3f-click`, from `d093cfc` (the head of `mm/m3f-esc`: `mm/m3-review` plus the D74 Esc fix).
The owner's iPad Pro review (Magic Keyboard and trackpad) asked for two things: clicks that move the focus
instead of selecting (D75), and a trackpad pinch that zooms the detail stage.

## 1. D75: clicks move focus; modifiers select

Recorded in plan §0 (D75; D69 and D73's second half marked superseded), HANDOFF.md (D67–D75),
interaction-spec.md §1, §2 (the pointer table) and §5 (filmstrip, pinch), and specs/inspector.md §1.

- **Core** (`core/state/selection.ts`, `store.ts`, `sync.ts`):
  - `focusOnly` / `focusItem(id)`: a plain click or tap moves the focus and keeps the selection.
  - **Every focus-only move drops the anchor** (arrows, plain clicks, detail stepping, the filmstrip
    keeping the focus on the stage). So a Shift range starts at the focused item, as the owner asked,
    and consecutive Shift moves still re-range from the anchor they set. This changes one case of
    Shift+arrows: select A, arrow away to B, Shift+arrow now ranges from B, not from A.
  - `rangeTo`/`selectRange` take an `origin`: pressing a tile focuses it (DOM focus, then `setFocus`)
    before the click arrives, so the grid records the focus at `pointerdown` and ranges from there.
  - `installCoreSync` no longer selects anything on leaving detail (D73's second half is gone, with
    the `inView` option). The focus still follows the stage, so the focused tile is the last item viewed.
- **Grid** (`features/grid/GridView.tsx`, `Grid.module.css`):
  - Plain click/tap → `focusItem`; Cmd/Ctrl+click and the check circle → toggle only that item;
    Shift+click → range from the focus before the press; Cmd/Ctrl+Shift adds the range.
  - *(Superseded by the iPad round, §9: the circle shows on the focused tile and on all while
    anything is selected.)* On `(any-pointer: coarse)` the check circle always shows, with a 44 px target and a hairline for
    contrast on light photos; a tap on it toggles (also with nothing selected). The circle sits in the
    grid's `data-mm-no-select` region, is `touch-action: manipulation` and never `user-select: none`.
  - `any-pointer` rather than `pointer`, because iPadOS with a trackpad may report a fine primary
    pointer. Touch laptops get always-visible circles too.
- **Filmstrip** (`features/detail/Filmstrip.tsx`, `Filmstrip.module.css`): a plain tap steps without
  selecting; Cmd/Ctrl toggles and Shift ranges from the item on stage, both without stepping. Its check
  circle also shows on coarse pointers. The `user-select: none` on the check's SVG is gone.
- **Where the press began** (`core/ui/pressTarget.ts`): in WebKit's iPad profile a tap on a filmstrip
  picture produced a click aimed at the cell's check circle (WebKit's touch adjustment: the
  `pointerdown` was on the picture, the `click` on the check), so taps toggled instead of stepping. The
  check circles in the grid and the filmstrip now go by the press's own target when a recent press is
  still in the page; keyboard clicks (`detail` 0) and scripted ones use the click's target. The real
  iPad may well do the same, so this is worth checking there.
- **Inspector:** unchanged rule (the selection, else the focused item). See §5 for how it feels.

## 2. Trackpad pinch on the stage

What changed (`features/detail/useStageGestures.ts`, `gestures.ts`, `Stage.tsx`, `core/state/store.ts`):

- **Gesture events are heard on the window**, not only on the stage, and claimed when aimed inside the
  stage or, aimed at the document, when their `clientX/Y` is over it. A `gesturechange` without a
  `gesturestart` (it went elsewhere or never came) starts the pinch. Its scale is relative to the
  gesturestart (`gestureFactor`).
- **One source drives a pinch.** Touch pointers start it on a touchscreen; Safari's gesture events take
  over the same pinch and continue from the factor it had. A ctrl+wheel echo during a gesture or touch
  pinch is cancelled and ignored; a wheel pinch that gesture events join is handed over the same way.
- **ctrl+wheel** (Chrome, Edge, Firefox; a Mac or Windows trackpad, or Ctrl with a mouse wheel):
  exponential, `e^(−deltaY/100)` per event, each event capped at 50 px (a mouse notch ≈ 1.65×). It
  settles 200 ms after the last event. It also starts while a previous pinch is still "settling".
- **Continuous zoom (changed from settle-to-levels):** `ZoomLevel` is now `'fit' | number`. A pinch
  settles where it was let go (`settleZoom`): at or below Fit → Fit; at most 200 % (Fit never upscales,
  so it is at most 100 %); within 5 % of Fit, 50, 100 or 200 % it snaps there. `+`/`-` step from any value to the
  next level (`nextZoomStep`); `Z` still toggles Fit ↔ 100 %. This was the likely "nothing useful": a
  trackpad pinch rarely reaches the next level from Fit, so it used to snap back to Fit.
- **Anchored at the pointer:** the live transform scales around the pinch point, and the settle scrolls
  so that point stays under the pointer (`anchoredScroll`). While the zoomed picture is still smaller
  than the stage on an axis it stays centred on that axis (a small jump at the settle).
- **No flash at the settle:** the live transform stays until the stage's layout effect has laid out the
  new size, then goes in the same frame (`clearPinchTransform`).
- **A missed finger lift** no longer leaves a stale touch: a new primary touch clears the list.
- `preventDefault` still only over zoomable items (images, SVG); page zoom elsewhere is untouched.

### Diagnostics: `?mock-gesturelog`

`mocks/gestureLog.ts`, installed by the mock worker like `?mock-keylog`. Open the mock build with
`?mock-gesturelog` (for example `…/?view=library&mock-gesturelog`), open an image and pinch over it. A panel
at the top left lists, newest first, the gesture, wheel, touch and pointer events over the stage: type,
`scale`, `deltaY`/`deltaMode`, `ctrl`, `pointerType` and id, the number of touches, the position, and
whether the app cancelled the event. Runs of moves are merged into one line with a count. The header shows
the page's own zoom (`visualViewport.scale`), and a page-zoom change gets its own line. It is mock-only and
not in production builds (`server/src/app.spec.ts` now checks `dist` for `mock-keylog`,
`mock-gesturelog` and `wpu-mock-`).

### What is only tested synthetically

Nothing here ran on an iPad. WebKit in Playwright can't build a `GestureEvent` with a `scale`, and has no
trackpad, so the WebKit specs dispatch UIEvents of Safari's shape: with and without `gesturestart`, aimed
at the media and at the document. ctrl+wheel is real input in Chromium and WebKit. Whether iPadOS sends
gesture events for a trackpad pinch at all, and to which target, is what `?mock-gesturelog` will show.

## 3. Tests and gate

New or changed specs:

- **Unit:** `selection.spec.ts` (`focusOnly`, the anchor following focus-only moves, Shift from the
  focus before the press, Cmd toggling only the clicked item, detail never selecting), `store.spec.ts`
  (`focusItem`/`selectRange` origin, `nextZoomStep`, entering/leaving detail keeps the selection),
  `gestures.spec.ts` (`settleZoom`, `gestureFactor`, `anchoredScroll`, the capped `wheelZoomFactor`).
- **Browser (Chromium):**
  - grid: `grid.browser.spec` (click focuses, Ctrl/Meta toggle only the clicked tile, Shift ranges from
    the focus, also after arrows; Ctrl+Shift adds), `ctrlclick.browser.spec` (real clicks, including a
    real Shift+click whose press moved DOM focus first), `tiles.browser.spec` (the touch check circle:
    always shown on a coarse pointer per the stylesheet, a tap toggles only its tile, two taps don't open,
    a WebKit-aimed click from a tap on the picture only focuses, no `user-select: none`);
  - filmstrip: a click steps without selecting, the touch check circle, Shift from the stage item;
  - detail: entering and leaving keep the selection, the focus ends on the last item viewed
    (`detail`, `detailTargets`, `detailMode`, `saveNext`); the inspector after a click (`detailMode`);
  - stage: continuous touch pinch, a Safari trackpad pinch with no touches anchored at the pointer, a
    `gesturechange` without `gesturestart` aimed at the document, a ctrl+wheel echo dropped during a
    gesture, a gesture continuing a touch pinch's scale;
  - every spec that selected with a plain click now uses `X` or Ctrl/Cmd+click.
- **e2e:** new `mock/a1-touch.webkit.spec.ts` (iPad profile: the circle at rest, taps, filmstrip
  parity), new `mock/a2-pinch.spec.ts` (Chromium: real ctrl+wheel, continuous and anchored; the
  `?mock-gesturelog` panel; no panel without it), two new desktop tests in `a2-pinch.webkit.spec.ts`
  (gesture events without touches, and without `gesturestart` at the document); the slice, A1, A2
  filmstrip, A4, folders and WebKit keyboard flows updated for D75.
- **Server:** `app.spec.ts` checks `dist` for the device diagnostics.

| Step | Result |
|---|---|
| `npm run check` | clean |
| `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, last two runs in a row | 98 files, 1272 tests, pass both times |
| `npm run test -w server` (after `npm run build`) | 40 files, 827 tests, pass |
| bundle budget | initial media-manager chunk **148.38 kB** of 150 (was 148.12); entry 69.46 kB |
| `dev/run up test`, `dev/run seed small` | pass |
| `dev/run test e2e-mock` | **85 passed** (an earlier run failed only the new filmstrip touch test; that found the WebKit touch-adjustment issue, fixed with `pressTarget.ts`) |
| `dev/run test e2e-live` | **48 passed, 2 skipped** (the archive flow, as before) |
| `dev/run down` | done, volumes kept |

Notes: `e2e-live` needs `npm run build -w plugin` first in a fresh worktree (`plugin/dist` is
ignored); without it the seed skips the companion plugin and every live test sees onboarding.

## 4. Deviations

- **The anchor follows focus-only moves** (see §1). Without it, "Shift+click ranges from the focused
  item" would not hold after a plain click or arrow away from an earlier selection.
- **Continuous zoom** instead of settle-to-levels, capped at 200 %, with a 5 % snap.
- **Filmstrip Cmd/Shift-clicks don't step** (as in D69); only a plain tap moves the stage.
- **The check circle shows on `any-pointer: coarse`**, so also on touch laptops.

## 5. Open questions

1. **Inspector after a click with a selection:** a click on another tile moves only the focus ring;
   the inspector keeps showing the selection. It follows the rule, but may surprise (you click B and see
   A). An option: show the focused item when it is outside a single selection.
2. **Shift+arrows after a plain arrow** now range from the focused item (the anchor goes with focus-only
   moves). Is that the wanted feel, or should a toggled item stay the anchor?
3. **Max pinch zoom:** 200 %. Higher is easy, but large photos at 400 % are heavy on an iPad.

## 6. What to check on the iPad

- **Taps and clicks:** a tap or trackpad click on a tile only moves the ring; `X` selects; the check
  circle shows at rest and a tap on it toggles; Shift+click (trackpad with Shift) selects from the
  focused tile; Cmd+click toggles only the clicked tile; two taps open detail; leaving detail leaves
  the selection as it was, with the ring on the last item viewed.
- **Filmstrip:** a tap steps without selecting; its circles show and toggle; Cmd/Shift don't step.
- **Trackpad pinch over a picture:** it should scale live around the pointer and stay where you let go.
  If it still does nothing, open the mock with `?mock-gesturelog`, pinch over a picture, and send a
  screenshot of the panel. The lines that matter: whether any `gesturestart`/`gesturechange` appear (with
  `scale`), whether `wheel … ctrl=y` appears, whether they say `cancelled`, and whether "page zoom" in the
  header changes (Safari zoomed the page without telling the page).
- **Touchscreen pinch** still zooms the stage, now continuously.

## 7. Commits

1. `feat: clicks move the focus, modifiers select (D75)`
2. `fix: a trackpad pinch zooms the detail stage, continuously`
3. `docs: record D75 and the trackpad pinch, with the m3f-click handoff`
4. `fix: review findings on D75 and the trackpad pinch` (§8)
5. `feat: check circles on the focused tile; double-click and Cmd+scroll zoom the stage` (§9)
6. `fix: iPad round 2: the page never scrolls in detail, and the review of 1cf9a6d` (§10)
7. `fix: native pan for a zoomed picture, and the page never scrolls (review of d012b2b)` (§11)
8. `fix: the inspector panel contains its hidden reasons (review of 6af0aa2)` (§12)
9. `test: wait for a stable box before dragging to a new folder` (§12)

## 8. Review follow-up

The independent review found nothing critical. Its six findings are fixed:

1. **The filmstrip's Shift+click could range from a stale grid anchor.** Opening detail on the item a
   grid Shift range ended on (Enter) left that range's anchor in place, so a filmstrip Shift+click went
   from the grid's start. `followDetailItem` now always drops the anchor. Unit spec in
   `selection.spec.ts`, and the exact path in `filmstrip.browser.spec` (grid Shift+click 3→5, Enter,
   filmstrip Shift+click 8 → 5–8).
2. **A bad gesture scale snapped the live zoom back.** A `gesturechange` whose `scale` isn't a positive
   number is now cancelled and skipped (stage spec).
3. **A takeover gesture counted motion twice.** A `gesturechange` without its `gesturestart` that takes
   over a running touch or wheel pinch now continues relative to its own scale. Only a gesture first
   seen with no pinch running counts from 1 (`gestureStartScale`; unit and stage specs).
4. **The "2× Fit" cap never applied,** because Fit never upscales (it is at most 100 %). The pinch
   maximum is simply 200 %; the code, its spec, interaction-spec §5 and this note say so.
5. **`pressTarget` is tested:** `core/ui/pressTarget.browser.spec.ts` covers the press path, the
   1500 ms limit, a press after the click, a disconnected target and the `detail` 0 keyboard fallback.
   A filmstrip spec checks that a press on a cell's picture with a click aimed at its check steps there.
6. **A stale comment** ("settles on the nearest level") now says the pinch settles where it was let go.

**Gate (follow-up)**

| Step | Result |
|---|---|
| `npm run check`, `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, two runs in a row | 99 files, 1285 tests, pass both times |
| bundle budget | initial media-manager chunk **148.37 kB** of 150; entry 69.46 kB |
| `dev/run up test`, `dev/run seed small` (plugin built first) | pass |
| `dev/run test e2e-mock` | **85 passed** |
| `dev/run down` | done, volumes kept |

## 9. The iPad round

### Check circles (amends D75)

The owner found always-visible circles on touch ugly. New rule, for every pointer (cheap: one grid
attribute and the core focus the tiles already carry, so I chose it for mice too):

- The circle shows on the **focused tile** (`.tile[data-focused]`), and on **every tile while anything
  is selected** (`.grid[data-has-selection]`, one or more). A mouse still shows it on hover too. Once
  the selection is cleared, it is back to the focused tile only. Desktop change: all circles now show
  from 1 selected, not from 2; the hover scrim still comes at 2.
- **The first tap never toggles:** whether a circle was showing is decided with the focus at
  `pointerdown` (pressing a tile focuses it before the click), so a tap on the circle's corner of an
  unfocused tile, with nothing selected, only focuses it. The next tap on it selects.
- **The pointer type comes from the press** (`pressPointerType` in `pressTarget.ts`): WebKit's click
  after a tap says `pointerType: "mouse"`, so the old click-based touch check never applied on the
  iPad. The grid's two-tap open uses it too, and a browser `dblclick` after two taps that already
  opened detail is ignored.
- **Filmstrip:** circles on the stage's cell and on every cell while anything is selected
  (`.strip[data-has-selection]`). A tap where the circle isn't showing is a plain tap (it steps).
- Kept: the 44 px target on coarse pointers, `data-mm-no-select`, `touch-action: manipulation`, no
  `user-select: none`, and the press-target handling.

### Trackpad pinch on iPadOS: page zoom stays; stage zoom by double-click and Cmd+scroll

The owner's `?mock-gesturelog` showed that a trackpad pinch on iPadOS sends no `gesture*` and no
ctrl+wheel events, only `wheel ctrl=n`, mouse pointer moves and a page-zoom change. Safari zooms the page
natively, with nothing to intercept. So:

- **Double-click on the picture** toggles Fit ↔ 100 % around the pointer (`toggledZoom`, the pinch's
  anchor code). Only on the picture, not the stage's padding or its controls.
- **Double tap** (touch) does the same, from `useStageGestures` (two taps within 300 ms and 30 px,
  `isDoubleTap`). A single tap does nothing on the stage, so nothing waits. The `dblclick` Safari may
  send after two taps is ignored (its press was a touch), so it can't toggle back. A two-finger pinch
  isn't a tap.
- *(Round 2, §10: iPadOS doesn't pass Cmd to wheel events, so this only helps desktop browsers.)*
  **Cmd+scroll** (`wheel` with `metaKey`, e.g. Cmd and a two-finger trackpad scroll) zooms like
  ctrl+wheel: same factor, settle and 200 % cap, cancelled only over zoomable items. ctrl+wheel stays.
- Gesture-event and touch pinches are unchanged (macOS Safari, touchscreens). `?mock-gesturelog` now
  also logs `meta=`.
- Recorded in the D75 row (plan §0), the HANDOFF row and interaction-spec §2 and §5.

### The owner's answers (recorded in the D75 row)

1. With a selection, a click moves only the ring and the inspector keeps the selection: intended.
2. Shift ranges start from the focused tile: correct.
3. 200 % is enough.

### Tests

- **Unit:** `isDoubleTap`, `toggledZoom`.
- **Browser:**
  - `tiles.browser.spec`: the circle on the focused tile only; on all while selecting; back after a
    clear; a first tap doesn't toggle; taps sent as WebKit does (touch press, "mouse" click); the
    focused tile's circle with a mouse.
  - `filmstrip.browser.spec`: the stage cell's circle; all while selecting; a tap on a hidden circle
    steps.
  - `stage.browser.spec`: double-click and double tap toggle around the point; the dblclick after two
    taps is ignored; a double-click outside the picture does nothing; Cmd+wheel.
- **e2e:**
  - `a1-touch.webkit` (iPad): the circle rules in the grid and the filmstrip.
  - `a2-pinch.webkit`: a double tap on the iPad; desktop double-click and Cmd+scroll.
  - `a2-pinch` (Chromium): Cmd+wheel and double-click, both anchored.

**Gate (iPad round)**

| Step | Result |
|---|---|
| `npm run check`, `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, two runs in a row | 99 files, 1291 tests, pass both times |
| bundle budget | initial media-manager chunk **148.44 kB** of 150; entry 69.46 kB |
| `dev/run up test`, `dev/run seed small` (plugin built first) | pass |
| `dev/run test e2e-mock` | **88 passed** (one earlier run failed my own wrong expectation in the new iPad spec: a toggle moves the focus) |
| `dev/run test e2e-live` | **48 passed, 2 skipped** |
| `dev/run down` | done, volumes kept |

### What to check on the iPad

- A tap on a tile shows its circle; a second tap on that circle selects; then every tile shows a circle
  and each tap on one adds its tile; clearing (Esc or ✕) leaves only the focused tile's circle.
- A tap on the corner of an unfocused tile never selects.
- The filmstrip does the same, with the stage's cell as the focused one.
- **Stage zoom:**
  - a trackpad double-click on the picture zooms to 100 % around the pointer, and another one goes back
    to Fit;
  - ~~Cmd + two-finger scroll zooms smoothly around the pointer~~ (it can't on iPadOS, §10);
  - a finger double tap toggles too, and doesn't fight a two-finger pinch.
- `?mock-gesturelog` should now show `wheel … meta=y → cancelled` for Cmd+scroll. If it shows `meta=n`
  while Cmd is held, the iPad doesn't pass Cmd to the page, and the double-click remains the trackpad's
  zoom.

## 10. iPad round 2 and the review of `1cf9a6d`

### The selection bar's ✕ didn't react to a tap on the iPad

- **Not reproduced in WebKit's iPad profile.** A new e2e taps the ✕ there, at 834×1194, 1194×834,
  1024×1366 and 1366×1024. Every time the tap's `pointerdown`, `touchstart`, `mouseup` and `click` reach
  the ✕, nothing cancels them, and the selection clears. Nothing from this branch touches the bar:
  `pressTarget`, the press-based pointer type, the two-tap handling and the `dblclick` guard all live in
  the grid and the filmstrip. The `data-mm-no-select` guard only cancels `selectstart`. The document
  doesn't overflow (scrollHeight = clientHeight).
- **Most likely cause (iPad only):** the page itself was being dragged. On the iPad a two-finger scroll
  over anything that doesn't scroll (the stage, the header, the bar) rubber-banded the whole page and
  could start pull-to-refresh, as the owner saw. iOS spends a tap on stopping a page that is still
  bouncing or gliding, and doesn't click with it. The ✕ sits in the page's top-left corner, where a
  scroll gesture over the chrome ends. Two things now prevent that:
  - in detail, `overscroll-behavior: none` on `html` and `body`, and the stage claims every wheel;
  - ~~in the grid, the grid scroller already contains its own scroll~~ (wrong; the real cause and the
    app-wide fix are in §11).
- **If it still happens:** `?mock-gesturelog` now also lists every click with the element it reached
  ("click → svg in "Clear selection""), and any scroll of the page. A tap that doesn't appear there
  never reached the page; one that appears on another element was aimed elsewhere.
- Checked by e2e on the iPad profile: a tap on the ✕ clears; a tap on Move to folder opens its dialog;
  the ✕ again clears. The ✕ by trackpad click and by keyboard (Esc and the button) are covered by the
  existing toolbar specs.

### Cmd+scroll doesn't reach the page on iPadOS; the page never scrolls in detail

- iPadOS doesn't pass Cmd to wheel events (`meta=n` in the owner's log), so Cmd+scroll stays a desktop
  convenience (ctrl+wheel and Cmd+wheel zoom there). On the iPad trackpad the stage's zoom is a
  double-click, `Z` and `+`/`-`.
- **A plain wheel over the stage is the stage's:** cancelled always; it pans a zoomed picture (scroll
  offsets, clamped like a drag, lines and pages counted in pixels) and does nothing at Fit. Controls in
  the stage (the player bar) keep their wheel.
- **While detail is open, `html` and `body` get `overscroll-behavior: none`** (the previous values come
  back when it closes): no rubber band and no pull-to-refresh, whatever a gesture chains to. The
  filmstrip and the inspector scroll as before.

### The review of `1cf9a6d`

1. **A double tap on the circle corner of an unfocused tile opens detail.** The two-tap open is checked
   before the circle toggle. A tap and a tap on the then-showing circle within 350 ms is a double tap;
   later, the second tap selects. Two quick taps on a circle that was already showing still toggle twice
   (the first tap resets the two-tap memory).
2. **The trailing `dblclick` no longer opens a second time:** `onOpen` ignores a `dblclick` whose press
   wasn't a mouse's (taps open by their own rule), so the view transition can't race it.
3. **Apple Pencil taps like a finger:** everywhere "touch" was tested it is now "not mouse" (circle
   rule, two-tap open, filmstrip).
4. **No sticky-hover circles:** `core/ui/pointerKind.ts` puts `data-mm-pointer="mouse|touch"` on the grid
   scroller and the filmstrip from the last `pointerover`/`pointerdown`, and the hover reveals (circle,
   scrim, file name) apply only while it isn't `touch`. That is robust where media queries aren't: an
   iPad with a trackpad matches `(any-hover: hover)` and may report a coarse primary pointer, and its
   trackpad sends `pointerType: "mouse"`, so trackpad hover keeps working and a finger turns it off.
   The selectors use `:where()` so their specificity doesn't change.
5. **Tests:**
   - the synthetic taps focus the tile at press time, as a real press does;
   - a tap then a pinch, or a pinch then a tap, is never a double tap (a pinch clears the tap memory);
   - the double-tap test uses the primary pointer;
   - Cmd+wheel over a PDF isn't cancelled.
6. **Nits:** the grid's constant is `OPEN_TAP_MS`; `Z` uses `toggledZoom` (now in `core/state/store.ts`);
   the `Tile.tsx` header comment is current.

### Tests added or changed

- **Browser:**
  - `tiles.browser.spec`: two quick taps on a showing circle; Pencil; the pointer-kind attribute and the
    scoped hover rule; spaced-out taps where a select is meant;
  - `detail.browser.spec`: a double tap on an unfocused tile's corner opens once even with the trailing
    `dblclick`; a `dblclick` after a finger's press never opens, a mouse's does;
  - `stage.browser.spec`: a plain wheel pans a zoomed picture, clamped, cancelled at Fit; tap/pinch is
    never a double tap; Cmd+wheel over a PDF;
  - `filmstrip.browser.spec`: a vertical wheel still scrolls the strip.
- **e2e:**
  - `a1-touch.webkit` (iPad): the ✕ and Move to folder on a tap; in detail the page never scrolls
    (`scrollY` 0, wheels cancelled), overscroll blocked and restored after leaving;
  - `a2-pinch` (Chromium): `scrollY` stays 0 in detail, a plain wheel pans at 100 %, overscroll is
    restored; the gesture log lists clicks;
  - `a2-pinch.webkit`: a plain wheel over the stage is cancelled.

**Gate (round 2)**

| Step | Result |
|---|---|
| `npm run check`, `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, two runs in a row | 99 files, 1299 tests, pass both times |
| bundle budget | initial media-manager chunk **148.58 kB** of 150; entry 69.46 kB |
| `dev/run up test`, `dev/run seed small` (plugin built first) | pass |
| `dev/run test e2e-mock` | **91 passed** |
| `dev/run test e2e-live` | **48 passed, 2 skipped** |
| `dev/run down` | done, volumes kept |

### What to check on the iPad

- Select two items, then tap the bar's ✕: the selection clears. Also tap Move to folder, Download and
  Delete. If the ✕ still doesn't react, open `?mock-gesturelog`, tap it, and send a screenshot: a
  "click → … Clear selection" line means it reached the page.
- In detail, a two-finger scroll over the picture, the bar or the step buttons doesn't move the page or
  pull to refresh; at 100 % (double-click or `Z`) it pans the picture. The filmstrip still scrolls
  sideways. Back in the grid, the page behaves as before.
- Taps: a fast double tap on a tile (also on its circle corner) opens detail; a tap, a pause, then a tap
  on the circle selects; with the Pencil the same.
- A finger tap leaves no hover circle behind; moving the trackpad pointer over tiles shows them again.

## 11. Janky pan, and the review of `d012b2b`

### Two-finger pan over a zoomed picture was janky: cause and fix

- **Cause:** round 2 made the stage cancel every plain wheel and pan by writing `scrollLeft`/`scrollTop`
  from script on each event. That replaced the browser's own scrolling of the zoomed stage. Native
  scrolling runs on the compositor (in Safari, a UIScrollView) with its own smoothing and momentum;
  main-thread writes per event, at up to 120 Hz, don't. That is what got "definitely worse".
  - Not the cause: React. Every wheel and scroll handler already worked on refs, and no React state
    changed per event (0 DOM mutations under the stage in both measurements).
  - The mouse drag pan is unchanged since `d093cfc`: it doesn't share this path.
- **Fix:** while zoomed, a plain wheel is no longer touched. The browser scrolls the stage
  (`overflow: auto`, as before round 2), and `overscroll-behavior: contain` on the zoomed stage stops the
  scroll at the picture's edges instead of handing it to the page. That gives compositor-smooth
  panning with momentum, clamped by the browser, and no script per event. Nothing is committed to state.
  At Fit a vertical wheel is still cancelled; a horizontal one passes (below).
- **A second cause, found while measuring:** the page itself was scrollable whenever the inspector
  showed an item, by 257 px at 1280×720 in detail and 368 px in the browser specs' frame.
  - Why: the inspector's own screen-reader-only spans (`.srOnly`: a disabled action's reason in
    `info/ItemActions.tsx`, and in `BatchPanel.tsx`) are `position: absolute` with no positioned
    ancestor inside the shell. So `.app`'s `overflow: hidden` didn't clip them, and they sat at their
    place far down the inspector's scrolled content, below the viewport. *(Corrected in §12: this
    round named Mantine's VisuallyHidden.)*
  - On a wide iPad (inspector open) a two-finger scroll over the chrome really scrolled the page.
  - That also makes it the most likely cause of the ✕ that didn't react in round 2: the bar could
    be scrolled away or still moving.
  - Fix: `.app` is `position: relative`. A new browser spec fails without it (1168 > 800) and passes
    with it. *(§12: that only moved the overflow into `.app`; the inspector's panel now contains
    the spans, and `.app`'s rule stays as a backstop.)*
- **Measurements:** a burst of 120 real wheel events (`page.mouse.wheel`, 10 px each) over the stage at
  100 % in headless Chromium (`e2e/mock/a2-pan.spec.ts`):

  | | cancelled | DOM mutations | long tasks | frames | worst frame gap | end scrollTop (max) |
  |---|---|---|---|---|---|---|
  | before (`d012b2b`) | 120 | 0 | 0 | 243 | 17 ms | 780 (780) |
  | after | 0 | 0 | 0 | 242 | 17 ms | 780 (780) |

  Headless Chromium on an idle main thread shows no difference in frame times. The jank was
  main-thread scrolling on iPadOS, which only the device shows. The spec now guards the property that
  matters: nothing is cancelled, so the browser scrolls; no DOM writes; clamped at the edge; the
  document doesn't overflow. (§12: the long-task count is only reported now; it measures the whole
  page and machine.)
- **Diagnostic:** `?mock-gesturelog` adds a "frames" line after each pan or pinch over the stage:
  - how many frames, at what typical frame time;
  - how many were dropped (longer than 1.5 × typical);
  - the worst frame time.

  *(§12: these are the main thread's `requestAnimationFrame` frames, not the compositor's native
  scroll; a "stage scrolls" line now gives the stage's own scroll events too.)*

  Mock-only, as before; `app.spec.ts` keeps checking `dist`.

### The review of `d012b2b`

1. **Overscroll for the whole app, not only detail:**
   - `lockPageOverscroll()` (`core/ui/pageOverscroll.ts`) sets `overscroll-behavior-y: none` on `html`
     and `body` while the media manager runs (from `installRuntime`). The stage's own effect is gone.
   - The grid's `.scroller` has `overscroll-behavior: contain`.
   - §10's claim about the grid scroller is corrected.
2. **The focused tile's circle keeps its hairline and scrim on touch:**
   - every unselected circle has the hairline, except under a mouse's hover (which has the scrim);
   - the focused tile shows the scrim too;
   - a spec checks the box-shadow and the scrim after a tap.
3. **Gesture log:**
   - pointerdown, pointerup, touchstart, touchend and touchcancel are logged everywhere with their
     target, as are clicks;
   - the panel sits at the bottom left, above the mock's scenario switcher, clear of the toolbar.
4. **Horizontal history swipe:**
   - only `overscroll-behavior-y` is set on the page;
   - at Fit a horizontal-dominant wheel isn't cancelled, so Chrome's two-finger swipe back still
     closes detail through history;
   - zoomed, a horizontal wheel pans natively.
   - Recorded in the D75 row.
5. **Pencil on the stage:** the stage's `dblclick` guard and its press/double-tap path treat a pen like a
   finger ("not mouse"), so §10's claim now holds everywhere.
6. **Filmstrip sticky hover:** `.cell:hover .picture` is scoped like the circle.
7. **Tests:**
   - Removed: the filmstrip wheel spec that couldn't fail, and the `scrollY === 0` checks.
   - Added instead: a real guard (the document never overflows, which failed before the `.app` fix),
     and the computed `overscroll-behavior` checks (page `none`, grid scroller and zoomed stage
     `contain`).
   - New specs:
     - a wheel over the player bar and over the Missing card's button isn't cancelled;
     - at Fit, vertical is cancelled and horizontal isn't;
     - zoomed, 360 wheels in pixel, line and page modes are none cancelled and cause no DOM mutation.
   - The `deltaMode` pan math went away with the script pan; the browser converts lines and pages
     itself.
8. **Stale comment:** `Stage.tsx`'s header now says how a zoomed picture pans.
9. **One double-tap rule:** `core/ui/taps.ts` (300 ms, 30 px) for the stage's zoom toggle and the grid's
   two-tap open. That narrows the window in which a tap on a just-shown circle opens detail.

**Gate (round 3)**

| Step | Result |
|---|---|
| `npm run check`, `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client` | runs 2, 3 and 4 in a row: 99 files, 1302 tests, pass. Run 1, under load average 18–28 from another stack, failed two timing-sensitive specs (a Move dialog option wait, the C1 spike at 50k) that pass in every run since |
| bundle budget | initial media-manager chunk **148.71 kB** of 150; entry 69.46 kB |
| `dev/run up test`, `dev/run seed small` (plugin built first) | pass |
| `dev/run test e2e-mock` | **92 passed** |
| `dev/run test e2e-live` | **48 passed, 2 skipped** |
| `dev/run down` | done, volumes kept |

### What to check on the iPad

- Zoom a picture (double-click or `Z`) and pan with two fingers on the trackpad. It should be smooth,
  with momentum, and stop at the picture's edges without moving the page. With `?mock-gesturelog`,
  each pan ends with a "frames: … dropped N, worst X ms" line.
- With an item in the inspector (wide layout), a two-finger scroll over the toolbar, the bar or the
  inspector header no longer moves the page; the selection bar's ✕ always reacts.
- At Fit, a vertical two-finger scroll over the picture does nothing; a horizontal one is left to Safari.
- After a tap, the focused tile's circle is easy to see on a light photo.

## 12. The review of `6af0aa2`

1. **The inspector's panel now contains its screen-reader-only spans.**
   - The escaping elements were the inspector's own `.srOnly` spans (a disabled action's reason in
     `info/ItemActions.tsx`, the batch panel's), not Mantine's VisuallyHidden; §11 is corrected.
   - `6af0aa2`'s `.app { position: relative }` only moved the overflow into `.app`, which, being
     `overflow: hidden`, is a scroll container: find-in-page or scroll-into-view could shift the
     whole shell, with nothing to scroll it back.
   - The inspector's `.panel` is now `position: relative`, so they scroll and clip with it. `.app`'s
     rule stays as a backstop, with a corrected comment.
   - New spec (author scenario, someone else's item with disabled actions): `.app` has no scrollable
     overflow and isn't scrolled, and neither is the page. It fails without the panel fix
     (1238 > 800).
   - Checked the other scrollers with absolute descendants:
     - the folder tree is positioned, and its column aside is too;
     - the filter bar's hidden hint sits in the positioned toolbar;
     - the filter and sort menus, the Move dialog's list and the usage picker's list have no absolute
       descendants;
     - the batch panel is inside the inspector's panel.
2. **The hairline spec now catches the sticky-hover case:** a real hover (Playwright's mouse) on the
   tile, then a touch tap, then the circle's box-shadow. It fails against the old rule (`none`).
3. **The filmstrip wheel test is back**, as a guard on the strip's own mapping. A vertical wheel moves
   it sideways by its delta; a mostly-horizontal one is left to the browser.
4. **Gesture log:**
   - the "frames" line says it is the main thread's;
   - a "stage scrolls" line after each pan gives the stage's own scroll events (one per frame the
     native scroll moved), their typical gap and the worst. That reflects the compositor's cadence
     better.
5. **`a2-pan.spec.ts`:** the long-task count is only an annotation now, and the leftover `console.log`
   is gone.
6. **`core/ui/taps`** is imported directly. The re-export in `gestures.ts` is gone, and the double-tap
   cases moved to `core/ui/taps.spec.ts`.
7. **`lockPageOverscroll`** has a browser spec: it sets only the y axis on `<html>` and `<body>`, and
   puts back what was there before.

**Gate (round 4)**

| Step | Result |
|---|---|
| `npm run check`, `npm run typecheck -w client -w e2e` | clean |
| `npm run test -w client`, two runs in a row | 101 files, 1307 tests, pass both times (an earlier pair failed once each on the mouse-circle spec: the new real hover left the mouse over a tile; the hover spec now moves it away) |
| bundle budget | initial media-manager chunk **148.72 kB** of 150; entry 69.47 kB |
| `dev/run up test`, `dev/run seed small` (plugin built first) | pass |
| `dev/run test e2e-mock` | **92 passed** (an earlier run failed my new gesture-log pan step, which assumed one `+` reached 200 %; fixed) |
| `dev/run test e2e-live` | **48 passed, 2 skipped**. In an earlier run the folders drag flow failed once with "tile or row has no box" (it reads the new folder row's box without waiting); it passed on the rerun and in every earlier run |
| `dev/run down` | done, volumes kept |

**Follow-up: the flaky folders drag flow.** The drag flow (shared by e2e-mock and e2e-live in
`e2e/support/folders.ts`) read the new folder row's box with `boundingBox()` right after it first
showed. That call doesn't wait, and the row can still be replaced (the server's folder for the
optimistic one) or shift (its focus scrolls the tree), so it was sometimes null. A `stableBox()` helper
now waits until the element is visible and two reads a frame apart agree. It is used for the dragged
tile, the target row, and the row the context-menu step measures (the same pattern in the same file).
No other e2e flow reads a box without waiting for it, or a retry around it.

| Step | Result |
|---|---|
| `dev/run up test`, `dev/run seed small` (plugin built first) | pass |
| `dev/run test e2e-live`, two runs in a row | **48 passed, 2 skipped**, both times |
| `dev/run test e2e-mock` | **92 passed** |
| `dev/run down` | done, volumes kept |
