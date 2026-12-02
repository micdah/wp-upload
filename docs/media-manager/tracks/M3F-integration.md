# M3 feel-review fix pass (M3F): integration

The M3 feel review ([M3-feel.md](M3-feel.md)) ran as two tracks: [M3F-B](m3f-backend-handoff.md) (the
backend for D67's faceted counts) and [M3F-C](m3f-client-handoff.md) (the client fixes and D67–D73).
This note records the integration on `mm/m3f-int`, from `91e08a1` (the head of `mm/m3-review`).

## 1. Commits and merges

| Order | Commit | What | Conflicts |
|---|---|---|---|
| 1 | `docs: record D71-D73, the facets-controls feature and the search budget note` | the orchestrator's doc patch: plan §0 D71–D73, the HANDOFF row, the contracts' Trash wording, the plugin-api §2.2 `facets-controls` row, the plan §9 note on unbudgeted search requests | — |
| 2 | merge `mm/m3f-backend` | | `contracts/plugin-api.md` §5.3 and `contracts/server-api.md` §7.4, both the Trash sentence: kept the orchestrator's wording (from step 1), which already does what the backend handoff's §4 change request asks, plus "without `q`, plan §9" |
| 3 | merge `mm/m3f-client` | | the same two hunks (the client branch had the same D67 text as the backend), resolved the same way. The client's spec wording (interaction-spec.md, specs/inspector.md, specs/folders.md) merged cleanly; the orchestrator patch didn't touch those files |
| 4 | `test: fixtures describe a plugin with facets-controls` | §2 | — |
| 5 | `chore: bump the companion plugin to 1.0.0-dev.6, API 1.1` | §3 | — |
| 6 | `test: the More-menu specs move the pointer off the trigger` | the flake, §4 | — |
| 7 | `test: folder create and rename specs wait for the mock's write` | a second flake found in the gate, §4 | — |

The D67 contract commit appears in both tracks (`fdd25a6`, `9266437`) and in `91e08a1`, so git saw it
three times. Its `shared/` changes are the same in all three.

## 2. Shared fixtures (backend handoff §4)

- `shared/fixtures/bootstrap.ts` and `shared/fixtures/plugin.ts`: `'facets-controls'` appended to
  `features`, after `'usage-visual-portfolio'`. Every bootstrap fixture that uses the shared `features`
  list (ok, update-available, outdated, too-new, bundled) now describes a current plugin.
- `server/src/routes/library/bootstrap.spec.ts`: `currentInfo`, `withFacetsControls` and
  `fakeCurrentLibrary` are gone. The specs that expect `ok` use the plain fixtures again. "asks for an
  update when the plugin lacks facets-controls (D67)" now fakes an `/info` without the feature and expects
  `update-available` with `missingFeatures: ['facets-controls']`.
- `client/src/media-manager/mocks/context.ts`: `pluginFeatures()` no longer adds the feature. It returns
  the fixture's list, and removes `facets-controls` only for `?mock-scenario=no-facets-controls`, so there
  are no duplicates. The scenario's specs (`library.spec.ts`, `fake.contract.spec.ts`,
  `filters.browser.spec.tsx`) pass.
- The fixtures keep `api: '1.0'` and `version: '1.0.0'` (see §6, item 2).

## 3. Plugin version

- `WPU_VERSION` and the header `Version:` are now `1.0.0-dev.6`.
- **`WPU_API` is now `1.1`** (plan §2.6: a contract addition bumps the minor). I checked what reads it
  first:
  - `PLUGIN_API_REQUIRED` stays `{ major: 1, minMinor: 0 }`, so a 1.0 plugin is still compatible. It
    gets `update-available` because it lacks `facets-controls`.
  - `dev/run`'s oldest-plugin derivation (`oldest_supported_plugin_ref` in `dev/lib/suites.sh`) uses the
    oldest `plugin-v*` tag that meets `PLUGIN_API_REQUIRED`. There are no tags yet, so the oldest build
    is still the current build, and with minMinor 0 a future `plugin-v1.0.0` would still count.
  - The contract tests check `api >=` and never equality (`info.spec.ts`), the server compares levels
    numerically, and the build's `plugin.json` reads the constant (`1.0.0-dev.6, API 1.1`).
  - `plugin/phpstan-bootstrap.php` defines `WPU_API` `1.1` too, to match.
  - The docs say so: plugin-api.md §2.1 ("This document describes API 1.1 (1.0 plus
    `facets-controls`)"), §2.2 ("API 1.1 adds `facets-controls`"), and the `PLUGIN_FEATURES` comment in
    `shared/library-api.ts`.
