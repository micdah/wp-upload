# H7 handoff: cohesion cleanup

Branch `mm/h7`, from `feature/media-manager` at `a9c8178`. H6 names the new files, scripts and vocabulary
from this note.

## Rename map (old → new)

### e2e specs and helpers

| Old | New |
|---|---|
| `e2e/mock/a1.spec.ts` | `e2e/mock/grid.spec.ts` |
| `e2e/mock/a1-flows.ts` | `e2e/support/grid.ts` |
| `e2e/mock/a1-perf.spec.ts` | `e2e/mock/grid.perf.spec.ts` |
| `e2e/mock/a1-touch.webkit.spec.ts` | `e2e/mock/grid-touch.webkit.spec.ts` |
| `e2e/mock/a2-detail.spec.ts` | `e2e/mock/detail.spec.ts` |
| `e2e/mock/a2-pan.spec.ts` | `e2e/mock/detail-pan.spec.ts` |
| `e2e/mock/a2-pinch.spec.ts` | `e2e/mock/detail-pinch.spec.ts` |
| `e2e/mock/a2-pinch.webkit.spec.ts` | `e2e/mock/detail-pinch.webkit.spec.ts` |
| `e2e/mock/a3-folders.spec.ts` | `e2e/mock/folders.spec.ts` |
| `e2e/mock/a4.spec.ts` | `e2e/mock/inspector.spec.ts` |
| `e2e/mock/b1.spec.ts` | `e2e/mock/editor.spec.ts` |
| `e2e/mock/b1-touch.webkit.spec.ts` | `e2e/mock/editor-touch.webkit.spec.ts` |
| `e2e/mock/b2-upload.spec.ts` | `e2e/mock/upload.spec.ts` |
| `e2e/mock/b2-upload-bytes.spec.ts` | `e2e/mock/upload-bytes.spec.ts` |
| `e2e/mock/b2-upload-sw.webkit.spec.ts` | `e2e/mock/upload-service-worker.webkit.spec.ts` |
| `e2e/mock/b2-touch.webkit.spec.ts` | `e2e/mock/upload-touch.webkit.spec.ts` |
| `e2e/mock/b3.spec.ts` | `e2e/mock/trash.spec.ts` |
| `e2e/mock/b3-touch.webkit.spec.ts` | `e2e/mock/trash-touch.webkit.spec.ts` |
| `e2e/mock/b4-system.spec.ts` | `e2e/mock/system.spec.ts` |
| `e2e/mock/b4-touch.webkit.spec.ts` | `e2e/mock/system-touch.webkit.spec.ts` |
| `e2e/mock/b5-touch.webkit.spec.ts` | `e2e/mock/command-ui-touch.webkit.spec.ts` |
| `e2e/mock/b6-responsive.spec.ts` | `e2e/mock/responsive.spec.ts` |
| `e2e/mock/b6-touch.webkit.spec.ts` | `e2e/mock/responsive-touch.webkit.spec.ts` |
| `e2e/mock/d.spec.ts` | `e2e/mock/smoke.spec.ts` |
| `e2e/mock/m4-breadcrumb.spec.ts` | `e2e/mock/breadcrumb.spec.ts` |
| `e2e/mock/m4-editor-guard.spec.ts` | `e2e/mock/editor-unsaved-guard.spec.ts` |
| `e2e/mock/m4-feel-downloads-flows.ts` | `e2e/support/plugin-download.ts` |
| `e2e/mock/m4-feel-downloads.spec.ts` | `e2e/mock/system-plugin-download.spec.ts` |
| `e2e/mock/m4-feel-downloads.webkit.spec.ts` | `e2e/mock/system-plugin-download.webkit.spec.ts` |
| `e2e/mock/m4-feel-edit-upload.spec.ts` | `e2e/mock/editor-uploaded-image.spec.ts` |
| `e2e/mock/m4-feel-update-icon.spec.ts` | `e2e/mock/system-update-icon.spec.ts` |
| `e2e/mock/slice.spec.ts` | `e2e/mock/core-flow.spec.ts` |
| `e2e/live/a1.spec.ts` | `e2e/live/grid.spec.ts` |
| `e2e/live/a2-detail.spec.ts` | `e2e/live/detail.spec.ts` |
| `e2e/live/a3-folders.spec.ts` | `e2e/live/folders.spec.ts` |
| `e2e/live/a4.spec.ts` | `e2e/live/inspector.spec.ts` |
| `e2e/live/b1.spec.ts` | `e2e/live/editor.spec.ts` |
| `e2e/live/b2-upload.spec.ts` | `e2e/live/upload.spec.ts` |
| `e2e/live/b3.spec.ts` | `e2e/live/trash.spec.ts` |
| `e2e/live/b4-system.spec.ts` | `e2e/live/system.spec.ts` |
| `e2e/live/b5.spec.ts` | `e2e/live/command-ui.spec.ts` |
| `e2e/live/d.spec.ts` | `e2e/live/smoke.spec.ts` |
| `e2e/live/m4-breadcrumb.spec.ts` | `e2e/live/breadcrumb.spec.ts` |
| `e2e/live/slice.spec.ts` | `e2e/live/core-flow.spec.ts` |
| `e2e/support/a2-detail.ts` | `e2e/support/detail.ts` |
| `e2e/support/b1.ts` | `e2e/support/editor.ts` |
| `e2e/support/b2-upload.ts` | `e2e/support/upload.ts` |
| `e2e/support/b3.ts` | `e2e/support/trash.ts` |
| `e2e/support/b4-system.ts` | `e2e/support/system.ts` |
| `e2e/support/b5.ts` | `e2e/support/command-ui.ts` |
| `e2e/support/b6-responsive.ts` | `e2e/support/responsive.ts` |
| `e2e/support/m4-breadcrumb.ts` | `e2e/support/breadcrumb.ts` |
| `e2e/support/slice.ts` | `e2e/support/core-flow.ts` |

