# H4 handoff: accessibility pass

Branch `mm/h4`, from `mm/m5-int` (e71f395). Not pushed. Target: WCAG 2.2 AA. Axe already runs in both colour
schemes at every e2e checkpoint; this track covers what axe can't check: keyboard-only flows, focus order and
focus return, screen-reader semantics and announcements, and the criteria that need a real browser.

## 1. What works, and how to run it

```sh
dev/run test e2e-mock -- mock/keyboard-only.spec.ts mock/focus-order.spec.ts \
  mock/focus-order.webkit.spec.ts mock/screen-reader-semantics.spec.ts mock/display-adaptation.spec.ts
npm run test:browser -w client -- src/media-manager/core/ui/LiveRegion.browser.spec.tsx \
  src/media-manager/features/upload/upload.browser.spec.tsx
```

Mock URLs for checking by hand (mock dev server or the LAN HTTPS mock): `./`, `./?item=1085`,
`./?folder=trash&mock-scenario=trash`, `./?mock-scenario=plugin-update-available`, `./?mock-scenario=no-plugin`,
`./?mock-scenario=wp-unreachable`, `./?mock-scenario=large`, `./?mock-scenario=author`.

Reused: `expectNoAxeViolationsInBothSchemes` was left as it is (`e2e/support/axe.ts` didn't need a change); the
`png()` and `pickFiles()` upload helpers; the mock's `__wpuMock` hooks and scenario URLs; `announce()` and the one
live region; `useKeyLayer`, `confirm()` and `toast()` as they are.

## 2. Fixes (each its own commit, with a spec that fails without it)

| Commit | Area | What was wrong | Proven by |
|---|---|---|---|
| 6e9345e | upload tray | **Keyboard trap (2.1.2).** Tab past the tray's last control went to the browser's UI, the blur re-rendered the tray and its focus-keeping layout effect pulled focus back. The re-render now waits for the microtask that forgets the row | `upload.browser.spec.tsx` "lets the keyboard leave the tray past its last control"; `keyboard-only` upload flow |
| e1fa4f4, b75ef65 | inspector, toasts | **Focus obscured (2.4.11).** The tray and toasts cover the inspector's bottom; Tab landed on fields they hid. The panel has scroll padding and a trailing spacer from `--mm-tray-h` and a new `--mm-toasts-h` (published by `NotificationsHost`, which waits for Mantine's portal). Scroll padding at the top keeps focus below the sticky header | `focus-order` "nothing covers the focused control…" (checks the variable too) |
| b75b693, a629c33 | upload | **Status message (4.1.3).** A finished batch wasn't spoken (the tray isn't a live region). Now "Upload done: N files uploaded" or "N files uploaded, M failed", also when a likely duplicate is answered last | `upload.browser.spec.tsx` "says when a batch is done…"; semantics spec |
| 0f3b62d, dcf2a1d | live region | Two messages in the 60 ms clear window kept only the last, so a failure's reason was lost under the batch summary. `announce(message, { append: true })` now speaks after the pending message; everything else still replaces it (a held arrow in detail says only the last item) | `LiveRegion.browser.spec.tsx` |
| 52a8be7 | shell, folders | **No page heading (1.3.1, 2.4.6).** The wordmark is the page's h1 (screen-reader-only below 1200 px instead of `display: none`), the folder column's title an h2 like the inspector's | semantics spec "the library: landmarks, headings…" |
| 2099021 | app screens | The login, WordPress-unreachable and rejected-password screens had no landmark; `StateScreen` is a `main` | semantics spec "the login screen and every system screen…" |
| 14ad7a2, c1b23f8 | folders | **Focus lost (2.4.3).** A folder moved with Move to… into a closed folder left focus on the body. After the move the row gets focus if nothing has it (Move to… only, not a drag) | `keyboard-only` folders flow |
| fa82910 | folders | The folder menu re-focused its first item a frame late and undid an arrow pressed meanwhile (6 of 12 runs under load) | `keyboard-only` folders flow, `--repeat-each=12` |
| 2d298d1 | inspector | **WebKit:** the URL fields select their text on focus, and WebKit then doesn't scroll them into view; on an iPad-sized window Tab focused the File URL field below the fold. They reveal themselves now | `focus-order.webkit.spec.ts` |
| 4d44626, 2386d5e | theme | **Forced colours (2.4.7):** tile, tree-row and tray focus rings are box-shadows, which forced colours drop. Every `:focus-visible` gets a `Highlight` outline there | `display-adaptation` forced colours |
| f456d0d, 3e664a2 | shell | The folder resizer's 24 px target (2.5.8), **reverted** after the review: it covered the grid's gutter, where a wheel or a swipe no longer scrolled the grid. See open question 3 | — |