- `plugin/CHANGELOG.md`, under Unreleased: `- 1.0.0-dev.6: faceted filter counts (M3 feel review).`,
  then the backend handoff's two lines (with "API level 1.1." added to the first).
- `check-version-bump.mjs` passes: `--base 91e08a1` gives "WPU_VERSION bumped: 1.0.0-dev.5 ->
  1.0.0-dev.6". `dev/run test version-bump` without a base uses the merge base with `origin/master`,
  where the plugin doesn't exist yet, so it reports "Plugin added at version 1.0.0-dev.6". Both pass.

## 4. Flakes

### "Esc closes the menu first, then detail" (`features/detail/edges.browser.spec.tsx`)

**Root cause: the test didn't control the pointer.** It wasn't a race in the keymap layers. The More
trigger is wrapped in a Mantine `Tooltip` (`openDelay={400}`, hover). `user.click` leaves the pointer
resting on the trigger, so the "More" tooltip opens 400 ms after the click. Mantine's tooltip uses
floating-ui's `useDismiss`. While the tooltip is open, its `onKeyDown` on the trigger and its document
listener take Esc: they close the tooltip and call `stopPropagation()`, so the keymap's window
bubble listener never sees that Esc.

- If the tooltip opened between the first Esc (which closes the menu, and also an already-open tooltip)
  and the second, the second Esc only closed the tooltip, and detail stayed open. Normally both Escapes
  land within about 300 ms of the click, before the tooltip opens. Under a full parallel run the gap
  stretches past 400 ms. That's why it failed about 1 in 7 full runs and never alone.
- **Reproduced deterministically:** a probe copy of the test that waits 600 ms before the second Esc
  failed every time, with `role=tooltip` "More" in the DOM. With the fix it passes.
- **Fix:** `openMenu()` calls `user.unhover(trigger)` once the menu is open, so no tooltip timer is
  pending. This also covers the sibling spec "Esc with focus still on the trigger closes only the menu",
  which had the same latent race: an open tooltip there would take the Esc meant for the menu's key
  layer.
- The earlier mitigations (waiting for focus to return to the trigger, and 5 s for the morph) stay.

The product behaviour behind it is deterministic, and per WCAG 1.4.13 arguably right: a visible hover
tooltip is dismissed by Esc first. But it has a visible side effect (§6, item 1).

### "the header button creates at the top level from All files" (`features/folders/operations.browser.spec.tsx`)

This failed once in the gate's first full client run. The tree shows a pending row named after the new
folder (`pendingCreate`) while the create request is in flight. The test read the mock's folder tree as
soon as `findRow(/^Campaigns/)` matched, which raced the mock's write. The test two above it already
waits for the server, for this reason. The fix uses the same `waitFor`, and adds one to the rename spec
"R renames in place with Undo", which read the mock right after the optimistic row too. This race dates
from wave A, not M3F.

### Load-sensitive failures, not fixed

- `grid/perf.browser.spec.tsx`: layout of 50k measured **51.7 ms against a 50 ms budget** in one full
  run (load average about 8). It passed in the other three runs.
