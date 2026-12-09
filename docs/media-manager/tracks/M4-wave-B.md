# Wave B (M4): rules shared by tracks B1–B6

Read this together with [README.md](README.md) and your own brief ([B1](B1.md), [B2](B2.md), [B3](B3.md),
[B4](B4.md), [B5](B5.md), [B6](B6.md)). Wave B completes the v1 feature set on top of wave A and the M3
feel-review fixes ([M3-integration.md](M3-integration.md), [M3F-integration.md](M3F-integration.md)). The six
tracks run in parallel, each in its own worktree on `mm/b<n>`, branched from `feature/media-manager` at or
after `1882a91` (M3 landed there) and the commit that adds these briefs.

## Read first

- **Plan §0, all decisions D1–D85.** Later rows supersede earlier ones and the design docs: D68 replaces D53,
  D75 replaces D69 and the second half of D73. Where a spec and §0 disagree, §0 wins. Especially relevant to
  wave B: D1c, D8, D9, D12, D19, D20, D24, D31, D33, D35–D38, D43, D48, D49, D51, D54, D55, D61, D63–D65,
  D68, D72–D75, and the wave B planning decisions **D76–D85** (summarised at the end of this page).
- **Plan** [§4](../implementation-plan.md) (ownership, foundation APIs, change control), §7 (the M4 row),
  §8 (testing) and §9 (performance).
- **Design:** [interaction-spec.md](../design/interaction-spec.md) (§6–§8, §10, §13),
  [specs/system.md](../design/specs/system.md), [specs/inspector.md](../design/specs/inspector.md) §6,
  [screens.md](../design/screens.md) S11–S17, [design-system.md](../design/design-system.md), and the
  prototype's `design/prototype/js/features/{editor,system}-*.js` as the behavioural reference (not code to
  port, except B1's geometry).
- **Contracts:** [server-api.md](../contracts/server-api.md) and [plugin-api.md](../contracts/plugin-api.md),
  plus `shared/library-api.ts` and `shared/plugin-api.ts`.
- **The frozen core API:** [M2-slice-handoff.md](M2-slice-handoff.md) §3, with the signatures in
  [F1-handoff.md](F1-handoff.md) §2 and [F2-handoff.md](F2-handoff.md) §2, plus the additions below.
- **Lessons:** [M3-integration.md](M3-integration.md) §2–§5 and §8–§9, [M3F-integration.md](M3F-integration.md),
  [m3f-client-handoff.md](m3f-client-handoff.md) §1 and §9, [m3f-click-handoff.md](m3f-click-handoff.md)
  §9–§12, and the wave A handoff of every area you touch ([A1](A1-handoff.md), [A2](A2-handoff.md),
  [A3](A3-handoff.md), [A4](A4-handoff.md)).

### Core additions since the M2 freeze

| API | Where | Use |
|---|---|---|
| `currentItemTargets()` | `core/collection/hooks.ts` | The one source of "current item" targets: the selection, else the focused item; in detail mode always the item on stage (D73) |
| `useTargets()`, `useInspectorTargets()` | `core/collection/hooks.ts` | The same in React; the inspector's variant follows the stage |
| `beginItemWrite(queryClient, ids)`, `ownWriteRecently()` | `core/data/itemWrites.ts` | Record every write that changes an item (D64, below) |
| `centerApi.flashItems(ids)` | `core/collection/centerApi.ts` | The "just changed" flash from anywhere |
| `applyJobItem()`, `applyItemSnapshots()` | `core/data/results.ts` | Put a job's or a mutation's items into every cache |
| `bulkDelete`, `bulkRestore`, `bulkRegenerate`, `emptyTrash`, `runChunked` | `core/data/bulk.ts` | Client chunking with progress (D24) |
| `libraryApi.*` | `core/data/api.ts` | Every route in server-api.md, including `editImage`, `undoImageEdit`, `restoreImage`, `replaceImage`, `regenerate`, `jobs`, `trash`, `restoreFromTrash`, `emptyTrashStep`, `deleteItems`, `usage`, `uploadJobs`, `cancelUpload`, `uploadCheck`, `downloadUrl()`, `pluginDownloadUrl()` |
| `sheetBindings({ filebird })` | `core/keymap/bindings.ts` | What the `?` sheet lists (A3 CR-5) |
| `noSelectProps`, `installSelectionGuard` | `core/ui/noSelect.ts` | Chrome that must not start a text selection |
| `pressTarget`, `pressPointerType`, `usePointerKind`, `isDoubleTap` | `core/ui/{pressTarget,pointerKind,taps}.ts` | WebKit's retargeted taps, pointer kind from the press, the one double-tap rule |
| `lockPageOverscroll()` | `core/ui/pageOverscroll.ts` | The page never scrolls or overscrolls vertically (installed by the runtime) |
| `registerEditPanel`, `setEditUnsaved` | `features/inspector` (index) | B1's hooks into the Edit tab (A4 CR-4) |
| `setTrashRowCount()` | `features/folders/trashRow.ts` | B3's Trash row count (A3 CR-6). Import this file directly, not the folders index |

