# Track B6 (M4): responsive layouts — handoff

Branch `mm/b6`, from `6cf589b` (local `feature/media-manager`). Brief: [B6.md](B6.md), rules:
[M4-wave-B.md](M4-wave-B.md).

## 1. What works

Try it with the mock: `npx vite --config vite.mock.config.ts` in `client/`, then `./?view=library` (add
`&mock-scenario=large` for 50k items). Resize the window, or use DevTools' device toolbar: 1280×800,
1024×768, 834×1194 (iPad Pro 11 portrait), 1194×834 (landscape), 390×844 (phone).

- **≥ 900 px:** unchanged. The only visible difference: the inspector panel's scroller has
  `overscroll-behavior: contain` (iPad rule).
- **Tablet (600–899 px):**
  - the toolbar drops the wordmark and the density slider;
  - search is a **Search** button. It expands the box over the whole toolbar, and the box takes focus within
    the tap, so the iPad keyboard comes up (`flushSync` in the click handler, not a lifecycle). Three things
    collapse it and give focus back to the button: **Close search**, Esc on an empty box, and leaving an
    empty box. An active query keeps the button accented. What the open box covers leaves the tab order;
  - the folder drawer and the inspector sheet sit over a tap-to-close scrim. While either is open, the centre
    (`main`) is `inert`, and focus moves into the panel if opening took it away:
    - the drawer: the tree's tab stop;
    - the sheet: the open rail tab.
  - Closing the drawer or sheet gives focus back to its opener, however it closes (Esc, the scrim, a toggle,
    the handle, D61's folder pick). When a tile opened it, focus goes to the grid's *current* focused tile,
    because arrows still move the focus while the panel is open;
  - detail's existing **Info** button opens the sheet over detail.
- **Phone (< 600 px):**
  - **toolbar** in one row: brand mark (the prototype's viewfinder) and breadcrumb (current folder; parents
    give way first), Search, Upload (B2's slot), Folders and **More**;
  - the **More menu** (lazy phone chunk): sort as eight items (check plus `aria-current`, as the toolbar's
    sort menu; writes `?sort=` with replace), Square/Justified layout, Larger and Smaller thumbnails, Show or
    Hide info, Light or Dark theme, and Log out (the account menu has no room). It has a key layer for Esc,
    and focus returns to More when it closes;
  - **selection bar:** icon buttons, with the text kept as each button's accessible name (`font-size: 0`);
  - **filter bar:** the chips scroll sideways and the summary is gone;
  - **no rail.** The inspector is a 72 dvh **bottom sheet** with its tabs along the top and a 24 px
    **grab handle** (`Hide info`). A tap or a drag down closes it (past 30 % of its height, or a flick);
    a short drag snaps back;
  - **detail is full screen** (the detail and editor layers are `position: fixed`), with the 64 px strip and
    no arrows or zoom (A2), and A2's swipe. The toolbar and filter bar go inert under it. Info opens the
    sheet over detail;
  - **toasts** span the width (bottom centre).
- **Editor overlay (for B1):**
  - `data-overlay="editor"` on `.app`;
  - the toolbar, folder column and filter bar fade to 45 % and go inert, and so does the detail layer. The
    inspector stays live;
  - below 900 px there is no scrim or inert centre while editing, so the canvas and its tools work together;
  - a compact drawer closes when the editor opens.
- **Touch and iPad rules:**
  - D75 is unchanged everywhere;
  - `touch-action: manipulation` on the new controls. The handle is the only new drag surface
    (`touch-action: none`);
  - `overscroll-behavior: contain` on the drawer, the sheet and the inspector panel;
  - no `user-select: none` added; no `flushSync` in lifecycles;
  - the page never scrolls at any of the five sizes (tested);
  - the viewport is measured in a layout effect, so a phone never paints the wide layout first.
- **Rotation:** a focused tile that was in view stays in view when an iPad rotates across 900 px
  (`shell/useViewport.ts`).
  - Why: A1's anchor keeps the tile's *offset from the top*. When the grid gets shorter (1194 → 834 high),
    that offset lands below the fold (measured: the tile ended at y≈1500 in an 834-high window).
  - The fix: after a resize settles (250 ms), the shell reveals the tile again through `centerApi.revealItem`.
  - No long tasks over 50 ms: idle, 0 across four rotations at 50k items on the mock build; in the gate's
    e2e run, 0.

## 2. Files

| Area | Files |
|---|---|
| Owned | `features/phone/{index.tsx,chrome.tsx,kit.ts,model.ts,model.spec.ts,Phone.module.css}`, `shell/{Shell.tsx,Shell.module.css,Toolbar.tsx,useViewport.ts,useFolderDrawerLayer.ts,responsive.browser.spec.tsx}` |
| Grants | `app/NotificationsHost.tsx`, `features/filters/{SearchBox.tsx,Filters.module.css}`, `features/grid/{Controls,SelectionBar}.module.css`, `features/inspector/{Inspector,Rail}.module.css`, `features/folders/Column.module.css` (range syntax only) |
| e2e | `e2e/support/b6-responsive.ts`, `e2e/mock/b6-responsive.spec.ts`, `e2e/live/b6-responsive.spec.ts`, `e2e/mock/b6-touch.webkit.spec.ts` |

Not used: the `DetailBar.tsx` grant (A2's Info button already does what the brief asks), and `Empty.module.css`,
`Filmstrip.module.css` and `Detail.module.css` (A2's phone rules already cover them).

**`kit.ts`:** the lazy chunk gets Mantine and core at runtime instead of importing them. When `chrome.tsx`
imported them, rolldown re-split the initial chunk's shared parts (`hooks`, `api`, `toast`,
`notifications.store`, `renditions`): +1.1 kB of initial chunk that wasn't our code. With the kit, the
initial chunk's file layout is the same as at the base. The icons import directly, because they don't split
anything. `NotificationsHost` reads the width through `matchMedia` for the same reason: an import of core
there split `core/state` out (+0.25 kB).

## 3. Tests and gate

**Added:**
- `shell/responsive.browser.spec.tsx` (18 tests):
  - each width's toolbar;
  - collapsed search (focus, Esc, Close, blur, accent);
  - the sheet from detail;
  - focus into and back out of the drawer and sheet, including the arrows-moved case;
  - the phone toolbar overflow;
  - no rail;
  - every More item (sort with replace, layout, size, info), and More's Esc;
  - the sheet's box, tabs and handle (tap, snap back, drag close);
  - full-screen detail with an inert toolbar;
  - the editor overlay, and no scrim while editing;
  - rotation (failed before the `useViewport` fix).
- `features/phone/model.spec.ts`: the breadcrumb's path, and the sort labels equal the toolbar's.
- **e2e, mock and live:** 9 tests at 1280×800, 1024×768, 1194×834, 834×1194 and 390×844, with axe in both
  schemes on every screen:
  - the drawer;
  - the sheet: open, tabs, drag to close;
  - the More menu;
  - collapsed search;
  - detail full screen with a real (CDP) swipe;
  - toasts;
  - rotation. Long tasks are reported, not enforced (runner load, as `a1-perf`, D46).
- **WebKit** (`b6-touch.webkit.spec.ts`, 6 tests), on the iPad Pro 11 portrait and iPhone 14 profiles:
  - taps: tile focus, the drawer and D61, search, the scrim;
  - the handle: tap, plus a mouse drag (WebKit has no touch moves);
  - the selection bar's ✕ by tap, and its icon-only buttons;
  - no page scroll.

| Step | Result |
|---|---|
| `npm ci`, `npm run build -w plugin` | ok |
| `npm run check` | clean |
| `npm run typecheck -w client -w server -w e2e` | clean |
| `npm run build` | ok |
| `npm run test -w server` | 828 passed |
| `npm run test -w client` ×2 (includes the budget) | 1329 passed, twice. Earlier runs under parallel load twice failed a `MoveDialog.browser.spec` "Current" option lookup; that file passes alone 5 of 5 and doesn't touch B6 code |
| `npm run budget -w client` | 149.95 kB of 150 kB |
| `dev/run test plugin-static` | ok |
| `dev/run test e2e-mock` | 107 passed (a1-touch, a2-pinch and keyboard WebKit included) |
| `dev/run test e2e-live` | 57 passed, 2 skipped (A2's archive tests, pre-existing) |
| `dev/run down` | done (volumes kept) |

## 4. Bundle (D31, D82)

| | gzip |
|---|---|
| Initial chunk at the base (`6cf589b`) | 148.72 kB |
| Initial chunk on `mm/b6` | **149.95 kB (+1.23 kB; share 0.30 kB)** |
| Same with the phone chunk stubbed out (my eager code alone) | 149.96 kB: no re-split cost, all of the +1.23 is eager |
| Phone chunk `chrome` (lazy, loads only at phone width) | 2.60 kB JS + 0.49 kB CSS |
| `NotificationsHost` (lazy, already existed) | 8.85 kB |

**Over the share by 0.93 kB.** Where it goes, roughly:
- breakpoint CSS 0.45 kB (tablet and phone rules in six modules, the editor fade);
- tablet search toggle 0.2 kB;
- the kit's namespace 0.2 kB;
- focus in and out of panels, plus the post-rotation reveal, 0.25 kB;
- toolbar and shell wiring 0.1 kB.

**What I tried:**
- the chrome lazy (2.6 kB kept out);
- the kit, which avoided a 1.1 kB re-split;
- `matchMedia` in `NotificationsHost` (0.25 kB);
- icons imported directly (merged the `layers` chunk);
- search visibility by CSS instead of a viewport hook;
- dropping the no-op safe-area rules, which brought it from 150.01 back under the limit.

**Options left for the orchestrator:**
- move the phone-only CSS (≈0.2 kB) into the lazy chunk. That means attribute selectors
  (`[data-mm-summary]`, `aside[aria-label=Inspector]` …) instead of the granted modules, plus a brief
  tablet-looking first paint on a phone;
- a `vite.config` chunking rule, which would also let the kit go (≈0.2 kB).

## 5. Change requests

**CR-1: `core/ui/icons.ts` — a zoom-out icon** (the More menu's Smaller thumbnails). `chrome.tsx` imports
`IconZoomOut` from `@tabler/icons-react` until this lands.

```diff
   IconZoomIn as ZoomInIcon,
+  IconZoomOut as ZoomOutIcon,
```

```diff
-// Not in core/ui/icons.ts yet (B6 handoff, CR-1).
-import { IconZoomOut as ZoomOutIcon } from '@tabler/icons-react'
...
   ZoomInIcon,
+  ZoomOutIcon,
 } from '../../core/ui/icons'
```

**CR-2 (optional, owner's call): safe areas.**
- `client/index.html` has no `viewport-fit=cover`, so every `env(safe-area-inset-*)` is 0, and Safari
  letterboxes in landscape.
- I removed the inert rules (they cost bytes). If the owner wants edge-to-edge on an iPhone, apply both diffs
  below and check the old upload page in landscape, because the viewport tag is shared.

```diff
-    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
+    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
```

`shell/Shell.module.css`:
- in the `(width < 900px)` `.folders` rule:
  `padding: 0 0 env(safe-area-inset-bottom) env(safe-area-inset-left);`
- in the phone `.app[data-inspector="open"] .inspector` rule:
  `padding-bottom: env(safe-area-inset-bottom);`
- in the phone `.layer:is(...)` rule: replace `inset: 0` with
  `inset: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);`
- `.toolbar` needs `padding-inline: max(var(--space-2), env(safe-area-inset-left))` (and the same on the
  right) too.

Shell change requests from other tracks: none reached me.

## 6. Deviations

- **The More menu's sort items are `menuitem` + `aria-current`, not `menuitemradio`.** Mantine forces the
  role; this matches the toolbar's sort menu (A1).
- **Log out moves into More on a phone.** The spec's More list doesn't name it, but the account menu has no
  room. "Signed in as …" isn't shown on a phone.
- **The breadcrumb exists only on a phone.** There is no desktop breadcrumb in the app (interaction-spec §6
  lists one). The phone one shows "All files", "Uncategorized", "Trash" or the folder path, read from the
  tree cache without fetching.
- **The centre is inert under the compact scrim** (not in the brief, which only asks for the scrim).
  - Why: so axe doesn't measure contrast through the scrim, and Tab doesn't wander behind a modal panel.
  - Global keys still work, including arrows, which move the grid's focus while the sheet follows.
  - Not while editing.
- **The scrim covers the toolbar on a phone only while detail is open** (as in the prototype). Otherwise the
  toolbar stays usable.
- **The rotation fix lives in the shell** (a reveal after the resize settles), not in A1's anchoring. Open
  question 1 has the cleaner fix.
- **`overscroll-behavior: contain` on the inspector panel applies at every width**, not only below 900 px.

## 7. Final review (`final-reviewer`, on `6cf589b..HEAD`)

| # | Finding | Done |
|---|---|---|
| 1 | Opening the drawer or sheet with F or I below 900 px dropped focus to body (the tile went inert) | Fixed: focus moves to the tree's tab stop or the open rail tab; test asserts it |
| 2 | A compact drawer could stay over the editor's canvas, inert, without a scrim | Fixed: the drawer closes when the editor opens |
| 3 | JS (integer `innerWidth`) and CSS `max-width: 599px` disagree at fractional widths | Fixed: every breakpoint I touch, plus A3's `Column.module.css` (grant), uses `(width < 600px)` / `(width < 900px)`, which agrees with the floored width. A2's `Detail.module.css` already uses `[data-viewport]` |
| 4 | "Show info" from More: the opener (a menu item) is gone, so focus stayed on body | Fixed: falls back to the grid's focused tile |
| 5 | Close search in Safari: the empty box collapsed on blur before the click; Tab reached covered controls | Fixed: `onPointerDown` keeps focus, and the covered toolbar parts are hidden |
| 6 | Sheet drag: bubbling `transitionend`, a stale timer could close a reopened sheet, no `lostpointercapture`, other pointers | Fixed |
| 7 | The sheet's slide-up ignored reduced motion | Fixed: `--dur-2` (1 ms under reduced motion) |
| 8 | Two assertions couldn't fail (inline grid columns; toolbar height) | Fixed: box comparisons and overflow checks |
| 9 | Safe-area insets did nothing | Removed; CR-2 |
| 10 | VoiceOver may drop `font-size: 0` labels | Not verifiable here; on the iPad list (§8). Fallback: a visually hidden label in `SelectionActions.tsx` (B3's grant) |
| 11 | No handoff yet | This file |

## 8. On the iPad (and a phone)

1. **Portrait (834):** tap Search, type, tap ✕ in the box, then Close search: the keyboard comes up at once,
   and Close works on the first tap.
2. **Portrait:** open Folders, tap the scrim; open the Inspector, tap the scrim. Neither re-lays the grid,
   and the page never scrolls.
3. **Portrait with the Magic Keyboard:** focus a tile, press I. Focus is on the Info tab; arrows still move
   the grid's focus and the sheet follows. Esc puts focus on the tile you ended on. The same with F and the
   tree.
4. **Detail in portrait:** Info opens the sheet over detail, and Esc closes it.
5. **Rotate** with a tile focused far down the grid: it stays in view both ways, without a stutter.
6. **Landscape (1194):** nothing changed from M3.
7. **iPhone (or Safari's responsive mode at 390):**
   - the toolbar fits on one row;
   - More: sort, layout, sizes, info, theme, log out;
   - the sheet: drag its handle down with a finger (a short drag snaps back, a long one or a flick closes),
     and it scrolls without moving the page;
   - detail: full screen, swipe to step, Info opens the sheet;
   - a toast spans the width.
8. **VoiceOver (iPad or iPhone):** select two items. The selection bar's icon buttons read "Move to folder",
   "Edit details", "Download" and "Delete" (finding 10).
9. **Editor (once B1 is in):** the toolbar, folders, filter bar and detail fade to 45 % and ignore taps; the
   inspector works. In portrait the sheet sits beside the canvas without a scrim.

## 9. Integration notes

- **B1 (editor):**
  - below 900 px the inspector sheet stays open without a scrim while editing;
  - the canvas should leave room for it: 360 px on the right at 600–899, and the bottom 72 dvh on a phone;
  - on a phone B1 may want a shorter sheet while editing. Say so, and I'll add a `data-overlay` rule.
- **B2 (tray) and toasts:**
  - both sit bottom-right at ≥ 600 px;
  - on a phone, toasts are bottom-centre, full width less 16 px margins, and B2's tray spans the width there
    too;
  - at integration, stack them: toasts above the tray, e.g. a `--tray-h` the tray sets on `.app` and the
    notifications root offsets by. I'll do the shell or NotificationsHost side when B2 lands.
- **B4 (banners):**
  - the banners row is `auto` height above folders, centre and inspector;
  - on a phone, three banners eat the grid;
  - suggestion: B4 caps the row to one line per banner, or collapses it to one line ("2 more") below
    600 px.
  - Phone detail is `position: fixed; inset: 0`, so it covers the banners. That's intended, since detail is
    full screen.
- **B3:**
  - the phone selection bar's icon-only rule targets `.barAction`, so B3's Delete menu button should use that
    class;
  - the Trash bar's phone layout is B3's.
- **Mantine `user-select: none` on Button and ActionIcon:** I added none of my own. The new ActionIcons
  (Search, Close search, More) inherit Mantine's; the theme-wide fix covers them.

## 10. Proposed changelog

- Media manager: tablet layout. Search collapses to a button, and the folders and inspector slide over the
  grid with a tap-to-close backdrop.
- Media manager: phone layout. A one-row toolbar with a More menu, the inspector as a bottom sheet with a
  drag handle, full-screen detail with swipe, and full-width notifications.
- Media manager: rotating an iPad keeps the focused item in view.

## 11. Open questions

1. **Rotation anchoring.** The cleaner fix is in the grid: clamp the anchor's offset to the new viewport
   height in `GridView`'s re-layout effect (`scrollTopForAnchor` with a viewport parameter). With that, the
   shell's post-resize reveal in `useViewport.ts` can go. It's B2's grant this wave; worth a CR at
   integration?
2. **The desktop breadcrumb** (interaction-spec §6) isn't built. Should the phone's become a toolbar item at
   every width (M5)?
3. **Log out in More** on a phone. Is that acceptable, or should the account menu stay?

## 12. Commits

```
cf22107 fix(shell): drop safe-area insets until the page opts in
875c693 fix(shell): focus moves into a panel that took it; review fixes
c14e7b6 fix(phone): the sheet's drag survives interruptions
f901d72 fix(app): the phone toast query in range syntax (B6 grant)
14b67d7 fix(folders,grid,inspector): breakpoints in range syntax (B6 grant)
122c846 fix(filters): Close search works in Safari; the open box hides what it covers (B6 grant)
a083540 fix(shell): a closing panel gives focus to the grid's focused tile
7da715e fix(shell): no scrim over the editor's canvas below 900 px
825546e test(e2e): B6 responsive layouts (mock and live) and touch in WebKit
7950a92 fix(phone): the sheet's handle is a 24 px target
ac17af2 fix(shell): the centre is inert under the drawer's and sheet's scrim
a44c0a1 feat(shell): tablet and phone layouts, editor overlay, panel focus return
87cf704 feat(app): toasts span the width on a phone (B6 grant)
6754a6b feat(inspector): tabs along the phone sheet's top; contained panel scroll (B6 grant)
05962c6 feat(grid): tablet and phone toolbar controls, icon-only selection bar (B6 grant)
16de2e1 feat(filters): search collapses to a button below 900 px; phone filter bar (B6 grant)
a76b887 feat(phone): phone chrome: breadcrumb, More menu and the sheet's handle
```

Plus the commit that adds this handoff.