- One full run (load average about 9.5, with another worktree's stack loaded) failed six tests in
  `folders/column`, `folders/dnd` and `folders/operations`: the first test of each file timed out on
  "Unable to find role=tree" while the lazy folder column chunk loaded (Testing Library's default 1 s).
  Later tests then saw that test's leftover `GET /api/library/folders` as an unhandled request. M3F-C's
  handoff reported the same thing under load.

## 5. Gate

| Step | Result |
|---|---|
| `npm ci` | lockfile unchanged from `91e08a1`. Run once anyway, because the new worktree had no `node_modules` |
| `npm run check` | clean (551 files) |
| `npm run typecheck -w client -w server -w e2e` | clean |
| `npm run build` | ok |
| `npm run test -w server` | 40 files, 826 tests pass |
| `npm run test -w client` | runs 3 and 4 in a row: **97 files, 1236 tests, pass both times**. Run 1 failed 2 (the perf layout budget, and the folder-create race, now fixed). Run 2 failed 6 (lazy-chunk waits under load). See §4 |
| bundle budget | initial media manager **148.00 kB** of 150; entry 69.46 kB of 74.10. Within budget |
| `dev/run up test`, `dev/run seed small` | ok |
| `dev/run test plugin-static` | pass (php -l on 7.4/8.1/8.4, PHPStan) |
| `dev/run test plugin-contract` | 15 files, 231 passed, 1 skipped (the existing `media.spec.ts` skip), in each of the plugin, oldest (= current build, no `plugin-v*` tag) and mu-plugin installs |
| `dev/run test server-live` | 4 files, 52 tests pass |
| `dev/run test e2e-mock` | 78 passed |
| `dev/run test e2e-live` | 48 passed, 2 skipped (the archive flow, as before) |
| `dev/run test version-bump` | pass (also with `--base 91e08a1`, §3) |
| `dev/run seed large`, `dev/run test perf` | pass. Numbers below |
| `dev/run down` | done, volumes kept |

### Perf (large seed: 50k attachments, 300 folders; ms; load average about 1.3 at the start)

| Request | p50 | p95 | Budget (p95 ≤ 300) |
|---|---|---|---|
| plugin collection, All files | 87.2 | 93.7 | ok |
| plugin collection, Uncategorized | 44.2 | 46.6 | ok |
| plugin collection, one folder | 25.9 | 28.8 | ok |
| plugin facets, All files | 161.5 | 174.0 | ok |
| plugin facets, Uncategorized | 77.3 | 82.5 | ok |
| plugin facets, four filters | 161.0 | 171.9 | ok |
| plugin facets, Uncategorized + type + month | 76.9 | 90.7 | ok |
| plugin facets, search + filters | 285.1 | 293.5 | unbudgeted (plan §9) |
| plugin collection, search | 174.3 | 181.2 | unbudgeted (plan §9) |
| core media, all (100) | 207.8 | 229.3 | baseline |
| core media, search | 1340.2 | 1386.1 | baseline |
| FileBird get-folders (tree + counts) | 82.3 | 94.8 | baseline |

Every budgeted facets and collection request without search is at most **174 ms p95**.

## 6. For the orchestrator to decide

1. **Esc and hover tooltips.** *Decided: D74, done on `mm/m3f-esc` (c8a7fe7 and the review follow-up).
   The same Esc hides the tooltip and does its normal job; menus, popovers and dialogs still take Esc
   first. The keymap runs its bubble step once floating-ui has stopped the Esc
   (`core/keymap/dispatch.ts`, `core/keymap/tooltips.browser.spec.tsx`).* With the pointer resting on a
   tooltipped control, the first Esc only hides the tooltip, because floating-ui stops its propagation.
   The visible cases:
   - hovering "Back to grid (Esc)" in detail and pressing Esc hides the tooltip; only the second Esc
     goes back to the grid;
   - "Clear selection (Esc)" in the selection bar behaves the same;
   - an open tooltip on the More trigger takes the Esc meant for the menu.

   WCAG 1.4.13 wants Esc to dismiss a tooltip, so this is defensible. If Esc should also reach the
   keymap, it needs a product change: for example, the keymap handles Esc in its capture phase while a
   `role=tooltip` is shown, or a Tooltip wrapper that closes on Esc without stopping propagation. This
   pass didn't change it.
2. **Fixture API level.** The shared fixtures now list `facets-controls` but still say `api: '1.0'` and
   `version: '1.0.0'`. Nothing checks that the two agree. Moving them to 1.1 is cosmetic, but it touches
   every bootstrap fixture and the docs' examples.
3. **The mock's `no-facets-controls` scenario** *Resolved on `mm/m3f-esc` (db15b5f and the review
   follow-up): it now reports `update-available` with `missingFeatures: ['facets-controls']`, from the
   optional-feature list and message the server and the mock share in `shared/plugin-api.ts`.* It drops
   the feature but keeps `plugin.state: 'ok'`. The real server reports `update-available` with
   `missingFeatures: ['facets-controls']` (the M3F-C behaviour, unchanged here).
4. **Client suite under load.** *Resolved on `mm/m3f-esc` (bd55c40 and the review follow-up): browser
   specs use a 4 s `asyncUtilTimeout`, and the 50k layout budget is asserted on the median of 5 runs per
   configuration.* The 50k layout budget (50 ms) and the 1 s waits for lazy chunks at the start of a file
   fail when the machine is busy (§4). Options: a longer `asyncUtilTimeout` in the browser setup, or a
   longer wait only in the helpers that wait for lazy panels (`renderColumn`, `detailRegion`).
5. Still open from the tracks: M3F-C §4 Q5 (search placeholder, dimming a segment at 0) and Q6 (D64's
   10 s window; wave B's edit and replace should use `beginItemWrite`), and M3F-C §5, the checks that
   need the owner's iPad.
