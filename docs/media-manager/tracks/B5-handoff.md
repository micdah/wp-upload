# Track B5 (M4) handoff: shortcut sheet and command palette

Branch `mm/b5`, from `6cf589b` (`feature/media-manager` with the wave B briefs and the bootstrap
concurrency contract). No grants used, no change to core, the shell or the contracts.

## 1. What works

Run the mock: `npm run dev:mock -w client`, then open `./?view=library` (any scenario; the folder
parts need FileBird, e.g. `?view=library&mock-scenario=no-filebird` shows them gone).

- **`?` sheet** (system.md §4, S16). Built from `sheetBindings({ filebird })` each time it opens:
  - groups in the fixed order Navigate, View, Select, Panels, Files, Edit, Folders, General, then any
    other group;
  - one row per action with every chord: hidden bindings join the row of a visible binding with the
    same command and arguments, else the same command and label ("Move focus: ← or → or ↑ or ↓",
    "Back to grid (detail): Esc or G", "Page up / down: PgUp or PgDn"). D81's `Backspace` aliases
    land in the Delete rows whether B3 registers them hidden or with the same label;
  - "(detail)" on detail-mode rows; keys as ⌘/Ctrl, ⇧/Shift, ← → ↑ ↓, Esc, Del, Space, Menu, PgUp/PgDn,
    and ⌫ for Backspace on a Mac;
  - the Mouse group written for D75 (click or tap focuses, Cmd/Ctrl-click toggles, Shift-click
    selects the range from the focused item, double-click or double tap opens, a tap on a showing
    check circle toggles, drag tiles onto a folder (FileBird only), drop files to upload);
  - the US/Danish footer; a Mantine modal with its focus trap; Esc or `?` closes it, Mod+K swaps it
    for the palette, focus goes back to where it was.