## Ownership

- **You own** `client/src/media-manager/features/<your area>/**` plus your per-track files:
  - `client/src/media-manager/core/data/<area>.ts` (your queries and mutations);
  - `client/src/media-manager/mocks/handlers/<feature>.ts` (MSW overrides; they match before the core
    routes, see `mocks/handlers.ts`);
  - `e2e/mock/b<n>*.spec.ts`, `e2e/live/b<n>*.spec.ts` and `e2e/support/b<n>*.ts`;
  - your handoff, `docs/media-manager/tracks/B<n>-handoff.md`.
- **Frozen, owned by the orchestrator:** `core/`, `app/`, `shell/`, `theme/`, `mocks/` outside your handler
  file (the fake, the scenarios, the routes), `shared/`, the contracts, `server/`, `plugin/`, `dev/`, the
  package files, and the **wave A feature folders** (`features/{grid,filters,peek,detail,folders,inspector}`).
  Changes there go as change requests (below), except the grants in the next table.
  - Module augmentation of `CommandMap` (`core/commands/registry`) and `OverlayRegistry`
    (`core/state/store`) from your own files is allowed. That is how you add commands.
- **Grants.** These files outside your folder are yours to edit for the stated purpose only. Each file has
  exactly one owner, so no two tracks edit the same file. Commit a granted change separately, with the
  grant in the subject (`feat(grid): pending upload tiles (B2 grant)`), so integration can review it.

  | File(s) | Track | Only for |
  |---|---|---|
  | `core/state/store.ts`, `core/state/store.spec.ts` | B1 | A leave guard for the Edit tab (the discard prompt) |
  | `core/uploads/pending.ts` (new), its export in `core/uploads/index.ts` | B2 | The pending-upload rows store (D63) |
  | `features/grid/{GridView,Tile}.tsx`, `features/grid/{justifiedLayout,controller}.ts`, `features/grid/Grid.module.css` and their specs | B2 | Rendering pending tiles at the top of the grid |
  | `features/folders/index.tsx` | B3 | Removing A3's `items.delete` implementation (A3 CR-6) |
  | `features/grid/{SelectionActions,SelectionBar}.tsx` | B3 | The Delete menu button; hiding the grid's selection bar in the Trash |
  | `features/inspector/info/ItemActions.tsx` | B3 | The Delete menu button; the Trash actions (D79) |
  | `features/inspector/{InfoPanel,BatchPanel}.tsx` | B3 | Read-only fields and a notice for trashed items (D79) |
  | `app/boot/Boot.tsx`, `app/screens/**` | B4 | The onboarding and plugin-state screens |
  | `shell/**`, `app/NotificationsHost.tsx` | B6 | Handed over for M4 (plan §7) |
  | `features/filters/{SearchBox.tsx,Filters.module.css}`, `features/grid/{ViewControls.tsx,Controls.module.css,SelectionBar.module.css,Empty.module.css}`, `features/detail/{DetailBar.tsx,Detail.module.css,Filmstrip.module.css}`, `features/inspector/{Inspector,Rail}.module.css`, `features/folders/Column.module.css` | B6 | Breakpoint rules and responsive markup; no behaviour changes beyond your brief |

- **Change requests** go in your handoff: the file, the reason and an exact diff. The orchestrator applies
  them at integration. Don't wait for one: build against today's API and say what changes once it lands.
- **Never** add dependencies, bump plugin versions, or change `shared/` or the contracts.

## Hard rules