## 3. Tests

**Added** (mock project, Chromium unless named):

| File | Tests | Covers |
|---|---|---|
| `e2e/mock/keyboard-only.spec.ts` | 12 | Every task from a fresh load with no pointer event (a guard fails the test on any `pointerdown`/`mousedown`/`touchstart`/`wheel`): log out and in (wrong password first); onboarding and every plugin-state screen; search, sort, filters, Clear all, selection and Esc's two steps; peek and detail (step, Z, −, More menu, Esc layers); folders (open, N, R with Esc, ContextMenu key, Move to…, Delete, Esc back to the grid); M and Ctrl+Z; Trash (move, restore, Shift+Delete, Empty); inspector (A, a batch caption with Ctrl+Z, the alt-text pass); the image editor (crop and scale by keys, Enter saves, Ctrl+Z, Restore original's confirm); upload (U, Skip a duplicate, Retry, cancel, Tab out of the tray); `?` and Ctrl+K; the update icon's popover, the banner's toggle and dismissal, the offline Retry |
| `e2e/mock/focus-order.spec.ts` | 8 | Tab once round the grid, folders closed, detail, batch inspector, editor, Trash and phone: landmark order and the first stops in each; every stop's look changes with focus (2.4.7) and nothing covers it (2.4.11), also with the tray, an Undo toast and a banner |
| `e2e/mock/focus-order.webkit.spec.ts` | 2 | WebKit at 1194 × 834: the same walk; focus returns after Move to…, the sort menu and detail |
| `e2e/mock/screen-reader-semantics.spec.ts` | 10 | `toMatchAriaSnapshot` templates for landmarks and headings; grid, tree, filmstrip, menu and dialog states; read-only fields for an Author; `aria-rowcount`/`aria-rowindex` and `aria-setsize`/`aria-posinset` at 50 000 items with only a screenful mounted; the live region for select all, a delete and Undo, a move, uploads done and failed, offline and back, "Last item in this view" and every refused key |
| `e2e/mock/display-adaptation.spec.ts` | 10 | Reflow at 320 px and 200 % zoom (every stop reachable and in view, no page scroll), text spacing, target size (desktop, phone), motion (the detector sees motion without reduced motion, none with it), forced colours (focus on every stop, library and detail; selection on a tile and a filmstrip cell) |
| `e2e/support/focus.ts`, `e2e/support/live-region.ts` | — | Focus stop and landmark reading, the tab walk, focus-indicator and obscured checks, the pointer guard; the live-region recorder |
| `core/ui/LiveRegion.browser.spec.tsx` | 3 | Repeat, burst, append |
| `features/upload/upload.browser.spec.tsx` | +2 | Tab leaves the tray; batch-end announcements |

**Changed:** `shell/responsive.browser.spec.tsx` and `e2e/support/b6-responsive.ts` read the wordmark as the
h1 (screen-reader-only below 1200 px); `features/folders/contextmenu.browser.spec.tsx` clicks the "Folders"
heading instead of a `span`. **Removed:** none. Existing keyboard specs (b1 editor keys, b5 sheet and palette,
folders, keyboard.webkit) were not duplicated: the keyboard-only flows use those keys only on the way.

## 4. Gate