Shared flows that run in both the mock and live projects live in `e2e/support/<area>.ts`; each
project's spec file only passes its options. Specs are named `<area>[-<what>][.webkit|.perf].spec.ts`.
`dev/run test changed` maps source areas to these names (`dev/lib/changed.sh`).

### Other files

| Old | New |
|---|---|
| `plugin/tests/contract/support/p2.ts` | `plugin/tests/contract/support/rest.ts` |
| `docs/media-manager/design/prototype/data/{folders,media}.json` | `client/src/media-manager/mocks/fake/data/{folders,media}.json` |
| `client/src/media-manager/mocks/spikes/c5-collection-payload.ts` | deleted (the perf tier measures the payload) |
| `client/src/media-manager/mocks/handlers/{command-ui,detail,filters,folders,grid,inspector,peek,phone,trash}.ts` | deleted (each exported `[]`); `mocks/handlers.ts` spreads editor, upload and system |
| `plugin/wp-upload-companion/src/Mutation/Rev.php` | deleted (a forwarder); its users call `WpUpload\Companion\Rev` |
| `docs/media-manager/contracts/{server,plugin}-api.md` | `docs/{server,plugin}-api.md` |

### Renamed identifiers, scripts, log lines and data

| Old | New |
|---|---|
| perf-tier step `a1-perf` (`dev/run test perf-tier`), its function and log file | `grid-perf` |
| timing lines `[A1 perf]` (client grid perf spec, e2e grid perf spec, the tier's `timings.md`) | `[grid perf]` |
| CI step "Add the client and a1-perf timings to the job summary" (`media-manager.yml`) | "… grid-perf timings …" |
| e2e `defineA1Tests`/`A1Options`, `B3Options`, `defineB5Tests`/`B5Options`, `defineSliceTests`/`SliceOptions` | `defineGridTests`/`GridOptions`, `TrashOptions`, `defineCommandUiTests`/`CommandUiOptions`, `defineCoreFlowTests`/`CoreFlowOptions` |
| e2e window globals `__a1LongTasks`, `__b6LongTasks` | `__gridLongTasks`, `__responsiveLongTasks` |
| mock library value `'prototype'`, `prototypeDataset`, `Prototype*` types | `'sample'`, `sampleDataset`, `Sample*` |
| mock editor fault job ids `b1-fault-…` | `fault-…` |
| `WPU_FIELD_PROVIDERS` values `'P1'`/`'P2'` (`shared/plugin-api.ts`; only the keys are read) | `'core'`, `'editState'`, `'usageCount'` |
| contract and live test data `p2-*`, `P2 *`, `s2-live-*`, `e2e-b2-*`, `m4-feel-edit.png`, `b2-*.png` | `test-*`, `Test *`, `live-*`, `e2e-upload-*`, `edited-upload.png`, `upload-*.png` |
| dev/run's "not available yet" status for a suite whose files are missing | removed: a missing file fails like any other error |
| `Onboarding` and its alias `PluginStateScreen` (`features/system`) | `PluginScreen` |
| plugin `Field\StubProvider`, `Index\UsageBridge` | removed (`UsageIndex` is called directly) |
| `npm run check` = `biome ci .` | `biome ci . && node scripts/check-process-references.mjs` |

No npm script and no env var was renamed. `dev/run test perf-tier`, `WPU_PERF`, `WPU_TIMING_BUDGETS`,
`WPU_PERF_REPORT_ONLY` and the `[perf]` CI marker keep their names: they say what they do.

## The guard

- Command: `node scripts/check-process-references.mjs [<path>...]`, run by `npm run check` (so by
  `dev/run test lint`, the media-manager workflow and `ci.yml`). Tests: `node --test
  'scripts/*.test.mjs'`, run by `dev/run test unit`.
- Without paths it checks every tracked file plus untracked files git doesn't ignore; with paths, those
  files and the files under those directories. Each finding prints as `path:line: pattern: text`; exit
  code 1 when there are any.
- It flags decision ids (`D12`, `D1c`), `§`, `CR-<n>`, the words wave, milestone, spike and handoff
  (lower case or capitalised), milestone ids (`M0`–`M5`), track and spike ids (`A1`, `B3`, `C2`, `H4`, `P2`, `S1`, `X5`, `a1`,
  `F2` and lower-case names such as `a1-perf`, `p2-replace`, `b3.spec.ts`) and process-named paths.
  ADR references ("ADR 0007", "ADRs 0003 and 0010", `docs/adr/0014-some-slug.md`) pass.
- Skipped: lockfiles, binaries, and `docs/media-manager/` through one marked line in `SKIPPED_PATHS`,
  which H6 removes when it deletes the folder.
- `PENDING_REWRITE` (marked) skips `CLAUDE.md`, `docs/plugin-api.md`, `docs/server-api.md` and
  `plugin/CHANGELOG.md` in the whole-repository run only, so `npm run check` passes before H6 rewrites
  them; a run with paths still checks them. At `a9c8178` + this branch they hold 2, 183, 135 and 10
  findings. H6 removes the list once they are clean.
- Line for H6's `CLAUDE.md` and `docs/development.md`: "`npm run check` also runs
  `scripts/check-process-references.mjs`, which fails on references to the process that built the code
  (decision ids, paragraph numbers, track and milestone ids, waves, spikes, handoffs); a comment states
  its reason instead."

Allowlist, with reasons:

| Entry | Reason |
|---|---|
| `scripts/check-process-references.mjs` and its test | They spell out the patterns they look for |
| `.svg`, `.ts`, `.tsx` lines with `d=` or `<path` (milestone and track ids only) | SVG path data: `M` is "move to", `A` an arc |
| `'F5'`-style quoted key names in `client/src/` (track ids only) | F-keys, named in the list of keys a shortcut may never use |
| `key: '§'` in `client/src/` (the paragraph sign only) | The key left of 1 on the Danish layout, in the keymap's test data |
| `lens` lines in the mock's sample JSON and `shared/fixtures/items.ts` (track ids only) | Camera lens names, where an f-number (`F1.4`) reads as a track id |
| `.claude/skills/issue/SKILL.md`, `--json` lines (process words only) | A GitHub CLI field name |

## Vocabulary

The same word names the same thing in every layer. Where the API path is part of the frozen contract,
the API word stays and the client feature keeps the word the user sees.

| Concept | Client feature (`features/`) | Client data (`core/data/`) | Mock | Server route (`routes/library/`) | Plugin (`src/Rest/`, `src/`) | e2e (`mock/`, `live/`, `support/`) |
|---|---|---|---|---|---|---|
| The grid, its selection, filters and quick peek | `grid`, `filters`, `peek` | `collection`, `facets` | fake library | `collection`, `facets`, `items` | `CollectionController`, `Query/` | `grid*` |
| Detail mode | `detail` | `items` | fake library | `items` | `Field/` (the `wpu` field) | `detail*` |
| Folders and the breadcrumb | `folders`, `breadcrumb` | `folders`, `folderTree` | `routes/folders.ts` | `folders` | `FoldersController`, `FileBird/` | `folders*`, `breadcrumb*` |
| Inspector (Info, Edit, Usage tabs; batch edit) | `inspector` | `inspector`, `items`, `itemWrites` | fake library | `items`, `batch`, `usage`, `posts` | `MediaController`, `UsageController`, `Usage/`, `Index/UsageIndex` | `inspector*` |
| Image editor | `editor` | `editor` | `handlers/editor.ts` | `images`, `jobs` | `ImagesController`, `Images/` | `editor*` |
| Upload | `upload` | `core/uploads/` | `handlers/upload.ts` | `upload` | `UploadTokenController` | `upload*` |
| Trash, delete and download | `trash` | `trash` | fake library | `trash`, `delete`, `download` | `TrashController`, `MediaController` (delete) | `trash*` |
| System: boot, onboarding, plugin state, banners, rev polling | `system` (and `app/boot`) | `system` | `handlers/system.ts` | `bootstrap`, `rev`, `pluginDownload` | `InfoController`, `MaintenanceController`, `Rev` | `system*` |
| Command UI: palette and shortcut sheet | `command-ui` | `command-ui` | — | — | — | `command-ui*` |
| Layout by width (phone, tablet, desktop) | `phone` (and `shell/`) | — | — | — | — | `responsive*` |

Not renamed, with reasons: the image editor is `editor` in the client because the user sees an editor,
while the API resource is `images` (contract path); delete and download live in the `trash` feature on
the client because they share its menu, while the server keeps one route file per API path.

## History-only structures

Removed or renamed, with behaviour unchanged:
- the empty per-feature mock handler files;
- `Mutation\Rev`, a forwarder;
- the state screens' CSS token fallbacks "until the theme lands" (the theme provider wraps every screen);
- the "keep their names" notes in the feature indexes;
- the `prototype` naming in the mock;
- the `P1`/`P2` provider values;
- the design folder's Biome exclusion;
- the spike script.

The owner then approved removing these too:

| What | Done |
|---|---|
| `Field/StubProvider.php` | Deleted with its registration. `EditStateProvider` and `UsageCountProvider` always register, in every install mode, and the field's key order comes from its fixed key list. `field.spec.ts` now asserts that the real providers fill the keys. |
| `Index/UsageBridge.php` | Deleted; its callers use `UsageIndex` directly. The bridge's `max(0, …)` clamp on `done` and `total` moved into `UsageIndex::status()`, and `CollectionQuery` adds the parentheses the bridge added around the unused-item SQL, so output and SQL are unchanged. The contract tests' "no usage index" fallbacks are now hard assertions. |
| `Mutation\Api.php` | Removed, with the owner's decision on the helpers whose output differed (below). |
| "Not available yet" | Now "Not available" (`core/commands/registry.ts`). It shows only before a command's component mounts, or in a spec. |
| `features/system/index.tsx` | One export, `PluginScreen`, replaces `Onboarding` and its alias `PluginStateScreen`. Boot renders it in one branch for every blocking plugin state, and the empty `register()` and its call are gone. |
| `dev/lib/{common,suites,parallel}.sh` | `EXIT_NOT_AVAILABLE`, `not_available` and the "not available" summary state are gone. So are the presence checks for the plugin sources and build script, the PHPStan config (now always `phpstan.neon.dist`), the contract, server-live and version-bump files, the e2e workspace and the client's test script. A missing file now fails like any other error. |
| `dev/run test changed` base | `feature/media-manager` while it exists, then `master`, `origin/master` or the remote's default branch. |

**`Mutation\Api.php` is removed.** The image, media, trash and usage controllers and
`Images/Engine.php` now use `Support\*` like every other route. The helpers came across in three steps:
1. The helpers with identical output switched first: `can_upload`, `error`, `invalid`, `iso_from_unix`,
   `plain_text` and the not-found message.
2. The helpers with no counterpart moved, with identical output: `item_error`/`item_error_from` became
   `Errors::item_failure`/`item_failure_from`; `without_paths` went to `Errors`; `unknown_key` and
   `is_object` went to `Params`; `attachment` became private to `MediaController`.
3. Where the output differed, the owner chose the `Support` behaviour, except for the 500 message. The
   API-visible changes are listed under "Notes" for H6.

The PHP log line kept is `Errors::internal()`'s: it names the exception class as well as the message,
file and line.

Kept on purpose:
- `inspector/bridge.ts`, which keeps `inspector/` from importing `editor/`;
- the `core/data/<feature>.ts` modules.

## Tests

### Counts per suite (`dev/run test all`)

| Suite | Before (`a9c8178`) | After | Change |
|---|---|---|---|
| dev/run's tests (`dev/tests/*.sh`) | 8 scripts, all passed | 8 scripts, all passed | — |
| node tests (`dev/perf`, `scripts`) | 5 | 66 (5 + 61 guard tests at the gate; 64 after the review fixes) | the guard's tests |
| server unit | 36 files, 801 | 36 files, 801 | — |
| client (unit + browser) | 153 files, 1856 | 153 files, 1853 | tokens.spec −3 (below) |
| server-live | 6 files, 58 | 6 files, 58 | — |
| plugin-contract `plugin` / `oldest` / `mu-plugin` | 259 + 2 skipped / 259 + 2 / 157 + 2 | the same | — |
| e2e-mock | 178 (+2 `@perf`) | 178 (+2 `@perf`) | — |
| e2e-live | 36 + 1 skipped (+1 `@perf`) | 36 + 1 skipped (+1 `@perf`) | — |

`npm ci` then `dev/run test all`, every suite passed, no reruns:

| Step | Before | After |
|---|---|---|
| stack | 175 s | 137 s |
| lint | 1 s | 1 s |
| typecheck | 4 s | 3 s |
| unit | 90 s | 85 s |
| plugin-static | 23 s | 17 s |
| plugin-contract | 369 s | 346 s |
| server-live | 43 s | 42 s |
| e2e-mock | 174 s | 179 s |
| e2e-live | 244 s | 239 s |
| **wall** | **600 s** | **530 s** |

The review fixes after the gate changed only the guard (its tests: 64, passing), comments, two
changed-map test titles, one live spec's log prefix and one client test title; `npm run check`,
the typechecks and `dev/tests/changed-map.sh` passed on them.

Perf tier (`dev/run test perf-tier`, budgets enforced), once at the end: every step passed, 487 s
(8 min 7 s with the build). Steps: client-timing 11 s, grid-perf 40 s (the renamed
`e2e/mock/grid.perf.spec.ts`, alone, one worker, "budgets enforced"; scrolling 0 tasks over 50 ms,
select all and select all then M 0 of 5 over), heavy-upload 55 s, perf 310 s (the `large` seed was
restored and the plugin rebuilt), first-tiles 66 s (cold p95 641 ms, warm p95 187 ms, budget
1500 ms). The `[grid perf]` lines reach `test-results/perf-tier/timings.md`.



#### After the history-only cleanup

`npm ci`, then `dev/run test all`; every suite passed. Compared with the gate above:

| Suite | Gate above | Now | Why |
|---|---|---|---|
| node tests | 66 | 69 | The 3 guard tests added by the review fixes (64 guard tests + 5 perf) |
| server unit | 801 | 801 | — |
| client | 1853 | 1853 | — (titles and assertions changed, no test added or removed) |
| server-live | 58 | 58 | — |
| plugin-contract `plugin` / `oldest` / `mu-plugin` | 259 + 2 / 259 + 2 / 157 + 2 | the same | Tests replaced one for one, or an early return removed |
| e2e-mock | 178 | 178 | — |
| e2e-live | 36 + 1 skipped | 36 + 1 skipped | — |

| Step | Time |
|---|---|
| stack (already up) | 3 s |
| lint | 2 s |
| typecheck | 3 s |
| unit | 88 s |
| plugin-static | 18 s |
| plugin-contract | 326 s |
| server-live | 36 s |
| e2e-mock | 181 s |
| e2e-live | 235 s |
| **wall** | **462 s** |

- The run before this one failed once in the client suite: "stops at the last item too", a race whose
  root cause is fixed (below), followed by this full rerun.
- The client log has no "mock backend is not started" or MSW exception lines (35, then about 40 under
  load, before the fixes).
- Bundle (gzip): entry 69.89 kB; initial media manager 169.45 kB (169.54 before, after Boot lost a
  branch).
- The perf tier wasn't rerun: nothing performance-relevant changed.

#### After the `Mutation\Api` merge

`npm ci`, then `dev/run test all`; every suite passed in 438 s. Compared with the gate above, only
plugin-contract changed: 260 / 260 / 158 tests, plus 2 skipped each (was 259 / 259 / 157). The one new
test, in `usage.spec.ts`, checks that a JSON body sent as `text/plain` is read like one sent as
`application/json`. Everything else is unchanged:
- node tests: 69;
- server unit: 801;
- client: 1853, and its log has no mock noise;
- server-live: 58;
- e2e-mock: 178;
- e2e-live: 36, plus 1 skipped.

### Intentional consolidation

`client/src/media-manager/theme/tokens.spec.ts`, 10 → 7 tests. The five tests that compared the theme
with the design prototype's CSS (`tokens.css` primitives, `base.css` layout, the dark and light semantic
tokens, the font names) are gone with their source: `tokens.ts` is now the only definition of the
values. Kept or added: both schemes define the same semantic tokens (new); the self-hosted faces come
first and the brand font is Orbitron (kept, without the prototype half); reduced motion drops `--dur-2`
and `--dur-morph` (now read from the client's own `theme.css`, the stylesheet the app loads, where it
used to read the prototype's). The contrast and neutrality checks in `theme.browser.spec.tsx` are
unchanged.

### Fixed along the way

- **Flaky Delete-menu test** (feature CI after `a9c8178`): the menu names the folder from the folder
  query, which can settle after the grid. The specs (the Delete menu and the detail More menu) now wait
  for the folder's tree row, which renders from the same cached query, so the order is guaranteed. With
  the folders response held 1.5 s the old spec failed 4 of 12, the new one passes. The fallback label
  "Remove from this folder" is correct while the name is unknown.
- **Server test leaking `server/undefined/`**: the upload size test restored an unset `TMPDIR` as the
  string "undefined".
- **Flaky detail test "stops at the last item too"**, which failed once in a full gate. The stage's
  nudge flag clears when its 260 ms animation ends, and the test read it after waiting for the
  announcement. Three siblings raced the same way: "stops at both ends", the swipe at the first item,
  and Save & next at either end, whose flag clears after 320 ms. They now record every value the
  attribute takes with a MutationObserver (`test/attributeLog.ts`), started before the key or gesture.
  With the nudge animation cut to 1 ms the old test fails and the new one passes.

### Test-health noise

The client run logged "The mock backend is not started (setMockContext)" and MSW "unhandled
exception" lines: 35 in the full gate, from requests still in flight when a spec ended. Every noisy spec
renders through `renderLibrary`. Two changes fix it:
- `cleanupLibrary()` cancels and clears the rendered query client before it unmounts and stops the fake.
  That alone left about 40 errors under the full gate's load: requests already sent, and pictures.
- `stopFakeLibrary()` puts handlers in front that fail late `api/`, `session` and `mock-media/` requests
  like an unreachable network, so a late request can't throw, whatever the timing.

The final gate's client run logs none.

### Contract tests that passed silently

They are hard assertions now:
- `field.spec.ts`: the real providers fill the edit and usage keys;
- `facets.spec.ts`: both indexes are complete and some items are used; the unused-count tests no longer
  skip without the usage feature;
- `usage.spec.ts`: `driveMaintenance()` fails on an error and after 200 steps;
- `support/library.ts`: `drainMaintenance()` waits for `more: false`;
- `images.spec.ts`: the `wpu` field guards are gone;
- `trash.spec.ts`: the filed-item guard is gone.

Counts are unchanged: those tests were replaced one for one or lost an early return.

Kept:
- the labelled variant, user and environment skips (Author, variants, `wp eval`, configuration);
- the forward-compatibility skips for an older `oldest` build (`controlsAvailable`, `hasUploadToken`,
  the tolerant `features` subset), which can't fire before a `plugin-v*` tag exists;
- early returns that depend on the seed or on Visual Portfolio content (PDF, video, scaled JPEG, site
  logo, saved layouts). They always pass on the seeded stack and can be hardened later.

## Bundle

| Measure (gzip) | Before | After |
|---|---|---|
| Entry chunk | 69.90 kB | 69.89 kB |
| Initial media manager | 169.53 kB | 169.54 kB (169.45 kB after the follow-up) |


## Process-reference counts

Files outside `docs/` and Markdown that match each pattern (raw regex, the starting-point table's
method). The ones left are all allowlisted false positives or binaries: the guard itself, F-keys,
lens names, SVG path data, a percent-encoded `%A9`, and binary fixtures.

| Pattern | `36f27bb` (brief) | `a9c8178` (start) | end |
|---|---|---|---|
| `\bD[0-9]{1,3}[a-z]?\b` | about 255 | 252 | 1 |
| `§` | about 370 | 365 | 3 |
| wave, milestone, spike, handoff | about 80 | 82 | 3 |
| `\bM[0-5]\b` | about 70 | 64 | 3 |
| `\b[ABFHPS][0-9]\b` | about 190 | 188 | 9 |
| `CR-[0-9]` | about 13 | 13 | 1 |
| paths into `docs/media-manager/` | about 46 | 37 | 1 (the guard's skip line) |
| process-named files | — | 53 | 0 |

The guard itself (stricter: also lower-case track names, spike ids, `C<n>`) went from 2122 findings in
559 files outside `docs/` to 0 outside the `PENDING_REWRITE` docs.

## Grants and change requests

- No change to `ci.yml`: it runs `npm run check`, which now includes the guard.
- The plugin's shipped files changed (comments, and the `Mutation\Rev` removal), so the version-bump
  check wants the usual `WPU_VERSION` bump at integration.
- No dependency added, no plugin version touched, FileBird untouched.

## User-visible strings

- Changed, with the owner's approval: "Not available yet" is now "Not available"
  (`core/commands/registry.ts`). No other user-visible string changed.

## What to check on the iPad

Nothing should look or feel different. A quick smoke check on the LAN HTTPS mock: the grid loads, a
tile opens detail and steps, the inspector's Edit tab shows the image editor, an upload runs, and the
Delete menu inside a folder names the folder. The plugin screens (`?mock-scenario=` onboarding and an outdated plugin) look as before.

## Notes

- Helpers: one at a time, in the foreground, at effort high; each worked on its own files. One of them
  (client features trash … phone, app, shell, theme, test) split its feature directories over three
  forks of itself running at once, against the one-helper rule; their edits touched disjoint files and
  that helper reviewed and committed them itself.
- `docs/plugin-api.md` headings still carry process text ("7.2 The provider model (implementation plan
  §2.5)", "8.1 … (P1, `MediaIndex`)"), so code points only at headings without it.
- For H6's docs:
  - `docs/plugin-api.md`'s provider-model section has a "Scaffold" bullet saying the edit and usage keys
    come from a stub and `unused` reads every item as unused. Both are gone: `StubProvider` and
    `UsageBridge` were removed.
  - Its error table describes `wpu_not_implemented` as "Scaffold stub: the route exists but isn't built
    yet". The code uses it only when the installed FileBird lacks a function.
  - Plugin code now calls `UsageIndex` directly, and the plugin screen export is `PluginScreen`.
  - `Mutation\Api` is gone. API-visible changes on the image, media (batch and delete), trash and
    usage routes:
    - a caught error answers 500 `wpu_internal` with "The plugin hit an unexpected error. Details are in
      the PHP error log." on every route. The other routes said "Internal error in the wp-upload
      companion plugin.";
    - an unknown field is reported as `Unknown field: x.` (it was `Unknown field "x".`);
    - a JSON object body is read whatever its content type. A non-JSON content type used to get 400;
      a contract test now pins the accepted behaviour. An empty body still counts as `{}` on these
      routes;
    - `items[i].id`, `items[i].set.post` and `budgetMs` errors use `Params::int`'s wording ("<param>
      must be an integer from <min> to <max>.");
    - `scale.width` and `scale.height` errors name that parameter (`param`) instead of `scale`;
    - `modifiedAt` is normalised through `Format::iso_from_gmt` (a malformed stored date becomes a
      valid date or null instead of being copied).
  - `docs/plugin-api.md`'s request-body rule should say that a JSON body is read whatever its content
    type. The two error messages above and these changes belong in the plugin changelog.
  - The unregistered-command reason reads "Not available".
- Biome now checks `docs/media-manager/design/` too: 4 warnings and 1 info there, no errors; they go
  with the folder.

## Final review (`final-reviewer` on `git diff feature/media-manager...HEAD`)

It confirmed behaviour unchanged: the non-comment changes, the `Mutation\Rev` removal, the
`WPU_FIELD_PROVIDERS` values, the mock renames, the state screens' CSS, the renamed test data and
their cleanups, and the three test fixes. Findings and what happened:

| Finding | Done |
|---|---|
| Lower-case track ids in `dev/tests/changed-map.sh` titles and `X5:` in a live spec's log line; the guard missed both | Fixed; the guard now flags `\b[abp][0-9]\b` and `X<n>` spike ids, with tests |
| Removing the `docs/media-manager/` skip line breaks two guard tests; `PENDING_REWRITE` isn't in the handoff | Both tests are marked "remove with the docs/media-manager/ skip line"; `PENDING_REWRITE` is in "The guard" above, and the guard now reports a pending doc once it is clean |
| `UsageBridge`, `StubProvider` are shims from parallel work | Listed under "History-only structures" with proposals; their removal changes contract test expectations and the API doc, so it is left for a decision |
| Vocabulary and counts not filled in; no cross-layer renames | Filled in above; the remaining word differences follow the frozen API paths (table notes) |
| The plugin's version-bump check fails until `WPU_VERSION` is bumped | Orchestrator's routine bump at integration |
| "the interaction spec's 40 px", "the spec's 42 bindings" | Fixed |
| `changed.sh` example path `mock/grid.ts` | Fixed (`support/grid.ts`) |
| `live:folders` now also selects `live/folders-per-user.spec.ts` | Accepted: a folder change should run the per-user folder flow too; it only adds a spec |
| `normalise/items.ts` comment implied a plugin reports `attachmentPages` | Fixed |
| Contract tests that pass silently when a feature is missing (`images.spec.ts` 732/736/773, `trash.spec.ts` 207, `usage.spec.ts` 30–38, `field.spec.ts` 147) | Listed for test health: they always take one branch now; make them hard assertions together with the `StubProvider`/`UsageBridge` removal |
| The guard exits 0 on a missing path; the "only given paths" test proved nothing; symlinked paths | Fixed: exit 2 on a missing path, real paths compared, the test now checks a finding inside the directory |
| Biome warnings and a broken prototype until `docs/media-manager/` goes | Expected; noted for H6 |
| `git log --follow` doesn't follow `e2e/mock/system-plugin-download.spec.ts` (3 lines, its import changed) | Noted; every other moved file follows (checked `e2e/support/trash.ts`, `e2e/mock/grid.perf.spec.ts`, `plugin/tests/contract/support/rest.ts`, `docs/plugin-api.md`, `client/.../mocks/fake/data/media.json`) |


## Branch

`mm/h7`, from `a9c8178`; commits: `git log --oneline a9c8178..mm/h7`. Not pushed.