- **Mod+K palette**: a Spotlight-style field 10 dvh from the top (full screen below 600 px). A
  combobox with `aria-activedescendant` over a listbox with Actions, Go to folder and Media groups;
  ↑/↓ and Tab/Shift+Tab move (wrapping), Enter or a click/tap runs, Esc and Mod+K close. It closes
  first, puts focus back where it was, then runs the choice in the next frame.
  - **Actions** are the command registry: every implemented command whose `commandAvailability` is
    ok, with its label and the chord that works in the current mode. Commands that need arguments come
    through their bindings ("Larger thumbnails", "Zoom in", "Delete from library") or not at all
    (`argumentCommands.ts`). Download and Delete only with a target (`currentItemTargets()`), with the
    count as the hint. Hidden: `palette.open` and `folders.context-menu`.
  - **Palette-only actions** write URL state (replace): `Filter: Images / Video / Audio / Documents`,
    `Filter: All types`, `Filter: Missing alt text` and its inverse, `Sort: …` for every other order,
    `Clear filters` (keeps folder and sort, like the filter bar's). None in the Trash.
  - **Go to folder**: All files, Uncategorized and every folder depth-first, the parent path as the
    hint ("Blog / 2026"); none without FileBird. Sets `?folder=` (replace) and announces it.
  - **Media** from two characters: `collection?q=` over All files without filters, debounced 150 ms,
    its own query key (`['library', 'command-ui', 'media', q, 6]`), TanStack's signal passed on so a
    superseded search is cancelled; the first 6 hydrated with `items?ids=` (cached tiles reused):
    title, file name and folder as the hint, a 32 px thumbnail or a kind icon. Opening one clears what
    would hide it (`reveal.ts`: the folder if the item isn't in it, the search, and each filter the
    item fails; everything if none explains it), then runs `detail.open { id }`.
  - **Ranking** (`rank.ts`, pure): fuzzy subsequence, exact substrings and word starts first,
    highlighted label matches; hint and keyword matches count a quarter and only as substrings; caps
    Actions 8, Folders 5, Media 6; with no query the common actions (`COMMON_ACTIONS`) and All files,
    Uncategorized and the top-level folders; "No matches for “…”" (or "Searching…" while media may
    still come).
- **Small screens**: one column below 600 px (both), full-screen palette, options 44 px tall, the
  field at 16 px (no iOS zoom), `inputMode="search"`, `enterKeyHint="go"`, focused in a layout effect
  so it is in the same task as the opening key or tap; `touch-action: manipulation` on options and the
  field; no `user-select: none` (the list is `data-mm-no-select`); the sheet's scroller and the list are
  positioned, `overscroll-behavior: contain`.

## 2. Commands are the contract

`features/command-ui/argumentCommands.ts` lists every declared command that can't run without an
argument, each `'bindings'` or `'never'`. Its type is computed from `CommandMap`, so **a track that
declares such a command (module augmentation) without listing it fails `npm run typecheck -w
client`**; `test.*` names (spec-only declarations) are excluded. `commands.browser.spec.tsx` mounts the
whole app and checks, in the grid (with focus and a selection) and in detail mode, that every
implemented command not on the list answers `commandAvailability()` without arguments (that catches
`detail.step`), and that the list names only declared commands. Run both again at integration:

```sh
npm run typecheck -w client
cd client && npx vitest run --project browser src/media-manager/features/command-ui/commands
```

Today's list: `grid.move-focus`, `detail.step`, `inspector.open-tab`, `upload.retry` (never);
`grid.density-step`, `detail.zoom-step` (bindings).

## 3. Tests

- Unit (`*.spec.ts`, 48 tests): `keys` (labels per platform), `sheetModel` (group order, rows and
  chords from `DEFAULT_BINDINGS`, D81 aliases hidden or labelled, folder keys only with FileBird, the
  Mouse rows), `rank` (matching, word starts, highlights, hints/keywords, ties, caps), `sources`
  (actions from a fake registry, arguments through bindings, unavailable and throwing `available()`,
  targets, chords per mode, URL actions, suggestions, folders depth-first with paths, grouped results
  with highlights, and the < 5 ms per keystroke budget: the median over every prefix of a 20-character
  query of building every source and ranking it, 300 folders and 80 commands), `reveal`.
- Browser (`*.browser.spec.tsx`, 15 tests, `failOnReactWarnings()`): the sheet (groups, chords,
  "(detail)", Ctrl, folder keys, keys don't reach the keymap, Esc/`?` close, focus return, Mod+K swap,
  no FileBird); the palette (ARIA, suggestions, ↑/↓/Tab/Shift+Tab with wrap, Mod+K close and focus
  return, an action, URL actions replace without a history entry, a folder with its path, a media item
  the type filter hides, no matches, Delete only with a target); the command contract.
- e2e, mock and live (`e2e/support/b5.ts`, both schemes, axe on the open sheet, the palette's
  suggestions and its media results): the sheet by keyboard with focus return; an action; a nested
  folder (`Spring campaign` / `Blog / 2026` in the mock, `Belts` / `Products / Accessories` in the
  `small` seed); a PDF the `type=video` filter hides (`annual report`). Only the URL changes.
- WebKit on the iPad profile (`e2e/mock/b5-touch.webkit.spec.ts`): a tap on an option runs it; options
  are `user-select: auto` and `touch-action: manipulation`; the field is 16 px; at 390 px the sheet is
  one column, the palette is full width and options are ≥ 44 px.

## 4. Gate

All on the shared 16-core machine, heavy steps under `flock /tmp/wpu-heavy.lock`. Docker was available.

| Step | Result |
|---|---|
| `npm ci` | ok |
| `npm run check` | clean (589 files) |
| `npm run typecheck -w client -w server -w e2e` | clean |
| `npm run build` | ok |
| `npm run test -w server` | 40 files, 828 tests passed |
| `npm run test -w client` ×2 | 108 files, 1370 tests passed, twice in a row at `4025bb8` (see open question 4) |
| `npm run budget -w client` | within budget, 148.86 kB (section 5) |
| `npm run build -w plugin` | ok |
| `dev/run up test`, `dev/run seed small` | ok |
| `dev/run test plugin-static` | ok (PHPStan, no errors) |
| `dev/run test e2e-mock` | 102 passed (incl. B5's 8 and the WebKit 2) |
| `dev/run test e2e-live` | 56 passed (incl. B5's 8) |
| `dev/run down` | done, volumes kept |

`plugin-contract` and `server-live` not run: no backend change.

## 5. Bundle (D82 share 0.10 kB)

Measured with `npm run budget -w client` on this machine (gzip, kB of 1000 bytes):

| | Before (`6cf589b`) | After (`mm/b5`) | Delta |
|---|---|---|---|
| Initial media-manager chunk | 148.721 | 148.864 | **+0.143 kB** (share 0.10) |
| Lazy `Dialogs` chunk (sheet + palette) JS | – | 8.31 | |
| Lazy `Dialogs` chunk CSS | – | 1.50 | |

The sheet and the palette are **one** lazy chunk (`Dialogs.tsx`), not two; per-file split inside it:
`Sheet.tsx` + `sheetModel.ts` ≈ 2 kB, `Palette.tsx` + `sources.ts` + `rank.ts` + `reveal.ts` +
`core/data/command-ui.ts` ≈ 6 kB, shared helpers ≈ 0.3 kB (measured as separate chunks before merging
them).

**Over the share by ~0.04 kB. What I tried:**

- Rolldown (Vite 8) splits a module out of the initial chunk into a chunk of its own whenever a lazy
  chunk imports it and its set of importing entries no longer matches the shared group it sat in. The
  first version cost **+1.1 kB**: `core/state`, `keymap/bindings`, `ui/announce` and Mantine's
  notifications store became four new initial chunks. Fixes, in order:
  - `announce`, `isMacPlatform`, `listBindings` and `sheetBindings` reach the dialogs through a
    `shared` prop from `index.tsx` instead of imports (index.tsx already has them for free);
  - Sheet.tsx bare-imports `core/collection/hooks` so `core/state` keeps its group (+0.27 kB without);
  - Palette uses its own copy of the folder-tree query options (same key, same options) so
    `folderTree.ts` isn't split out of the folder column's chunk;
  - one lazy chunk instead of two: two made a third for what they share, and every lazy chunk adds
    its hashed file name to the initial chunk's preload map;
  - a plain `<kbd>` instead of Mantine's `Kbd` (it became a shared chunk with the Move to… dialog).
- What's left: `index.tsx` itself (two `implementCommand`, the lazy component, the `shared` object,
  ~0.11 kB) and the idle prefetch the final review asked for (~0.03 kB).
- Measurements move by ±0.01–0.015 kB between builds because the hashed file names in the preload map
  change with content; a lesson for whoever balances the budget at integration.
- Cheaper options I didn't take: drop the idle prefetch (−0.03 kB, but keys typed right after the
  first ⌘K reach the keymap) or reimplement `sheetBindings` in the lazy chunk (≈ −0.01 kB, but
  duplicates A3 CR-5).

## 6. Change requests, deviations, open questions

**Grants:** none. **Change requests:** none required.

**Deviations:**

1. **One lazy chunk** for the sheet and the palette (section 5), where plan §9 lists them as
   separate nested chunks.
2. **Media search starts at two characters**, not one: one character matches most of the library and
   costs a full `collection?q=` (~180 ms p95 at 50k) for nothing useful.
3. **Hidden bindings appear in the sheet's rows.** The brief says "built from `sheetBindings`"; the
   rows are, but `sheetBindings` drops hidden bindings, and "Move focus: ← or → or ↑ or ↓" needs them,
   so the chords also come from `listBindings()` (a hidden binding never gets a row of its own).
4. **The palette never lists `folders.context-menu`** (it opens a menu at a tree row's place), besides
   `palette.open` itself; and the URL actions are left out in the Trash view.
5. **`items.delete` and `items.download` need a target** even when their own `available()` says ok
   (A3's in-folder `items.delete` doesn't check for targets).
6. **`revealPatch` always clears a month filter** when the item is hidden (`uploadedAt` is UTC, the
   filter the site's zone) and **always clears the search** (the server decides what `q` matches).

**Open questions:**

1. **A touch entry point for the palette.** Nothing in the shell runs `palette.open` without a
   keyboard, so on a phone (or an iPad without its keyboard) the palette is unreachable and the "field
   brings up the software keyboard" requirement can't show. If the owner wants one, it is B6's
   (`shell/**`), e.g. a `CommandIconButton command='palette.open' label='Search and commands'
   icon={<SearchIcon size={20} />}` in the phone chrome. The palette focuses its field in a layout
   effect in the same task as the opening tap (with the chunk prefetched), which iOS needs.
2. **Upload files from the palette on WebKit** (final review, finding 2): the chosen entry now runs in
   a microtask after the palette closes, to stay inside the key's or tap's user gesture, which WebKit
   needs to open B2's file picker. Worth an integration e2e on WebKit once B2 is in
   (`page.waitForEvent('filechooser')` after choosing "Upload files").
3. **Labels** come from each command (`Toggle light / dark theme` for `theme.toggle`). If the owner
   prefers "Switch to dark theme", that's a label change in `app/providers.tsx`'s `implementCommand`
   (orchestrator-owned); "switch theme" already finds it through the palette's keywords.
4. **Flaky timing specs under load, not B5's:** in the full client runs after the final-review commit,
   `test/spikes/c1/VirtualJustifiedGrid.browser.spec.tsx` (focus kept on width change) failed once and
   `features/grid/perf.browser.spec.tsx` (layout and scrolling budgets) once, each passing alone and
   in the other run. The next two full runs, and both runs before the review fixes, passed fully.

## 7. Final review

`final-reviewer` (Opus, effort high) on `git diff 6cf589b..HEAD` at `4cce1bb`, with the brief and
these rules as the plan. Twelve findings; all fixed in `4025bb8` except where noted:

| # | Finding | Action |
|---|---|---|
| 1 | The lazy chunk is never prefetched: keys typed right after the first ⌘K reach the keymap (`L`, `A` …) | Fixed: idle prefetch in `CommandLayer` (+0.03 kB) |
| 2 | Running the choice in `requestAnimationFrame` may lose WebKit's user gesture (B2's file picker) | Fixed: a microtask after the close; integration e2e suggested (open question 2) |
| 3 | `scrollIntoView` on every render yanked a list being scrolled | Fixed: depends on the active key only |
| 4 | IME: Safari's committing Enter has `isComposing` false | Fixed: also `keyCode === 229`, as the dispatcher |
| 5 | A press on a heading or empty text moved focus off the field | Fixed: `preventDefault` on mousedown in the dialog except the field |
| 6 | Media results not rev-dependent, `staleTime` 30 s | Fixed: `staleTime: 0` (no extra initial-chunk import) |
| 7 | `revealPatch` over-clears while the view loads; month in UTC vs site zone | Fixed: nothing unexplained cleared while unsettled; month always cleared |
| 8 | Media rows flicker per debounced key | Fixed: `placeholderData: keepPreviousData` |
| 9 | No-matches silent for screen readers; a `<p>` inside the listbox | Fixed: announced after 500 ms; text moved out |
| 10 | Timing test covered `rank()` only; contract test names over-claim | Fixed: the timing covers `commandActions`, `urlActions`, `folderEntries`, `paletteResults`; names and comments say what is checked |
| 11 | Dead CSS in Sheet.module.css | Fixed |
| 12 | "Showing …" announced for the folder already shown | Fixed: early return, as A3's `openFolder` |

## 8. What to check on the iPad

- `?` with the Magic Keyboard: the sheet opens, scrolls with the trackpad and arrow keys once
  focused, Esc and `?` close it, focus is back on the tile (arrows work at once).
- `⌘K`: the palette opens with the caret in the field; type, ↑/↓, Enter; ⌘K and Esc close it; the
  grid has the keyboard again after it closes.
- A trackpad click and a finger tap on an option both run it; nothing gets text-selected by quick taps
  on the list; the page never scrolls or zooms under the palette.
- Open a PDF from Media while a type filter hides it: the filter goes, detail opens on it, Back
  returns to the grid with the filter cleared.
- Portrait and phone widths: one column, the palette full screen, the sheet's footer readable.

## 9. Changelog lines (proposed)

- The `?` key shows every keyboard shortcut, grouped, with the mouse and touch gestures.
- Ctrl+K (⌘K on a Mac) opens a command palette: run any action, jump to a folder, filter and sort, or
  find a file by name and open it, even when the current filters hide it.

## 10. Commits

`mm/b5` (never pushed), on `6cf589b`:

- `19d211e` feat(command-ui): shortcut sheet and command palette
- `4cce1bb` fix(command-ui): dialog layout, a focusable sheet scroller, phone checks
- `4025bb8` fix(command-ui): final-review findings
- docs: B5 handoff (this note, the last commit)