- **Keyboard:** match `event.key`, and only keys typable on the US and DK layouts (letters, digits,
  `, . - + ?`, named keys, `Ctrl/Cmd`+letter or Enter). Never `[ ] { } \ | @ $ ~` or F-keys, never Alt or
  AltGr. Register global keys with `registerBindings(feature, …)`. Most are already in `DEFAULT_BINDINGS`
  (`U`, `Delete`, `Shift+Delete`, `?`, `Mod+K`, `Mod+Z`): implement their commands. Local keys inside a
  component either sit under `[data-mm-local-keys]` or are claimed with `preventDefault()` (as A3's tree
  does, so global keys it doesn't use still work).
- **Esc:** layers through `useKeyLayer`. Hover tooltips let Esc through (D74); your menus, popovers and
  dialogs take Esc first. Mantine `Menu`: `withInitialFocusPlaceholder={false}` plus a key layer (A2's
  deviation, for axe and Esc).
- **Targets (D73, D75):** "current item" commands act on `currentItemTargets()` unless they get `ids`.
  Clicks and taps focus; Cmd/Ctrl-click toggles; Shift-click ranges from the focused item; check circles show
  on the focused tile, and on every tile while anything is selected. Any new tile-like surface (pending
  tiles, the Trash) follows this model or says why not.
- **Your own writes (D64):** any request that changes an item (image edit, undo, restore, regenerate, replace,
  restore from Trash) calls `beginItemWrite(queryClient, ids)` when it starts and the returned function when
  its response or job result arrives, before you apply it. Otherwise your own change flashes as if it came
  from elsewhere, and a read in flight can overwrite it. Uploads finishing do flash.
- **Bundle budget (D31, D82):** the initial media-manager chunk is at **148.72 kB of 150 kB gzip** (JS plus CSS,
  `npm run budget -w client`). Everything wave B adds is a lazy chunk; the editor, palette, sheet, Trash and
  onboarding are nested lazy chunks (plan §9). What `register()` and the stub components the shell and Boot
  import statically may add to the initial chunk:

  | B1 | B2 | B3 | B4 | B5 | B6 | Total (of 1.28 kB headroom, D82) |
  |---|---|---|---|---|---|---|
  | 0.15 kB | 0.30 kB | 0.20 kB | 0.20 kB | 0.10 kB | 0.30 kB | 1.25 kB |

  Measure before and after on your branch and report both, plus your lazy chunks' sizes. Over your share,
  say what you tried; the orchestrator balances at integration. Watch for Mantine components pulled into
  the initial chunk by a static import (A4's Popover cost 2.5 kB; M3-integration §3).
- **iPad lessons** (the owner reviews on an iPad Pro with a Magic Keyboard and trackpad):
  - Never `user-select: none` on anything clickable or focusable: it stops a trackpad click from handing the
    page the keyboard. Mark chrome `data-mm-no-select` (`noSelectProps`); the `core/ui/noSelect` guard
    handles it. Only decorative icons inside buttons may be `-webkit-user-select: none`.
  - `touch-action: manipulation` on controls. `touch-action: none` only on a surface you drag yourself.
  - No `flushSync` in React lifecycles; tests use `failOnReactWarnings()`.
  - The page never scrolls or overscrolls vertically (`core/ui/pageOverscroll.ts`). Your scrollers use
    `overscroll-behavior: contain`.
  - A scroller without a positioned ancestor lets absolutely positioned `.srOnly` text escape and make the
    page scrollable: make your scrollers and panels `position: relative` (m3f-click-handoff §11–§12).
  - WebKit retargets taps and reports a tap's click as `pointerType: "mouse"`: take the pointer type from the
    press (`pressTarget`, `pressPointerType`, `usePointerKind`), and use `isDoubleTap` for double taps.
  - iPadOS sends no events for a trackpad pinch (it stays Safari's page zoom) and doesn't pass Cmd to wheel
    events. Never depend on either.
  - A re-layout under a press loses the click (M3-integration §5): don't move or remount what the user is
    pressing.
  - Debug on the device with `?mock-keylog` and `?mock-gesturelog`.
- **Sub-path safety:** relative URLs only (`api/library/…`, `./…`), state in query parameters (D16: folder
  changes replace, only entering detail pushes).
- **Public repo:** no hostnames, IPs, ports of a real deployment or mount paths. Use `example.com` and
  `/wp-upload/`.
- **FileBird (D17):** never modified; mutations only through its PHP functions, which is backend work. No
  wave B track touches the backend.
- **Permissions:** gate every mutation with `can(action, item)` (offline, `Needs plugin x.y`, per-item
  perms, `processing`, `trashed`) and `partition()` for mixed Author selections. Fields are `readonly`, not
  `disabled`.
- **Accessibility:** interaction-spec §10, one polite live region (`announce`), focus return, axe clean in
  both schemes.

## Tests and gate

- **Every behaviour gets a test:** unit tests for pure logic, browser specs for components (`renderLibrary`,
  the fake library, `failOnReactWarnings()`), and e2e flows in **mock and live** mode: one run per flow, with
  axe in both colour schemes at each checkpoint (`expectNoAxeViolationsInBothSchemes`, D95). Don't repeat a
  browser spec in e2e: e2e adds what only a real browser and the production build can show (real input
  events, downloads, file pickers, reloads, WebKit touch), plus axe; `e2e/mock/axe-sweep.spec.ts` holds
  axe passes for screens no flow reaches.
  Touch behaviour also gets a WebKit spec on the iPad profile (`e2e/mock/b<n>-*.webkit.spec.ts`, as
  `a1-touch.webkit.spec.ts` does). Live specs clean up after themselves (restore what they edit, delete what
  they upload), because other suites share the seed.
- **Zero flaky tests (D95):** a test that fails once is a bug: find the root cause and fix it. Never rerun a
  suite to prove stability. Simulate slow or failing conditions (dev hooks, injected intervals) instead of
  waiting for them.
- **While working (tier a):** run only what your change can affect:

  ```sh
  dev/run test changed --dry-run  # the plan: suites and spec files mapped from your diff
  dev/run test changed            # run it
  ```

  Or by hand: `npm run test -w client -- --changed feature/media-manager`, `dev/run test e2e-mock --
  mock/b<n>*.spec.ts`, `dev/run test e2e-live -- live/b<n>.spec.ts`, `WPU_CONTRACT_INSTALLS=plugin dev/run
  test plugin-contract -- tests/contract/<area>.spec.ts`, `dev/run test server-live -- <files>`.
- **Gate before handing back (tier b), once:**

  ```sh
  npm ci
  dev/run test all                # lint, typecheck, unit (builds, server, client with the bundle budget),
                                  # plugin-static, plugin-contract, server-live, e2e-mock, e2e-live; in
                                  # parallel, seeding from the shared seed cache
  npm run budget -w client        # report the initial-chunk number
  dev/run test perf-tier          # only when performance-relevant code changed (D95)
  dev/run down                    # keep the volumes
  ```

  `plugin-contract` and `server-live` only matter if the orchestrator grants you a backend change. If your
  environment has no Docker, say so; the orchestrator runs the stack steps.

## Process

- Work in your own worktree on `mm/b<n>`. Commit locally (D14), conventional commits ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push, open a PR, rebase or commit
  elsewhere. Pull in merged tracks with `git merge feature/media-manager`.
- **Effort high, always**, for you and for every helper. Helpers run in the foreground
  (`run_in_background: false`), each on files no one else edits, and all finish before you hand back.
- **Final review:** once your gate is green, run the `final-reviewer` agent on your branch diff
  (`git diff feature/media-manager...HEAD`), passing your brief and these rules as the plan. Fix the findings
  worth acting on (auto-address, the owner's choice), commit the fixes, rerun the affected gate steps, and
  list the rest with reasons in your handoff.
- **Then** the orchestrator merges in the order below on `mm/m4-int`, runs `dev/run test all`, and the owner
  does the iPad feel review on the LAN HTTPS mock (setup in M2-slice-handoff §2). Feel-review fixes come back
  as a separate pass, as in M3.

## Handoff contents

`docs/media-manager/tracks/B<n>-handoff.md`, committed on your branch:

- what works, with exact commands and mock URLs (`?view=library&mock-scenario=…`);
- tests added, and the gate table with results;
- **bundle:** the initial chunk before and after, and your lazy chunks' sizes;
- grants used (files and what changed) and change requests (exact diffs);
- deviations from the specs, decisions and contracts;
- the `final-reviewer` findings, what you fixed and what you didn't, with reasons;
- **what to check on the iPad**, as a short list for the feel review;
- proposed changelog lines, open questions, and the branch with its commit list.

## Cross-track coordination

### Overlaps and their resolution

| Overlap | Resolution |
|---|---|
| **B2's pending tiles vs A1's grid** (A1 Q3, D63, D76) | B2 owns a new `core/uploads/pending.ts` (rows with key, box, kind, folder, order) and holds the grid grant (`GridView`, `Tile`, layout, controller, `Grid.module.css`). Pending tiles are laid out before the first row but stay outside `CollectionRows`, the selection, focus and detail stepping (no item id yet). Upload phases keep going through the tile upload store, which A1's tiles and A2's filmstrip already render. No other wave B track edits those grid files |
| **B3's `items.delete` vs A3's folder Delete** (A3 CR-6) | B3 removes A3's `implementCommand('items.delete', …)` from `features/folders/index.tsx` (grant) and owns the one implementation. In a real folder without `fromLibrary`, it runs `folders.remove-from-folder` (A3 keeps that command and its Undo); everything else is B3's. The Delete-with-a-menu button replaces the plain `items.delete` buttons in `SelectionActions.tsx` and `ItemActions.tsx` (grants). The detail More menu keeps `{ fromLibrary: true, ids: [stage] }` (D54) |
| **B6 owns `shell/` vs B4's banners, B2's layer, B5's layer, B1's overlay** | The shell already mounts every wave B entry point (`SystemBanners` in the full-width banners row, `UploadLayer`, `CommandLayer`, `EditorOverlay` in the editor layer, `TrashView` in place of the grid, `PhoneChrome`). No other track edits the shell. B6 keeps those mounts and their order, and also does the one known shell need of another track: while `overlay === 'editor'`, the toolbar and folder column fade to 45 % and go inert, and so does the detail layer (inspector.md §6, B1). Anything else goes as a CR the orchestrator applies after B6 merges |
| **B5 reads every track's commands** | Commands are the contract. Every action worth the palette is a command with a label and group (module augmentation, `implementCommand(…, info)`), with `available()` saying when it applies. B5 never imports other features; it lists `listCommands()` and the bindings. It keeps a tested list of commands that need arguments, and a unit test that fails when an implemented command is neither runnable without arguments nor on that list. That test runs again at integration, against the merged set |
| **B2 vs the old upload page** (D84) | B2 ports the old page's queue (`useUploadQueue.ts`, `uploadClient.ts`) into `features/upload` as pure TS with new tests, keeping its semantics (the `wp-upload.concurrency` setting clamped to the server's limit, the #37 transfer cap, batched polling, cancel after the body was sent, lost-job and expired-session handling, the fail-open duplicate check). The old files stay untouched until M5 (D1c). The server pipeline is already shared (`uploadJobs.ts`'s slots, `lib/library/jobs.ts`); no track adds another. B2's change request is done: bootstrap reports `site.upload.concurrency` (done before wave B), the server's `UPLOAD_CONCURRENCY`; B2 clamps the setting to it and falls back to 1–6 only if it is absent |
| **B1's Replace drop zone vs B2's drop-anywhere overlay** | Both use Pragmatic's external adapter. B1 marks its zone `data-mm-drop-zone`; B2's window overlay ignores file drags over any `[data-mm-drop-zone]` and never claims those drops |
| **B1's editor vs global keys (B2's `U`, B3's `Delete`, B5's `?`/`Mod+K`, `Mod+Z`)** | While the canvas is open, B1 claims the keys that would act on hidden items (`preventDefault` in a document capture listener; the dispatcher skips handled keys) and its own `Mod+Z`. `F`, `?`, `Tab` and `Mod+K` pass |
| **Undo across tracks** (D35) | Everything undoable goes through `toast()` with an Undo action, so `Mod+Z` reaches only the newest one: B1's edit Undo, B3's trash Undo, A3's folder Undo. No track keeps its own undo stack outside the editor canvas |
| **Offline and plugin gating** (B4 vs everyone) | B4 only renders the banners and screens. Disabling is `can()`'s job in each track (offline, `Needs plugin x.y` from `missingFeatures`). No DOM patching |
| **Phone layouts of wave B UI** (B6 vs B1–B5) | Each track makes its own UI work below 600 px: B2's tray (collapsed, full width) and icon-only Upload button, B3's Trash bar, B5's one-column sheet and palette, B1's canvas and panel in the sheet, B4's banners. They read `[data-viewport]` on `.app` or use the same breakpoints. B6 owns the shell, the phone chrome and the wave A CSS grants, and checks every feature at every width after the merges |
| **The grid's selection bar in the Trash** (A1 vs B3) | B3 hides it at `folder=trash` (grant, `SelectionBar.tsx`) and renders the Trash's own bar inside `TrashView` |
| **The inspector** (A4 vs B1, B3, B6) | Split by file: B1 uses `registerEditPanel`/`setEditUnsaved` and its store grant (no inspector file), B3 `info/ItemActions.tsx`, `InfoPanel.tsx` and `BatchPanel.tsx`, B6 the inspector's CSS modules |
| **A trashed item in the inspector** (D79: B3 vs B1 vs A4) | B3 makes Info read-only with a notice (`InfoPanel.tsx`, `BatchPanel.tsx`; today fields lock only on `perms.edit`) and shows Restore and Delete permanently instead of the usual actions, Edit image included (`ItemActions.tsx`). B1's Edit panel shows the unavailable state from `can('edit-image')`'s `trashed` reason. Usage is A4's and unchanged (`view-usage` is allowed in the Trash) |
| **Mock fake and scenarios** | Orchestrator-owned. Override routes in your `mocks/handlers/<feature>.ts` or in a spec's MSW override; request a new scenario as a CR |

### Merge order

**B4 → B2 → B3 → B1 → B5 → B6.** If a track is late, the next may merge first unless its reason below names
the late one.

1. **B4 (system):** smallest and most separate (Boot, app screens, banners). Its banners change the shell's
   vertical space, so every later integration runs with them.
2. **B2 (upload):** the only wave B change inside the grid; pending tiles change what every later e2e sees at
   the top of the grid.
3. **B3 (delete, Trash, download):** takes over `items.delete` and edits the selection bar and the inspector
   actions; after B2 so its grid-adjacent edits land on the final grid.
4. **B1 (editor):** the largest and least coupled track (its own overlay and panel, one store grant). Merging
   it after the smaller ones keeps its integration diff isolated.
5. **B5 (sheet, palette):** after every command provider (B1–B4), so its command tests run against the full
   set.
6. **B6 (responsive):** last, because it checks every feature at every breakpoint and holds CSS grants across
   wave A. The editor fade/inert it adds for B1 is verified once B1 is in.

### Decisions D76–D85 (the owner's answers to the planning questions)

Recorded in plan §0; the specs are amended where they disagreed. The briefs build them.

| # | Decision | Track |
|---|---|---|
| D76 | Pending upload tiles are visual only: at the top of the destination folder's view unless a type filter or search excludes them (then only in the tray); never focused or selected, the tray is the keyboard surface; normal tiles once WordPress has the item; a drop in the Trash view uploads to Uncategorized (system.md §1 amended) | B2 |
| D77 | Likely duplicates (`upload/check`) pause and ask Upload anyway / Skip in their tray row, with the match's name, thumbnail and a link; "Apply to all remaining duplicates" at tray level; the other files keep uploading; non-modal and keyboard-reachable | B2 |
| D78 | Before the first edit of any GIF: "Editing a GIF keeps only its first frame if it's animated." No contract change | B1 |
| D79 | A trashed item's inspector: Info read-only, Usage as usual, Edit image unavailable, actions Restore and Delete permanently | B3 (B1 for the Edit tab) |
| D80 | The Trash view uses D75's click model: a click focuses; `X`, Cmd/Ctrl-click and Shift-click select (system.md §2 amended) | B3 |
| D81 | `Backspace` / `Shift+Backspace` alias `Delete` / `Shift+Delete` (system.md §2, §6 and interaction-spec §8 amended) | B3 (B5 lists them) |
| D82 | The budget stays at 150 kB; the 1.28 kB headroom is shared per track (table above); the orchestrator reclaims room at integration before any raise | all |
| D83 | The "update available" notice stays dismissed until the bundled plugin version changes; the Author banner per session | B4 |
| D84 | The upload builds on the old page's pipeline: server-side jobs, the shared `UPLOAD_CONCURRENCY`, the user's parallel-uploads setting, the #37 transfer cap, polling, lost-job and expired-session handling, and the duplicate check. B2 ports the old queue's logic instead of re-deriving it | B2 |
| D85 | The old page's server-load display is not ported; queued uploads read "Waiting for the server…", counted in the tray header, and the parallel-uploads control names the server's limit (`site.upload.concurrency`). The old `ConnectionStatus` is covered by bootstrap's screens and B4's banners | B2 |