| Step | Result | Wall time |
|---|---|---|
| `npm ci` | ok, 0 vulnerabilities | — |
| `dev/run test all` | all passed: lint, typecheck, unit, plugin-static, plugin-contract, server-live, e2e-mock, e2e-live | 491 s |
| After the review fixes: `npm run check`, client typecheck, `npm run build`, server typecheck, `npm run test -w server` | passed (server 793 tests) | — |
| After the review fixes: `npm run test:browser -w client` | 70 files, 718 tests passed | ~60 s |
| After the review fixes: `dev/run test e2e-mock` | 177 passed | 2.2 min |
| `npm run budget -w client` | within budget | < 1 s |
| `dev/run test perf-tier` | not run: nothing performance-relevant changed | — |

`dev/run down` done (volumes kept).

Two harness notes, not product flakes: one client browser run failed to import `test/setup/browser.ts` right after
a file edit (Vite's dependency optimiser reloading on a cold start; the next run was fine), and one full client
run timed out initialising a test iframe while a parallel track's stacks held the load average near 8; the full
run afterwards passed 718 of 718. Both are test-infrastructure items for the next track that owns them.

**Bundle (gzip):** entry 69.83 kB before and after; initial media manager 167.38 kB → 167.53 kB.

## 5. Grants used, deviations and change requests

**Grant files touched** (`client/src/media-manager/`): `app/NotificationsHost.tsx`, `app/screens/StateScreen.tsx`,
`core/ui/LiveRegion.tsx`, `core/ui/announce.ts`, `features/folders/{Column.tsx,Column.module.css,ColumnMenus.tsx,actions.tsx}`,
`features/inspector/Inspector.module.css`, `features/inspector/info/{CopyButton.tsx,FileSections.tsx}`,
`features/upload/{Tray.tsx,runtime.ts}`, `shell/{Toolbar.tsx,Shell.module.css}`, `theme/theme.css`, and the specs
named above. Nothing under H5's perf grants (`features/grid/**`, `core/collection/**`, `MoveDialog*`).

**Deviation:** `e2e/support/b6-responsive.ts` is outside my ownership. The h1 fix changed what it reads (a 1 px
screen-reader-only heading counts as visible to Playwright), so I edited its two wordmark checks instead of
leaving the gate red; nobody else edits that file in this batch.

**CR-1 (bug found, not accessibility, outside the grant): Empty trash names a stale count.** After deleting from
the Trash, "Empty trash" asked "Delete all 2 items in the Trash permanently?" with 1 left: `emptyTrashNow()` reads
`getQueryData`, which returns the invalidated summary. `client/src/media-manager/features/trash/actions.ts`:

```diff
-    const summary =
-      queryClient.getQueryData(options.queryKey) ??
-      (await queryClient.fetchQuery(options))
+    // Refetches once a delete or restore has invalidated it.
+    const summary = await queryClient.fetchQuery(options)
```

## 6. `final-reviewer` findings

Fixed: the toast variable was never set (b75ef65); joining every live-region message read out held-arrow
bursts (dcf2a1d); a duplicate answered last announced nothing (a629c33); the widened resizer took the grid gutter's
scrolling (reverted, 3e664a2); a drag-and-drop now also took focus (c1b23f8); the forced-colours selection test
compared different thumbnails (13c345d); exact announcement checks could fail on joined text (dcf2a1d); two
assertions that couldn't fail and the login screen's landmark count (df8f165, 13c345d). Not changed: the fixed
waits that prove focus is *not* pulled back (100 ms) and the motion sampler's 500 ms (it must see the 260 ms morph);
both are commented. No process references were found in added code.

## 7. Accessible-name and structure changes (for H3's live specs)

- The toolbar wordmark "Media" is now `heading` level 1. Below 1200 px it is a 1 px screen-reader-only element,
  so `toolbar.getByText('Media')` is no longer hidden there; use the heading and its box.
- The folder column's title "Folders" (`#mm-folders-title`) is an `h2`; `getByText('Folders', { selector: 'span' })`
  no longer matches.
- The login, WordPress-unreachable and rejected-password screens are inside a `main` landmark.
- New live-region texts: "Upload done: N file(s) uploaded", "N files uploaded, M failed". Messages now replace an
  unspoken one unless appended.
- No control's name or role changed; the folder resizer is unchanged (reverted).

## 8. What to check on the iPad

- The VoiceOver script below.
- Safari's "Press Tab to highlight each item on a webpage" on, Magic Keyboard: Tab through the toolbar, folder
  column, grid and inspector; every stop shows a ring and nothing hides it, the File URL field included (it now
  scrolls into view).
- Focus after closing each dialog: Move to…, the delete confirms, the folder delete confirm, the shortcut sheet,
  the palette, Restore original.
- Upload a file plus a duplicate: Tab reaches Skip; after the last control Tab leaves the tray.
- A toast over the inspector while tabbing its fields: the field scrolls above the toast.

## 9. VoiceOver script (iPad Pro, Magic Keyboard and touch)

Turn VoiceOver on (Settings › Accessibility › VoiceOver, or triple-click the top button). Open the LAN mock at its
root. "VO" means Control+Option on the keyboard. Steps marked **(Safari)** are where Safari's tree is known to
differ from Chromium's, which the automated specs read.

| # | Do | VoiceOver should say (about) |
|---|---|---|
| 1 | Log out (Account › Log out). Swipe right to the username field | "Log in, heading level 1"; "Username, text field" |
| 2 | Type a name, Tab, type `wrong`, Return | "Wrong username or password." (an alert) |
| 3 | Fix the password, Return | The library loads; focus stays on the page |
| 4 | VO+U, Landmarks | banner, Folders (complementary), Media (main), Inspector (complementary) |
| 5 | VO+U, Headings | "Media" level 1, "Folders" level 2, "Info" level 2, "All files" level 3 |
| 6 | Tab to the grid | "workspace-glen-carrie-202.jpg"; **(Safari)** grid and row position may not be read; "row 1 of N" depends on Safari's support for `aria-rowcount` |
| 7 | → then X | Next file's name; "1 item selected"; the tile reads "selected" |
| 8 | Ctrl+A, then Esc | "All 93 items selected"; "Selection cleared" |
| 9 | Swipe to a tile with the missing-alt badge | Its file name, then after a pause "Alt text missing" (the description) |
| 10 | Return on a tile | Detail opens: "<title>, 2 of 93"; swipe to "Back to grid, button", the title "heading level 2" |
| 11 | → at the last item (End in the grid, Return, →) | "Last item in this view" |
| 12 | Hold → in detail | Only the item you stop on is spoken, not each one passed |
| 13 | Esc | Back in the grid on the last item viewed |
| 14 | I (if the inspector is closed), Tab into it | "Info, button, selected"; "Title, text field"; "Alt text, text field" |
| 15 | A, type, Cmd+Return | Focus in "Alt text"; "Alt text saved" |
| 16 | Tab to the tree, ↓ to "Brand", Return | "Brand, 1 file, level 1"; "selected" / "current"; the grid shows Brand **(Safari)** level and position in set may be read differently |
| 17 | → on "Blog" | "expanded" |
| 18 | N, type a name, Return | "New folder. Type a name, Enter to create, Escape to cancel."; "Folder “…” created" |
| 19 | Context menu key (or VO+Shift+M) on the new folder | "Folder <name>, menu"; "New subfolder N, menu item" |
| 20 | ↓↓ to "Move to… M", Return; type "Team", Return | Dialog "Move “<name>”"; combobox; "Moved “<name>” into “Team”. Undo available."; focus back on the folder |
| 21 | Delete, Tab to "Delete folder", Return | Dialog "Delete “<name>”?"; "Deleted “<name>”"; focus on a folder row |
| 22 | Esc | Focus back in the grid |
| 23 | U, choose a photo | The picker; "Uploading 1 file to “…”."; later "Upload done: 1 file uploaded" |
| 24 | Upload a file whose name is already in the library | "… may already be in the library. Choose in the upload tray"; Tab reaches "Skip" and "Upload anyway" |
| 25 | Tab past the tray's last button | Focus leaves the page (Safari's toolbar), not back into the tray |
| 26 | Delete on a tile (Trash on: `?mock-scenario=trash`) | Dialog "Move “…” to Trash?", focus on "Move to Trash"; Return: "Moved “…” to Trash. Undo available." |
| 27 | Cmd+Z | "Restored …" |
| 28 | Delete with the Trash off (`?mock-scenario=normal`) | "Trash is off — use Shift+Delete to delete permanently" |
| 29 | Tab to the tree's "Trash", Return; Tab to a trashed item, X, Tab to "Restore" | "Trash, heading level 2"; "Restored …" |
| 30 | ? then Esc | "Keyboard shortcuts" dialog; focus back where it was |
| 31 | Cmd+K, type "square", Return | "Command palette" dialog; the layout changes; focus back |
| 32 | Rotor › Form controls on the update banner (`?mock-scenario=plugin-update-available`) | "Plugin update available, button" in the toolbar; Return opens its popover, Esc returns to it |
| 33 | Touch: swipe through the toolbar on a phone-width window | Every button has a name (Search, Upload, Folders, More) **(Safari)** |

## 10. WCAG 2.2 AA conformance

Checked by: **axe** (both schemes at every e2e checkpoint), **test** (the specs above), **manual** (reading
code and behaviour), **design** (the token contrast report). Result: Pass, Partial or Fail.

| Criterion | How | Result |
|---|---|---|
| 1.1.1 Non-text content | axe; semantics spec (tile names, alt text in the stage image, icons hidden) | Pass |
| 1.2.1–1.2.5 Time-based media | manual: the media are users' uploads, the app adds none | N/A |
| 1.3.1 Info and relationships | axe; semantics spec (landmarks, headings, grid, tree, menus, dialogs); fixes 52a8be7, 2099021 | Pass |
| 1.3.2 Meaningful sequence | focus-order spec | Pass |
| 1.3.3 Sensory characteristics | manual: instructions name controls, not shapes or places | Pass |
| 1.3.4 Orientation | existing responsive spec (rotation) | Pass |
| 1.3.5 Identify input purpose | manual: login `autocomplete=username/current-password` | Pass |
| 1.4.1 Use of colour | manual and forced colours test: selection has the ring, shrink and check; badges have icons | Pass |
| 1.4.2 Audio control | manual: nothing plays by itself | Pass |
| 1.4.3 Contrast (minimum) | axe both schemes; design (hover sweep) | Pass |
| 1.4.4 Resize text | display spec at 200 % | Pass |
| 1.4.5 Images of text | manual | Pass |
| 1.4.10 Reflow | display spec at 320 px | Pass |
| 1.4.11 Non-text contrast | design (token report, focus ring 3:1); manual | Pass |
| 1.4.12 Text spacing | display spec | Pass |
| 1.4.13 Content on hover or focus | existing tooltip specs (Esc hides, D74 behaviour); manual | Pass |
| 2.1.1 Keyboard | keyboard-only spec, now with Move up in the folder menu, the width presets and the crop's X and Y (D108) | Pass |
| 2.1.2 No keyboard trap | focus-order and keyboard-only specs; fix 6e9345e | Pass |
| 2.1.4 Character key shortcuts | manual: single-letter shortcuts (F, I, E, A, N, R, M, U, X, L, Z, G, ?) work page-wide and can't be turned off or remapped | **Accepted exception** for 1.0 (D107) |
| 2.2.1 Timing adjustable | `toast.browser.spec.tsx` (the timer waits while hovered or focused), `undo.spec.ts` and `commandUi.browser.spec.tsx` (Ctrl/Cmd+Z and the palette's "Undo: …" after the toast closed, until the next undoable change) (D109) | Pass |
| 2.2.2 Pause, stop, hide | manual: skeleton shimmer stops when loaded and with reduced motion | Pass |
| 2.3.1 Three flashes | manual: one fade | Pass |
| 2.4.1 Bypass blocks | semantics spec: landmarks and headings | Pass |
| 2.4.2 Page titled | manual: "WP Media Uploader" | Pass |
| 2.4.3 Focus order | focus-order and keyboard-only specs; fixes 14ad7a2, fa82910; Esc out of an inspector field returns to the tile, the stage or the crop box (`fieldEscape.browser.spec.tsx`, D110) | Pass |
| 2.4.4 Link purpose | axe; manual | Pass |
| 2.4.5 Multiple ways | manual: one view; search, folders and the palette | N/A |
| 2.4.6 Headings and labels | semantics spec | Pass |
| 2.4.7 Focus visible | focus-order (Chromium, WebKit) and forced colours; fix 4d44626 | Pass |
| 2.4.11 Focus not obscured (minimum) | focus-order spec with tray, toast and banner; fixes e1fa4f4, b75ef65, 2d298d1 | Pass |
| 2.5.1 Pointer gestures | manual: pinch has Z, +/−, the Zoom button; swipes have Prev/Next; the sheet has its scrim | Pass |
| 2.5.2 Pointer cancellation | manual: actions on click (up) | Pass |
| 2.5.3 Label in name | axe (`label-content-name-mismatch`, which only checks text inside the control); semantics spec. axe can't see a visible label beside a field: the image editor's W, H, X and Y fields were named "Crop width in pixels" and so on without their visible letter, found in the integration review and fixed (names now start with it, e.g. "W, crop width in pixels") | Pass (after that fix) |
| 2.5.4 Motion actuation | none used | N/A |
| 2.5.7 Dragging movements | keyboard-only spec and browser specs: Move to… for media and folders, Move up / Move down for folder order, Column width presets in Folder options, the crop's X and Y fields (D108) | Pass |
| 2.5.8 Target size (minimum) | display spec (desktop, phone); the 7 px folder resizer meets the criterion's "equivalent" exception through the Column width presets (D108) | Pass |
| 3.1.1 Language of page | axe (`lang="en"`) | Pass |
| 3.2.1 On focus, 3.2.2 On input | manual: focus moves the inspector's subject, no change of context | Pass |
| 3.2.3, 3.2.4 Consistent navigation and identification | manual | Pass |
| 3.2.6 Consistent help | manual: `?` and the palette everywhere | Pass |
| 3.3.1 Error identification | keyboard-only (login alert); semantics (save failures spoken) | Pass |
| 3.3.2 Labels or instructions | axe; manual | Pass |
| 3.3.3 Error suggestion | manual (refusals say what to do) | Pass |
| 3.3.4 Error prevention | manual: confirms, Trash, Undo | Pass |
| 3.3.7 Redundant entry | none | N/A |
| 3.3.8 Accessible authentication | manual: paste and password managers work, no cognitive test | Pass |
| 4.1.2 Name, role, value | axe; semantics spec | Pass |
| 4.1.3 Status messages | semantics spec; fixes b75b693, a629c33, dcf2a1d | Pass |

Unavailable keys (a command that can't run here, e.g. `A` on a video, `X` with nothing focused, Ctrl+Z with
nothing to undo) do nothing for everyone, silently, as for sighted users; keys that refuse with a reason all say it
through the live region (tested). That met the M4 carry-over, so the dispatcher is unchanged.

## 11. Open questions for the owner

**Decided at integration (2026-12-09):** 1 → D107 (shortcuts stay; 2.1.4 accepted), 2 and 3 → D108 (Move up / Move
down, width presets and the crop's X and Y; the resizer itself unchanged), 4 → D109, 5 → D110. 6 needs nothing.

1. **Single-letter shortcuts (2.1.4, level A).** They work anywhere on the page, so speech-input users can trigger
   them by accident. *Recommended:* a "Single-key shortcuts" switch in the `?` sheet (stored per browser, on by
   default); off, only Ctrl/Cmd shortcuts and the components' own keys (grid arrows, tree, menus) remain. Small in
   the dispatcher (`decideKey` checks it for bindings without `mod`).
2. **Reordering folders without dragging (2.5.7, 2.1.1).** Move to… nests a folder but can't place it among its
   siblings. *Recommended:* "Move up" and "Move down" in the folder context menu (hidden when FileBird Pro sorts by
   name), with the existing Undo toast; `moveFolderTo` already takes a position.
3. **The folder resizer: 7 px wide, drag or keys only (2.5.8, 2.5.7).** Widening it over the grid's gutter took
   that strip's scrolling. *Recommended:* widen only to the column's side (tree rows end 8 px before the border),
   accept the remaining gap under 2.5.8's spacing rule after checking, and add width presets ("Narrow / Default /
   Wide") to Folder options for 2.5.7; the crop box's position likewise gets numeric X/Y fields beside W×H.
4. **Undo's 8 s (2.2.1).** *Recommended:* keep the latest change undoable with Ctrl+Z after its toast closes (until
   the next change), and pause a toast's timer while it has focus, not only on hover.
5. **Esc in an inspector field** leaves focus on the page body (keys still work there). *Recommended:* return focus
   to the grid's focused tile, as Esc in the tree does.
6. **The inspector's summary is reached by Shift+Tab:** Tab passes the grid first, and focusing a tile makes the
   inspector show that item. Fine as is; the palette also has "Start alt-text pass". Recorded so it isn't mistaken
   for a bug.

## 12. Proposed changelog lines

App: "Accessibility: the keyboard can always leave the upload tray; focused fields stay clear of the tray and
toasts; finished uploads are announced; the library has a page heading; keyboard focus shows in forced-colours
mode; Tab reaches the File URL field on iPad." Plugin: none.

## 13. Commits

`git log --oneline mm/m5-int..mm/h4`, oldest last:

```
df8f165 test: the login screen has one main landmark; drop an assertion that couldn't fail
c1b23f8 fix(folders): give the moved row focus only after Move to…, not after a drag (H4 grant)
a629c33 fix(upload): announce the batch's end after its last duplicate is answered too (H4 grant)
dcf2a1d fix(ui): join live-region messages only when asked to (H4 grant)
13c345d test: exempt the folder resizer from the target-size check; prove forced-colours selection on the same tile and cell
b75ef65 fix(app): publish the toasts' room once Mantine's portal has mounted them (H4 grant)
3e664a2 revert: the folder column's resizer back inside the column (H4 grant)
2386d5e refactor(theme): the forced-colours focus outline by specificity, not !important (H4 grant)
1dada0a test: reflow, zoom, text spacing, target size, motion and forced colours
4d44626 fix(theme): show keyboard focus in forced colours (H4 grant)
f456d0d fix(shell): give the folder column's resizer a 24 px target (H4 grant)
213eb3c test: every task from the keyboard alone
177662a test: tab order and focus return in WebKit at the iPad's width
2d298d1 fix(inspector): scroll the File URL field into view when Tab reaches it (H4 grant)
fa82910 fix(folders): don't undo an arrow pressed as the folder menu opens (H4 grant)
14ad7a2 fix(folders): keep the keyboard on a folder moved with Move to… (H4 grant)
0d3567a test: the login and system screens are one main landmark with one h1
2099021 fix(app): put the login and connection screens in a main landmark (H4 grant)
7f455d2 test: what a screen reader gets: landmarks, headings, states and announcements
baf47aa test: the responsive spec reads the wordmark as the page heading
52a8be7 fix(shell): give the library a page heading and the folder column its heading (H4 grant)
0f3b62d fix(ui): speak every message that reaches the live region together (H4 grant)
b75b693 fix(upload): announce when a batch of uploads is done (H4 grant)
e98a6d1 test: tab order, focus indicators and obscured focus on the main screens
e1fa4f4 fix(inspector): keep a focused control clear of the tray and toasts (H4 grant)
6e9345e fix(upload): let Tab leave the upload tray past its last control (H4 grant)
```

Plus the commit adding this note.
