# Test speed: measurements, flakes and a proposed gate

The test-speed task on `mm/test-speed`. Phase 1 (from `mm/m4-int` at `a09a433`) measured, analysed, fixed
the known flaky tests and proposed a gate (§1–§9 below, kept as written). The owner approved the proposal
in full as D95, and phase 2 implemented it (§0).

All timings are wall time on the reference machine (16 cores, 32 GB), one run each, measured with the
load average under 2 at the start unless noted. "Test time" is the sum of the test durations a runner
reports; it is CPU work spread over workers, not wall time.

## Performance budgets at 50k (final measurement)

Measured in the final perf tier (`dev/run test perf-tier`, budgets enforced, 274 s, all five steps passed)
on the reference machine, load under 2, at the branch's last commit.

| Plan §9 measure | Budget | Measured at 50k | |
| --- | --- | --- | --- |
| Plugin `/collection` (all) | p95 ≤ 300 ms | p95 94.7 ms (p50 85.1) | ok |
| Plugin `/collection`, Uncategorized | p95 ≤ 300 ms | p95 49.9 ms | ok |
| Plugin `/facets` (all; Uncategorized; four filters; Uncategorized + type + month) | p95 ≤ 300 ms | p95 168.1; 82.1; 172.1; 93.2 ms | ok |
| Plugin search (`/collection?q=`, `/facets?q=&…`) | measured, not budgeted | p95 189.0 ms; 306.9 ms | — |
| Collection payload, default sort (`date-desc`) | ≤ 250 kB gzip | 165.8 kB | ok |
| Collection payload, any sort | ≤ 300 kB gzip | 146.2–204.1 kB (largest `title-asc`) | ok |
| Justified layout of 50k (`grid/perf.browser.spec`, alone) | ≤ 50 ms | worst median 1.6 ms, worst run 3.7 ms | ok |
| Long tasks while scrolling (a1-perf, app, best of 3 passes) | none over 50 ms | 0 (and 0 in the client scroll spec: frame p95 41 ms, max 47 ms) | ok; see §5 for the remaining 50–54 ms tasks some passes have |
| Select all at 50k, inspector open and closed (median of 5) | no task over 50 ms | 0 of 10 runs over | ok |
| Select all then M (median of 5) | no task over 50 ms | 0 of 5 runs over (0 of 50 in a1-perf alone ×10) | ok |
| Initial media-manager chunk (D89) | ≤ 200 kB gzip | 169.47 kB, 47 files (45 JS, 2 CSS) | ok |
| Entry chunk | ≤ 74.10 kB gzip | 69.89 kB | ok |
| First tiles, cold cache (median / p95 of 7) | p95 ≤ 1.5 s | 292 / 689 ms | ok |
| First tiles, warm cache | p95 ≤ 1.5 s | 185 / 206 ms | ok |
| First tiles, cold, 50 ms added to every response (HTTP/1.1) | not budgeted | 1525 / 1537 ms | — |

Unbudgeted baselines in the same run: core `/wp/v2/media` (100) p95 232.1 ms, core search p95 1980.7 ms,
FileBird's folder tree p95 87.6 ms; FileBird's own queries in-process: Uncategorized p95 47.6 ms, per-folder
counts p95 48.6 ms. Perf tier steps: client-timing 11 s, a1-perf 40 s, heavy-upload 52 s, perf 117 s
(large seed from the cache), first-tiles 50 s.

## Suite health

Counts at the end of this work (the final gate): client 153 test files with 1856 tests (unit and
browser projects; the browser project alone is 71 files, 740 tests), server 36 files with 796 tests,
server-live 58, plugin-contract 240 on `plugin` and `oldest` and the install-sensitive subset on
`mu-plugin`, e2e-mock 178 (plus the two `@perf` tests), e2e-live 36 (1 skipped) plus the `@perf` first
tiles, and `dev/tests` and `dev/perf` checks.

| Where | Wall time |
| --- | --- |
| `dev/run test all`, locally | 485 s with the stack running (522 s when it also brings the stack up) |
| perf tier, locally | 274 s with the large seed cached |
| GitHub, before the split | 11 min 9 s; `e2e-mock` 11 min 5 s |
| GitHub, after | ≈ 6.5 min estimated by runner emulation (ci.md); the first push shows the real one |

Flakes met in M5 and their causes, all fixed:

| Test | Cause |
| --- | --- |
| client runner: a spec file never starts ("iframe … did not become ready") | IPv6 link-local addresses added to the private network namespace 1.5 s after it came up failed the browser's module requests (`ERR_NETWORK_CHANGED`) |
| detail "stops at both ends" | read the nudge flag after its 260 ms animation had cleared it |
| delete menu, first test | its lazy-chunk wait (now 4 s suite-wide; holds to load 85) |
| batch "a later save retires the kept Undo" | checked the server instead of the app |
| batch "partial Undo", two usage specs | undid once the fake had the change, before the app had registered the Undo |
| keyboard-only upload flow | Tab left the page before the retried upload's tile joined the grid |
| keyboard-only search, sort, filter and select | keys reached the grid while it still showed the filtered rows |
| per-user live switch | counted any rev poll, the regular one included |
| axe sweep "Trash on" (GitHub) | pressed Enter before the confirm's focus arrived |
| a1-perf select all then M (perf tier) | a 25–32 ms garbage collection landing in a 30 ms opening |
| a1-perf scrolling (perf tier) | a forced style recalculation in the grid's scroll listener; the frame's own recalculation can still reach 50–54 ms on a long jump (best of three holds) |

Reproduce a runner-only race locally with `WPU_CPUSET=github` and `--repeat-each` (ci.md).

## 0. Phase 2: what was built, and the result

### The gate now

| Tier | Command | What it runs |
|---|---|---|
| (a) while working | `dev/run test changed [--base <ref>] [--dry-run]` | lint and typecheck, then only the suites and spec files the diff maps to (one table in `dev/lib/changed.sh`): client and server `--changed`, contract on the `plugin` install, e2e specs by track prefix (with that feature's WebKit specs), e2e-live only for server or plugin areas, the perf tier only for performance paths; a path the table doesn't know runs the full gate's suites |
| (b) once at the end | `npm ci`, `dev/run test all`, `npm run budget -w client` | every gate suite once, in parallel (below) |
| perf tier (opt-in) | `dev/run test perf-tier` | the client timing specs alone, e2e a1-perf alone (`@perf`, `WPU_PERF=1`), one real 24 MP upload that outlasts PHP's limit, `seed large` + `perf` (with the collection payload in every sort), then `first-tiles` on the large seed |
| (c) CI | `.github/workflows/media-manager.yml` | parallel jobs: `static`; `unit`; `e2e-mock` on three runners (no seed; `WPU_E2E_MOCK_SHARD`); `live` (seed from cache, server-live, e2e-live on 2 stacks); `contract` (seed from cache, three installs at once); with `[perf]`, `perf`: the perf tier, report-only |

`dev/run test all` prepares once (runner image, `npm ci`, plugin build). It then runs lint, typecheck and
unit one after another, beside plugin-static and `up` + seed. Then plugin-contract and server-live run on
the main stack, e2e-live on extra stacks and e2e-mock, all at once. Logs go to
`test-results/all/<suite>.log`, and the summary lists each suite's wall time. Every suite runs even after a
failure.

### Before and after

Before: the sequential gate at `a09a433` (§1), idle machine. After: one run of the new gate on
`mm/test-speed` at `0074fba`, load 1.2 at the start, with a seed cache hit (the normal case; a miss adds the
seed).

| Step | Before | After |
|---|---|---|
| `npm ci` | 4.5 s | 4.6 s |
| host check, typecheck, build, server tests | 8 s | inside `test all`: lint 1 s, typecheck 3 s, unit 74 s (builds, server and client) |
| client unit + browser on the host | 69 s | 74.5 s (151 files, 1808 tests, in its own network namespace) |
| `up test` + `seed small` | 52 + 89 s | 71 s (seed cache hit; the hit alone is about 9 s) |
| plugin-static | 19–27 s | 19 s |
| plugin-contract | 547 s | 233 s (three installs at once, the subset on two) |
| server-live | 79 s | 28 s |
| e2e-mock | 191 s | 140 s beside the other suites (117 s alone; 135 tests) |
| e2e-live | 383 s | 213 s (3 stacks; 42 tests) |
| version-bump | 4.6 s | 3.0 s |
| **Full gate** | **about 1455 s (24 min), sequential** | **353 s (6 min): `npm ci`, `test all` 347 s, budget** |
| perf tier | about 330 s in separate steps (seed large 211, perf 84, a1-perf alone 37) | 222 s: client timing 11 s, a1-perf 50 s, heavy upload 36 s, perf 123 s (large seed from the cache) |

Every suite passed in that run, with no reruns. Seed cache: `seed small` 89 s → 8.7 s on a hit (182 s on a
miss under load), `seed large` 211 s → 15.2 s.

### What changed, by approved item

1. **One e2e run per flow.** The 75 mock and 30 live dark-scheme copies are gone. The track axe helpers call
   `expectNoAxeViolationsInBothSchemes`, which checks light and dark at each checkpoint and restores light.
2. **Pruning:** see the table below. `e2e/mock/axe-sweep.spec.ts` (11 tests) keeps one axe pass in both
   schemes for every screen and state the removed tests checked.
3. **plugin-contract:**
   - The full contract runs on `plugin` and on `oldest`. `oldest` is a different code version, so
     anything in the contract can differ there; it runs beside `plugin` on its own stack anyway.
   - `mu-plugin` (the same code in another place) runs the install-sensitive subset in
     `plugin/tests/contract/install-sensitive.ts`: lifecycle, info, rev, maintenance, collection, field,
     media, usage, folders, trash and dev-stack.
   - The rule for adding a spec is in that file. A spec belongs there when what it checks can differ with
     where or how the same code was installed:
     - activation, deactivation and uninstall hooks;
     - schema creation and upgrades without an activation hook;
     - writes through the index hooks into a freshly created schema;
     - code reading `WPU_FILE`, `__FILE__`, `plugin_dir_*`, `WPMU_PLUGIN_DIR` or `is_plugin_active`;
     - what `/info` reports about the install;
     - indexes built from empty;
     - load order: mu-plugins load before FileBird and Visual Portfolio.
   - `WPU_CONTRACT_INSTALLS` picks the installs. The three run at once on separate stacks
     (`WPU_CONTRACT_PARALLEL=false` turns that off).
4. **e2e-mock config:** `fullyParallel` for the mock project. a1-perf is tagged `@perf` and left out unless
   `WPU_PERF=1`.
5. **Job polling:** `createLibraryQueryClient({ jobPollMs })`. Production keeps 1.5 s for image jobs and
   1 s for uploads; the browser harness uses 50 ms. Editor + upload specs: 31.9 → 18.0 s.
6. **Move dialog at 50k:**
   - Cause: it rendered all 300 folder options at once, and Mantine's scroll lock inserted a style sheet
     that recalculated style for the whole page (2408 elements).
   - Fix: it renders the first 40 options and the rest in a transition, without the scroll lock (the
     document never scrolls).
   - Result: the largest task per opening went from about 22 ms to about 9 ms. a1-perf alone ×5: 3 of 25
     openings over 50 ms before, 1 of 25 (51 ms) after, with every median passing. The perf-tier run: 0 of
     5.
   - **Select all with the inspector open (follow-up):**
     - Cause: not the batch inspector. A Chromium trace showed one 38–65 ms task on every select all at
       50k, all of it in `useIsFetching({ predicate: isFirstViewLoad })` (the loading hairline). It walks
       the whole query cache on every cache event. After scrolling through 50k items the cache holds an
       item query per tile, and the batch panel's ten chunk queries set it off.
     - Fix: `useFirstViewLoading()` (`core/data/system.ts`) tracks the few view queries from the cache's
       events and never walks the item queries.
     - Result: the a1-perf app flow alone ×10, select all with the inspector open: 24 of 50 runs over
       50 ms (4 of 10 tests failed) before, 0 of 50 after (10 passed, and 5.0 against 7.1 min).
   - **detail "stops at both ends" (follow-up):** the item's announcement waits for its data. Under load
     the grid's tile was still without its item when the spec opened detail and pressed ←, so "First item
     in this view" came first and the item's announcement last: a screen-reader user would hear the item,
     not what the key did. Detail now holds a key's message (`centerApi.announceAtStage`) until the item
     has been announced, for at most a second. A browser spec holds the item requests to show the order,
     and the edge specs assert the live region's last message again.
7. **Parallel `test all`** (above).
   - `dev/run up` builds the companion plugin when `plugin/dist` is missing or older than its sources
     (a hash of them, stamped next to every build), so a fresh worktree's stack runs it. Unchanged, it
     only hashes the sources.
8. **Seed snapshot cache:**
   - **Location:** `<git common dir>/wpu-cache/seed-snapshots`, shared by every worktree.
     `WPU_SEED_CACHE_DIR` overrides it; CI uses `dev/.cache/seed-snapshots` with `actions/cache`.
   - **Key:** a hash of a format version, the profile, the site URL, the WordPress, FileBird and Visual
     Portfolio versions and checksums, the app users, `dev/wordpress/{seed,setup,mu-plugins,php}`,
     `entrypoint.sh`, `snapshot.sh`, `wp-config-extra.php`, `dev/fixtures`, `dev/lib/wordpress.sh`,
     `dev/compose.yml` (image digests), and the companion plugin's source and build script. Test mode
     builds the plugin before seeding.
   - **Safety:** entries are written under a temporary name and renamed, and carry checksums verified
     before every import; an entry that fails them is deleted and the seed runs (any other import failure
     keeps it). The newest three per profile are kept.
   - **Store only from a matching stack:** the key describes the tree, the snapshot comes from the stack.
     A seed is stored only when `base` carries the key of the setup inputs it was made from (`up` stamps
     it), WordPress, FileBird and Visual Portfolio are the pinned versions, and test mode runs the current
     plugin build. Otherwise `dev/run` warns and keeps the seed local; `down --volumes` and `up` rebuild
     the stack.
   - **Local snapshots:** every seeded `small` and `large` is stamped with its key; one from other
     inputs is seeded again instead of reused or copied to the extra stacks.
   - **Locks:** `up`, seeds and imports hold a per-stack lock (`flock` on its state dir), and a store
     holds one per cache key, so parallel lanes and worktrees never seed or import into one stack at once.
   - **Controls:** `WPU_SEED_CACHE=off` bypasses it; `dev/run seed-cache [path|list|clear]`;
     `dev/run seed-key <profile>` for CI.
9. **Extra test stacks:**
   - Named `<project>-<n>`, in the worktree's own port block (up to 10). They share the app image and
     `node_modules`, and restore from the main stack's `small` snapshot. `dev/run down` stops them all.
   - e2e-live shards over `WPU_LIVE_SHARDS` stacks (default 3) with Playwright's `--shard`, test by
     test (the live project is fully parallel; one worker per stack). 3 stacks: 207 s against 383 s;
     2 stacks: 253 s (measured when shards were split by file).
   - `dev/run test e2e-live -- <files>` uses one stack.
   - About 1.5 GB each, so `test all`, sharded e2e-live and parallel plugin-contract stop their extra
     stacks at the end (volumes kept), unless `WPU_KEEP_EXTRA_STACKS=true`.
   - **Interrupts:** every step and background job runs in its own process group. Ctrl-C (or SIGTERM)
     stops them all, nested ones included, and a run refuses to start while an earlier run's jobs (a
     `kill -9`ed one) still write to its results directory. A stack whose `up` didn't finish (its
     containers run, but `up-complete` isn't in its state dir) is brought up again before use.
10. **CI** (above). actionlint is clean. `permissions: contents: read`, the concurrency group and no
    publishing are unchanged, and `ci.yml` is untouched.
11. **The two open flakes:** see §3.
12. **Docs:**
    - D95 in plan §0 and HANDOFF;
    - plan §6 and §8;
    - `tracks/README.md`;
    - `M4-wave-B.md`: no "twice in a row", and the tiered gate;
    - the finished briefs' "both schemes, axe";
    - the repo `CLAUDE.md`'s commands.

### Pruned, and what still covers it

| Removed | Still covered by | Axe and unique steps now in |
|---|---|---|
| mock b4-system: onboarding; outdated; too-new and forbidden; unreachable and rejected at start; update notice; older plugin; Author banner; offline countdown; rejected mid-session; banner stacking (10 tests) | client `system/screens`, `app/boot/Boot`, `system/banners` browser specs | sweep: "system screens…", and two "banners…" tests (with Retry now keeping the cached grid). Kept: the loading hairline |
| mock b3: Move to Trash asks first; Trash on, Delete + Undo; Trash off, Shift+Delete; 25+ typed; Backspace/Shift+Backspace; Author mixed; the Trash view's three tests; one-item download (10 tests) | client `trash/{deleteMenu,delete,confirm,author,trashView,download}` | sweep: "Trash on", "Trash off", "the Trash view" (real Backspace and Shift+Backspace, "Restored 2 items", the download event). Kept: Remove from with Ctrl/Cmd+Z, Download N, the shared Trash flow |
| mock b5 (the whole file, 4 tests) | client `command-ui/commandUi`; live b5 still runs all four | sweep: "the ? sheet and the palette…" |
| mock folder scenarios: per-user mode, no FileBird | client `folders/column` | sweep: "folder scenarios" |
| mock b1: changed elsewhere; Restore original; Regenerate one | client `editor`, `editor/maintenance` | sweep: two "image editor" tests |
| mock b2-upload: a failed upload retried from the tray | client `upload/upload` | sweep: "upload: a failed upload in the tray" |
| mock slice: stops at the last item (D34) | client `detail/detail`; live keeps it (`lastItemStop`) | had no axe |
| live `b6-responsive.spec.ts` (9 tests) | mock b6-responsive (the same flows, with axe) | — |
| client `test/spikes/c1`: the spike grid and its spec (6 tests) | the real GridView's new "keeps the focused tile where it was, with DOM focus, when the width changes" (fails 170 px off with the anchor restore disabled); `justifiedLayout.spec`, `perf.browser.spec`, a1-perf | — |
| client Edit-tab stub (code) and its 3 tests | the editor's real panel (`editor.browser.spec` "other states", and the moved "offers the first image of several") | — |
| client `trashView` :266; `detailTargets` :121, :131; `operations` :260 | `trash/inspector` :67; `detail` :153; `contextmenu` :91, :101 (the `data-menu-open` check moved there) | — |
| 75 mock and 30 live dark-scheme copies | the same flow, once | `expectNoAxeViolationsInBothSchemes` at every checkpoint |

### Lazy-chunk waits: the supported load

Closed. Specs wait for a lazy chunk's UI with `findBy…`/`waitFor`, whose default the browser setup
raises to 4 s for every spec (`asyncUtilTimeout` in `test/setup/browser.ts`); a few add their own 5 s.
There is no earlier signal to wait on: the UI appearing is the chunk having loaded. Measured on the
reference machine with busy loops beside the run:

| Load average | Run | Result |
| --- | --- | --- |
| 46 | the whole browser project (71 files, 740 tests) | 739 passed; the one failure was an Undo race, not a chunk (fixed; suite health below) |
| 85–87 | the whole browser project | 740 of 740 |
| 84 | `grid/toolbar`, `inspector/editDetails` and `core/keymap/tooltips` alone, six times (a cold Vite each time) | 6 of 6; the slowest test, the first of `editDetails`, took 2.7 s of its 4 s wait |

So lazy chunks load in time up to a load of about 85 on 16 cores. The earlier misses at load 44
are likely what the IPv6 fix below also cured (module requests failed by a network change).

## 1. Measured gate (sequential, `a09a433`)

| Step | Cold | Warm | Parallelism | Notes |
|---|---|---|---|---|
| `npm ci` | 4.4 s | 4.6 s | | npm cache warm; `npm ci` always deletes node_modules, so cold = warm |
| `npm run check` | 0.5 s | | | |
| typecheck client / server / e2e | 1.3 / 0.5 / 0.3 s | 1.9 s for all three | | |
| `npm run build` | 2.2 s | 2.2 s | | |
| `npm run test -w server` | 3.4 s | | 15 threads | 41 files, 884 tests, 8 s test time |
| client unit (`--project unit`) | 4.6 s | | 15 workers | 81 files, 1098 tests, 8.5 s test time |
| client browser (`--project browser`) | 63.9 s | 64.2 s (final run) | 15 Chromium workers | 71 files, 719 tests, **523 s test time**; the longest file (editor, 42.7 s) is the critical path |
| `npm run budget -w client` | 0.9 s | | | |
| `npm run build -w plugin` | 0.2 s | | | |
| `dev/run up test` | 52.3 s (new project) | 14.9 s (running) | | new: containers 20 s (db health 7 s), WordPress + FileBird + VP install 22 s, base snapshot 1 s, app image 8 s. The shared runner image (3.9 GB) was not rebuilt from scratch: that would evict other worktrees' cache |
| `dev/run seed small` | 89.1 s | | | 84 s in `small.php` (211 items with sub-sizes and PDF previews) |
| `dev/run reset small` | 8.1 s | | | restore 1.4 s, `after_restore` 5.5 s (four one-off wp-cli containers) |
| plugin-static | 26.8 s | 18.6 s | serial | cold includes `npm ci` in the runner volume (6.6 s); PHPStan 11 s (no result cache), `php -l` 3 × 1 s |
| plugin-contract | **547 s** | | files serial; the 3 installs serial | per install: setup 6–11 s, tests 163–173 s (240 tests each) |
| server-live | 79.2 s | | files serial | `upload.live.spec.ts` 55.9 s of the 66.5 s test run |
| e2e-mock | 191.3 s | | 8 workers, one worker per file | 233 tests, **1175 s test time**; `b3.spec.ts` alone is 168 s, so it sets the wall time |
| e2e-mock, WebKit specs only | 53.9 s | | 8 workers | 47 tests, 175 s test time (15 % of the suite); load 12 at the start |
| e2e-mock `--fully-parallel --workers=8` | 169.0 s | | 8 workers, per test | 1230 s test time; passed |
| e2e-mock `--fully-parallel --workers=12`, without the 50k flow | 142.6 s | | 12 workers | 231 tests, 1413 s test time: the CPU is saturated (load 14), every test got about 30 % slower |
| e2e-live | 382.8 s | | 1 worker (`--workers=1`) | 81 tests (+2 skipped), 359 s test time, plus 20 s restore and app rebuild |
| version-bump | 4.6 s | | | |
| `dev/run seed large` | 210.6 s | | | 50k attachments, 300 folders, 5k posts |
| perf (large snapshot) | 83.8 s | | | restore 12 s; the unbudgeted core-search baseline is 22 runs × 1.3 s = 29 s of it |
| a1-perf alone (`--workers=1`, app flow ×3) | 116 s | | 1 worker | about 37 s per pass |

**Total:** the host steps take 82 s and the stack steps about 1375 s (up, seed, plugin-static,
plugin-contract, server-live, e2e-mock, e2e-live, version-bump), so the sequential gate is about 24 min.
The perf tier adds about 5 min (seed large, perf, a1-perf alone). The baseline in the M4 integration note
(§12) did not run plugin-contract; its other numbers agree within a few seconds.

### Slowest files and tests

| Suite | Slowest files (test time) | Slowest tests |
|---|---|---|
| client browser | editor 42.7 s (25 tests), detail/stage 23.4, editor/maintenance 19.6, folders/MoveDialog 18.4, upload 17.1, grid/perf 16.6 (1 test), folders/column 15.3, shell/responsive 15.3, system/banners 14.4, mocks/fake/render 14.0 | grid perf at 50k 16.6 s; spike C1 scroll 10.5 s; `renderEditedImage` rotate+flip 10.0 s; editor rotation+Undo 5.8 s; maintenance regenerate 5.5 s |
| client unit | core/data/editor 1.1 s, fake.contract 1.1, bundle-budget 0.9, mocks/routes 0.8, justifiedLayout 0.7 | all under 1 s |
| server unit | moduleOrder 1.3 s, uploadJobs 0.8, app 0.8, jobs 0.6 | all under 1 s |
| plugin-contract (per install) | images 68.1 s, upload-token 27.7, facets 20.2, maintenance 6.7, folders 6.2, collection 5.9, usage 4.4, images-internals 4.1, trash 2.1, media 1.8 | "PHP dies making the sub-sizes" 27.1 s; replace keeps a `-scaled` URL 14.5 s; no pending sizes after editing a `-scaled` item 12.6 s; scales an oversized replacement 7.1 s; keeps old sub-size files (D38) 6.2 s |
| server-live | upload.live 55.9 s, contract.live 4.1, mutations.live 3.2, wordpress.live 1.0, routes.live 0.5 | the two upload-resume tests 26.2 s and 26.1 s |
| e2e-mock | b3 167.6 s (26 tests), b2-upload 123.2, b1 112.3, b4-system 93.1, a1-perf 85.5 (2), a3-folders 67.3, b6-responsive 55.9, a2-detail 45.5, slice 43.9, a4 38.1 | a1-perf app flow 73.1 s; b3 "Trash on, Move to Trash asks first" 15.4 / 14.8 s (dark / light); a3 Move to… 14.4 / 14.3 s; m4-feel-edit-upload 14.1 s; b2 likely duplicates 12.4 / 10.9 s |
| e2e-live | b6-responsive 48.2 s, a3-folders 47.4, a2-detail 38.8, slice 38.4, b4-system 34.3, a4 30.4, a1 27.2, b1 26.8, b5 21.4, b3 19.3 | b4 "as an Author" 34.2 s (two 30 s cache waits); b1 rotate/crop/restore 13.5 / 13.3 s; a3 Move to… 13.2 / 13.0 s |

## 2. Where the time goes

1. **plugin-contract (547 s, 38 % of the gate)** runs all 240 tests three times. The three installs
   (`plugin`, `oldest`, `mu-plugin`) run the same files; no test reads `WPU_PLUGIN_INSTALL`. Today `oldest`
   resolves to the current build ("No plugin-v* release meets the server's PLUGIN_API_REQUIRED yet"), so
   it differs from `plugin` only by starting without plugin state. Image processing on big images is
   half of each run: `images.spec.ts` needs originals over the 2560 px threshold for its `-scaled` cases.
2. **e2e runs every flow twice, once per colour scheme.** 75 of 233 mock tests and 30 of 81 live tests
   are the dark copy of a light test: 394 s of mock test time (34 %) and 125 s of live wall time (35 %).
   The dark copies exist for axe in dark mode; `e2e/support/axe.ts` was written for the other pattern
   (one flow, axe in both schemes at each checkpoint), which `live/b4-system.spec.ts` uses.
3. **e2e-live is serial (383 s)** because the specs share one WordPress and its stack-wide variants.
4. **e2e-mock is limited by its biggest file**: `fullyParallel: false` keeps each file on one worker, and
   `b3.spec.ts` (168 s) is longer than the ideal 147 s (1175 s / 8). Per-test parallelism gives 169 s at
   8 workers and 143 s at 12, where the CPU saturates. The 50k flow (85 s of test time) runs in every
   e2e-mock run although its budget is only enforced alone.
5. **Overlap between e2e-mock and the client browser specs.** An audit (§8) found that most of
   mock b3, b4-system, b5 and the folder scenarios repeat client browser tests against the same fake
   library with the same strings; their unique value is axe and real input events.
6. **Real waits:**
   - the upload-recovery tests made 6000×4000 JPEGs and waited for real Imagick work to hit a 2 s PHP
     limit (fixed, §4);
   - live specs waited out the app server's 30 s `/info` cache after a variant switch (fixed, §4);
   - the client's image-job polling sleeps the real 1.5 s before each poll (`JOB_POLL_MS`). With 50 ms,
     editor + upload specs take 18.5 s instead of 32.4 s; `editor.browser.spec.tsx` 28.0 → 14.0 s and
     `maintenance.browser.spec.tsx` 17.0 → 9.1 s (all 63 tests pass). It is a module constant, so this
     needs a small product seam (as the server's `resumePolicy`);
   - e2e axe helpers sleep 400 ms before each axe run "for fades to settle" (11 helpers), and
     `b6-responsive.ts` sleeps up to 1 s;
   - `upload.live.spec.ts` polled jobs every 1 s (now 200 ms).
7. **Seeding:** `seed small` (89 s) runs on every fresh worktree and in every CI job that needs a seed;
   `seed large` (211 s) in every perf run. Both are deterministic and already end in a snapshot.
8. **`dev/run` overhead per suite:** `compose build runner` (1–3 s), the lockfile check, and for live
   suites a restore plus `after_restore` (6–8 s, four one-off wp-cli containers). The gate restores
   `small` six times.

### How CI runs them

`.github/workflows/media-manager.yml` has three jobs:

- `static`: lint, typecheck, unit, plugin-static and version-bump, one after another.
- `integration`: up, seed small, plugin-contract, server-live, e2e-mock and e2e-live, all serial on one
  runner.
- `perf`: only with `[perf]` in the head commit of a push.

The integration job alone is about 22 min of work on this 16-core machine. A GitHub-hosted runner has
4 vCPUs, so e2e-mock (8 workers by default, CPU-bound) will be several times slower there; the job's
30-minute timeout and the plan's 15-minute target are both at risk once plugin-contract is included.
Seeds are not cached between jobs.

## 3. Flaky tests: root causes and fixes

Each fix is proven by stressing the test, not by rerunning the suite.

| Test | Root cause | Fix | Proof |
|---|---|---|---|
| e2e mock `b4-system.spec.ts:186`, offline countdown ("skipped 15 → 13") | The label shows each value for 1 s, and Playwright's `toHaveText` polls every 1 s after its first few tries. On a busy machine a poll lands on either side of a value, so the next value is missed ("Expected 13, Received 10"). The label can also show 16 (or 31) for a moment, because `useNow`'s timestamp predates the probe's deadline | Check the back-off step (1–15 s, then 16–30 s) and that the value goes down; the exact arithmetic is in `system.spec.ts` | Before: 1 failed of 80 (`--repeat-each=40 --workers=12`). After: 120 of 120 (`--repeat-each=60 --workers=14`, load 9–12) |
| client `banners.browser.spec.tsx` offline countdown (found under load) | Same cause: it allowed one tick of slack, then waited for exactly 30 and 29 ("expected […] to include 'Still offline · retrying in 28 s'" at load 38) | Same: check the back-off step (8–15, 16–30, 31–60) and that it goes down | 24 of 24 passed, 3 at once, beside 16 CPU-bound processes (load 44) |
| client `maintenance.browser.spec.tsx` "runs Regenerate from the palette" (found under load) | A real race: Restore original stays available until the item's full view says there is no original. The spec read it right after Regenerate became available, so a slow full-item request failed it (1 of 3 full runs at load 26) | Wait for Restore original to become unavailable inside the same `waitFor` | With full-item reads delayed 1 s by an MSW handler, the old spec fails every time and the new one passes |
| client `test/spikes/c1` width-change and scroll checks; `grid/perf.browser.spec.tsx` 50k layout budget | Timing assertions inside the parallel browser project. 15 Chromium workers plus other worktrees compete for the CPU, so long tasks and slow runs measure the machine (M3F §4, B5 §6, M4 §5, §10). Idle, the layout median is 2–4 ms against 50 ms | `test/timingBudgets.ts`: the budgets apply only with `WPU_TIMING_BUDGETS=enforce`, which the local perf tier sets when it runs the file alone (`--maxWorkers=1`), as for a1-perf (D46). Elsewhere (the parallel suite, the report-only `[perf]` CI job) only a hung UI (2 s) fails, and the numbers and any overrun are logged | Both files pass alone with budgets enforced. Four full browser-project runs beside 16 CPU-bound processes (load 38–44) had no timing failure |
| a1-perf "select all then M": 52–63 ms tasks | **Not GC.** A Chromium trace of 15 openings at 50k shows no GC in the long work. Pressing M runs about 37–40 ms of script, followed directly by a 13–18 ms style recalculation and 3 ms of layout; when both fall into one task it is 53–63 ms. Alone, 5 of 15 openings had one such task, so the median-of-5 rule fails roughly 1 run in 5–10 | Not a test fix: the Move dialog's open path needs to get cheaper (product code, e.g. defer the "From" computation or the dialog's first render). Left for the owner (§9) | A Chromium trace from a temporary spec (not committed): every opening ran a 37–40 ms script call, then a 13–18 ms `UpdateLayoutTree`, with no GC events in either; `a1-perf` alone ×3 |
| `shell/responsive.browser.spec.tsx` "keeps the focused tile in view across the 900 px breakpoint" (rotating back to portrait); and "Failed to fetch dynamically imported module" in full browser runs | **Phase 2: the same cause.** A Chromium NetLog of a failing run showed queued requests to Vite failing at once with `ERR_NETWORK_CHANGED` after network-change notifications: Docker adds and removes host interfaces and bridge addresses for every container and network it starts or stops (other worktrees' stacks, wp-cli one-offs), and Chromium flushes its socket pools on each change. A request in flight then fails, whether a test file's import or a module the app loads mid-test. Phase 1's rotation failures happened while this session's own stack suites were starting containers; the 30 passes alone had no container activity. Vite's dependency optimisation was not involved | `client/scripts/isolated-network.mjs`: the client's `test`, `test:unit` and `test:browser` scripts run Vitest in a private network namespace (loopback and a veth pair); off Linux or where unshare isn't allowed (containers, CI, which have their own namespace) it runs as before | Responsive spec, 3 at a time beside a loop creating and removing a Docker network with a container: not isolated, 24 of 24 runs failed to import, and with a pause between cycles 12 of 24 failed (one mid-test, "Unable to find role=gridcell" in the rotation test); isolated, 0 of 48. Full runs: 122 import failures at load 29 without isolation, none in 9 full runs at load 21–73 with it |

Also fixed in phase 2: the contextmenu "closes when the grid or the page scrolls" spec waited 100 ms for
a listener the menu adds in its second animation frame (now waits the frames; 24 of 24 at load 26), and
detail's edge specs now read the announcement feed instead of the live region's last message (60 of 60
at load 50–62).

### "Twice in a row" in the docs

- **Prescribed** (changes in phase 2): `docs/media-manager/tracks/M4-wave-B.md:159`
  (`npm run test -w client  # twice in a row; includes the bundle budget`).
- **Reported in handoffs** (history, leave as is): `B2-handoff.md:103`, `B4-handoff.md:48`,
  `B5-handoff.md:107`, `B6-handoff.md:122` (×2), `M3-integration.md:176`, `:177`, `:189`,
  `M4-integration.md:169`, `:408` ("three times in a row"), `:525`, `:592`, `:603`,
  `A1-handoff.md:119`, `:121`, `S2-handoff.md:191`, `D-m1-handoff.md:33`, `:43`.
- No other brief or the repo `CLAUDE.md` asks for repeated runs.

## 4. Speedups made in phase 1 (on `mm/test-speed`)

| Change | Before | After |
|---|---|---|
| Upload-recovery tests: the dev mu-plugin's `X-WPU-Dev-Die-In-Subsizes` header (local installs only) makes PHP hit its time limit when WordPress saves the first sub-size; 1600×1200 gradient JPEGs replace the 6000×4000 ones. It replaces `X-WPU-Dev-Time-Limit`. Job polls in the spec wait 200 ms | `upload.live.spec.ts` 55.9 s; server-live 79 s; contract "PHP dies" 27.1 s × 3 installs | 10.8 s; server-live 34 s; 3.6 s × 3 (about −115 s per gate) |
| Dev variant switches bump `wpu_rev`, so the app server re-reads `/info` at its next 2 s rev poll instead of after its 30 s cache; live waits poll every 250 ms–1 s | live b4 "as an Author" 34.2 s, and b3's Trash switches can wait up to 30 s each | 7.4 s in the final run (§4.1) |

No real heavy upload check remains. The simulated death takes the same PHP path: a time-limit fatal after
the insert, with the token kept and sub-sizes missing. What it doesn't prove is that a 24 MP photo really
outlasts 30 s, which depends on the machine, not on the code. If the owner wants it, one heavy case
could run in the `[perf]` job.

### 4.1 Final full run on `mm/test-speed`

One sequential run at the end, load average under 1 at the start (`dev/run test all` as one step, its
suites read from the log's timestamps). Every suite passed; no test failed or was rerun.

| Step | `a09a433` | `mm/test-speed` | Notes |
|---|---|---|---|
| host steps (npm ci … plugin build) | 82 s | 82 s | client browser 64.2 s |
| `dev/run up test` (stack running) | 14.9 s | 19.2 s | the app image was rebuilt |
| lint + typecheck + unit (in the runner) | | 69 s | unit runs server and client again, as `test all` does |
| plugin-static | 18.6 s | 16.6 s | |
| plugin-contract | 547 s | 468 s | 142 s, 141 s, 135 s per install |
| server-live | 79.2 s | 21.7 s | |
| e2e-mock | 191.3 s | 207 s | 233 passed; same tests, run-to-run noise and a fresh mock build |
| e2e-live | 382.8 s | 336 s | b4 "as an Author" 34.2 → 7.4 s; b3 unchanged (19.1 s: its switches rarely met a cached `/info`) |
| `dev/run test all` | | 1122 s | |
| version-bump | 4.6 s | 3.5 s | |
| perf tier: a1-perf alone; client timing specs alone | | 52 s; 17.6 s | both enforce their budgets and passed |

Phase 1 saves about 3 min of the 24-minute gate. The structural changes in §5 are where the rest is.

## 5. Ranked opportunities

Savings are on the sequential full gate, measured or estimated from the measurements above.

| # | Change | Saving | Risk | Phase |
|---|---|---|---|---|
| 1 | **plugin-contract:** run the full contract once (the `plugin` install), and on `oldest` and `mu-plugin` only the install-sensitive files (`lifecycle`, `info`, `rev`, `collection`, `field`, `maintenance`, `dev-stack`, `media`), about 25 s each. Skip `oldest` while it resolves to the current build | about −300 s | Low–medium: image, usage, folder, facet and upload behaviour doesn't depend on where the plugin is installed; choose the subset by what activation, schema creation and `plugin_dir_*` touch | 2 (dev/run) |
| 2 | **e2e: one flow per test, axe in both schemes at each checkpoint** (the pattern `support/axe.ts` documents) instead of a dark copy of every flow | mock −390 s test time (about −60 s wall at 8 workers); live about −125 s wall | Low: no test asserts anything scheme-specific but axe. Needs the track docs' "both schemes" wording to say "axe in both schemes" | 2 (test code + docs) |
| 3 | **Prune e2e tests that repeat client browser specs** (§8). Keep one e2e axe pass per screen and the steps only e2e can do (real drags, downloads, file pickers, reloads, reduced motion, WebKit touch) | mock about −250 s test time on top of #2; live b6-responsive −48 s and other pure-client live flows about −60 s | Medium: per test, decide which unique step to keep (listed in §8) | 2 |
| 4 | **e2e-live on more than one stack:** shard the live project over 2–3 WordPress stacks (`--shard`), each restored from the same snapshot. The same mechanism runs the three plugin-contract installs and server-live in parallel | e2e-live 383 → about 150 s; plugin-contract installs in parallel | Medium: `dev/run` needs N test stacks per worktree (ports, project names), about 1.5 GB RAM each | 2 (dev/run) |
| 5 | **Run independent suites concurrently in `dev/run test all`:** lint, typecheck, unit, plugin-static and version-bump need no stack, so they can run during `up` and seeding; e2e-mock never touches WordPress, so it can run beside plugin-contract or server-live (those are WordPress-bound and light on the host CPU) | about −250 s (static ≈ 100 s and e2e-mock ≈ 170 s hidden) | Low–medium: interleaved output (keep per-suite logs, print a summary); CPU contention for e2e-mock | 2 (dev/run) |
| 6 | **Seed snapshot cache:** keep `small` and `large` snapshots in a shared host cache keyed by a hash of `dev/wordpress/seed/`, `dev/fixtures/`, `dev/wordpress/setup/`, the WordPress and plugin pins and the base snapshot, and restore instead of seeding when the key matches; `actions/cache` in CI | seed small 89 → about 5 s on a hit; seed large 211 → about 15 s | Low–medium: the key must cover every input; restores already run `after_restore` | 2 (dev/run, CI) |
| 7 | **e2e-mock:** `fullyParallel: true` for the mock project, and the 50k flow (`a1-perf`) out of the default run into the perf tier, where it runs alone and is enforced | 191 → 169 s measured with per-test parallelism; −85 s test time without a1-perf | Low: mock tests share no state (no `beforeAll`, no serial mode); passed fully parallel at 8 and 12 workers | 2 (config) |
| 8 | **Client job polling:** make `JOB_POLL_MS` a test-settable policy (as the server's `resumePolicy`) and set it to 50 ms in the browser test setup. Split `editor.browser.spec.tsx`, the critical-path file | client browser 64 → about 45 s (editor 42.7 → about 21 s at full load) | Low: a one-line product seam | 2 (product seam) |
| 9 | **Client perf files to the perf tier:** `grid/perf.browser.spec.tsx` (16.6 s) and the C1 spike (11.3 s, see §8) run only in the perf tier with `--maxWorkers=1` | −28 s test time, less load for the rest of the project | Low | 2 |
| 10 | **Contract `-scaled` cases on small images:** a dev hook that lowers `big_image_size_threshold` on request (the plugin reads it through the filter), so `images.spec.ts` uses about 1200 px originals | about −35 s per install | Medium: tests and the seed assert 2560 px; `/info` reports the threshold | 2 |
| 11 | Axe helpers: wait for finite animations (`document.getAnimations()`) instead of 400 ms | up to about −60 s of e2e test time | Medium: a fade starting after the check would race axe's colour-contrast rule | 2 |
| 12 | `after_restore` in one wp-cli container (one `eval-file`) | about −4 s per restore, about −25 s per gate | Low | 2 (dev/run) |
| 13 | PHPStan result cache in a volume | about −8 s warm | Low | 2 |
| 14 | perf: fewer runs for the unbudgeted baselines (core media search is 29 s) | about −25 s per perf run | Low | 2 |

With #1, #2, #5, #6 and #7, the full local gate goes from about 24 min to about 8–10 min. Adding #4 and
#3 brings it to about 6 min.

## 6. Proposed gate

### (a) While a track works: targeted

Run only what the change can affect. Never run a suite twice to prove stability; a flaky test is a bug.

| Changed | Run |
|---|---|
| anything | `npm run check`; `npm run typecheck -w <touched workspaces>` |
| `client/src/**` | `npm run test -w client -- --changed feature/media-manager` (Vitest follows imports, so it picks the related unit and browser specs); `npm run budget -w client` when imports or lazy chunks changed |
| `server/src/**` | `npm run test -w server -- --changed feature/media-manager`; `dev/run test server-live -- <the live specs of that area>` when it talks to WordPress |
| `plugin/**` | `dev/run test plugin-static`; `dev/run test plugin-contract -- tests/contract/<area>.spec.ts` on the `plugin` install only (`WPU_CONTRACT_INSTALLS=plugin`, new) |
| a feature's UI flow | `dev/run test e2e-mock -- mock/<track>*.spec.ts` (Chromium); its `*.webkit.spec.ts` only when touch or Safari code changed; `dev/run test e2e-live -- live/<track>.spec.ts` only when the flow's server or plugin side changed |
| performance-relevant paths (grid, `core/collection`, `justifiedLayout`, the plugin's `Query`/`Index`, selection at scale) | the perf tier below |

Spec files are already named by track (`a1`–`a4`, `b1`–`b6`, `m4-*`). Phase 2 adds a mapping from source
directories to those prefixes. `dev/run test changed [--base <ref>]` would then run the table above in
one command.

### (b) Once at the end of a track: the full gate, once

```sh
npm ci
npm run check
npm run typecheck -w client -w server -w e2e
npm run build
npm run test -w server
npm run test -w client          # once; includes the bundle budget
npm run budget -w client        # report the initial-chunk number
npm run build -w plugin
dev/run up test
dev/run seed small              # a restore when the snapshot cache matches (#6)
dev/run test all                # parallel inside (#5); fails on any failure, no reruns
dev/run down                    # keep the volumes
```

Add the perf tier only when performance-relevant code changed. A failing test is fixed or reported with
its root cause; it is never rerun until green.

**Perf tier** (`dev/run test perf-tier`, new; today the three commands):

```sh
dev/run seed large && dev/run test perf
dev/run test e2e-mock -- mock/a1-perf.spec.ts --workers=1
npm run test:browser -w client -- --maxWorkers=1 src/media-manager/features/grid/perf.browser.spec.tsx
```

### (c) CI

- **On push and PR** (`media-manager.yml`), as parallel jobs:
  - `static`: unchanged;
  - `e2e-mock`: up, no seed, the mock project (optionally two `--shard`s);
  - `live`: up, seed small from the snapshot cache, then server-live and e2e-live;
  - `contract`: up, seed small from cache, plugin-contract (or a matrix of the three installs).

  The longest job is then about 8–10 min on a GitHub runner instead of one 25–30 min job.
- **With `[perf]` only:** the perf tier (seed large from cache, perf, a1-perf alone, the client timing
  specs alone), report-only as a whole per D46: `WPU_PERF_REPORT_ONLY=true` makes the tier run the timing
  checks with `WPU_TIMING_BUDGETS=report`, so only a frozen UI fails, and their numbers go to the job
  summary and `test-results/perf-tier/timings.md`.

## 7. Phase 2 changes (exact)

- **`dev/lib/suites.sh`:**
  - `suite_server_live` passes `$(quoted_extra_args)` to Vitest;
  - `WPU_CONTRACT_INSTALLS` (default `plugin oldest mu-plugin`) and a smaller file list for `oldest` and
    `mu-plugin` (#1);
  - `suite_all` runs the static suites in the background while the stack starts, and e2e-mock beside
    the WordPress suites, with per-suite logs and the same summary (#5);
  - a `perf-tier` suite;
  - the seed cache (#6).
- **`e2e/playwright.config.ts`:** `fullyParallel: true` for the mock project only; `a1-perf.spec.ts`
  tagged `@perf` and excluded with `grepInvert` unless `WPU_PERF=1`.
- **`client/vitest.config.ts`:** `grid/perf.browser.spec.tsx` excluded from the default browser project and
  run by the perf tier (or `describe.runIf(budgetsEnforced)`).
- **`.github/workflows/media-manager.yml`:** split `integration` into `e2e-mock`, `live` and `contract`
  jobs, add `actions/cache` for `dev/.cache/snapshots`, and move a1-perf and the client timing specs
  into the `[perf]` job.
- **Docs wording:**
  - `tracks/M4-wave-B.md:159`: `npm run test -w client          # once; includes the bundle budget`.
    Under "Gate before handing back", add: "While working, run only the affected specs (test-speed.md
    §6a). Run the full gate once at the end. A flaky test is a bug: fix its root cause, never rerun until
    green."
  - `tracks/M4-wave-B.md` "Tests and gate": replace "e2e flows in mock and live mode, both schemes, with
    axe" with "e2e flows in mock and live mode, axe in both schemes at each checkpoint; one flow per
    test".
  - `tracks/README.md` "Done means" 2: add "the targeted runs of test-speed.md §6a while working, the
    full gate once at the end, and the perf tier only when performance-relevant code changed".
  - `implementation-plan.md` §6: the job table from §6c here and the snapshot cache. §8: a row for the
    perf tier ("timing budgets are enforced only when run alone; parallel runs fail only on a hung UI",
    extending D46 to the client browser specs). §0: a decision for zero flaky tests and no repeat runs.
  - Repo `CLAUDE.md` "Conventions": "The client has no tests" is stale (it has Vitest unit and browser
    projects).

## 8. Prunable tests

From the measurements and an audit of overlaps (file:line on `a09a433`). "Unique" names what would be
lost and must move elsewhere first.

| Tests | Why | Unique coverage to keep or move | Saving |
|---|---|---|---|
| Every dark-scheme copy of an e2e flow (75 mock, 30 live) | The same flow again, for axe in dark mode | Axe in dark mode → run axe in both schemes inside the light flow | mock 394 s, live 125 s |
| e2e mock `b4-system.spec.ts` :34, :73, :93, :111, :124, :157, :167, :186, :238, :257 | One-to-one with `system/screens`, `app/boot/Boot`, `system/banners` browser specs | axe on each screen; :186's "cached grid stays visible". Keep :276 (reduced-motion hairline exists only here) | most of 93 s |
| e2e mock `b3.spec.ts` :136, :182, :235, :260, :303, :396, :460, :516, :540, :630 | Same flows and strings as `trash/deleteMenu`, `delete`, `confirm`, `author`, `trashView`, `download` browser specs | axe on the menus and confirms; :182's toast Undo for 2 items; :303's real Backspace. Keep :63 (Ctrl/Cmd+Z after Remove from) and :647 (real downloads) | about 120 s |
| e2e mock b5 (`support/b5.ts` :93, :117, :136, :151 in mock) | One-to-one with `command-ui/commandUi.browser.spec.tsx` | axe | about 25 s |
| e2e mock folder scenarios (`support/folders.ts` :436, :458) | Same names and assertions as `folders/column.browser.spec.tsx` :281, :267 | axe | about 10 s |
| e2e mock b1 :227, :273, :294 | Same as `editor` :294 and `maintenance` :68, :95 | axe on the confirm; Start over's focus | about 20 s |
| e2e mock b2-upload :153 | Same as `upload.browser.spec.tsx:165` | axe; the "1 upload failed" header | 18 s |
| e2e mock slice `support/slice.ts` :320 | Equals `detail.browser.spec.tsx:468`, no axe | none | small |
| e2e live `b6-responsive.spec.ts` (all 9) | Pure client layout; the seed only fills tiles; mock b6 covers it | none | 48 s |
| e2e live pure-client steps: a2-detail :102, :165, :282, :309; slice :151, :267, :320; a1 "selection bar, quick peek…"; b5 :93, :117; m4-breadcrumb :165, :222, :240, :253 | Repeat mock flows with nothing server-specific | none (keep a2 video/audio/PDF, slice autosave and sub-path, a1 filters, b5 hidden-item search, a3 :215/:300) | about 60 s |
| `client/src/media-manager/test/spikes/c1/VirtualJustifiedGrid.browser.spec.tsx` (6 tests) and `VirtualJustifiedGrid.tsx` | Tests the C1 spike's own grid, which isn't shipped; its numbers are recorded in `spikes/C1.md`; the real grid has `grid.browser.spec.tsx`, `perf.browser.spec.tsx` and e2e a1-perf | The width-change anchoring check runs the shipped `captureScrollAnchor`/`scrollTopForAnchor` in a real layout; move one such test onto the real `GridView` first. Keep `syntheticCollection.ts` (used by `justifiedLayout.spec.ts`) | 11 s |
| e2e mock `a1-perf.spec.ts` "with the mock's placeholder pictures (for the record)" | Asserts nothing; a report | none (move it to the perf tier with the app flow) | 12 s |
| client `inspector/summary.browser.spec.tsx:341` ("the Edit tab's stub", :350, :375, :387) | Tests the pre-B1 stub, which production never renders since B1 registers the real panel | none; delete together with the stub in `EditPanel.tsx` | small |
| client `trash/trashView.browser.spec.tsx:266` | Strict subset of `trash/inspector.browser.spec.tsx:67` | none | small |
| client `folders/detailTargets.browser.spec.tsx` :121, :131 | Inside `detail/detail.browser.spec.tsx:153`; keep :139 (multi-selection) | none | small |
| client `folders/operations.browser.spec.tsx:260` | Covered by `contextmenu.browser.spec.tsx` :91, :101 | none | small |
| plugin-contract `oldest` and `mu-plugin` full runs | Same 240 tests as `plugin` (#1) | the install-sensitive subset | about 300 s |

Lower-confidence candidates (decide per test): `grid.browser.spec.tsx:71` vs `ctrlclick.browser.spec.tsx:71`
(the same click model, user-event vs real clicks); `summary.browser.spec.tsx:311` vs
`saveNext.browser.spec.tsx:375`; `Shell.browser.spec.tsx:38` vs `harness.browser.spec.tsx:108`; the
"not built yet" test names in `info.browser.spec.tsx:367`, `toolbar.browser.spec.tsx:41` and
`edges.browser.spec.tsx:244`, which should be renamed rather than deleted.

## 9. Decisions for the owner

1. **Colour schemes in e2e:** one flow per test with axe in both schemes (#2), replacing "both schemes"
   in the briefs?
2. **Pruning:** approve the list in §8, in particular the axe-only e2e tests (option: one axe sweep spec
   per screen instead), live b6-responsive, and the C1 spike spec.
3. **plugin-contract:** the full suite on `plugin` only, with a subset on `oldest` and `mu-plugin` (#1);
   or all three in parallel on three stacks (#4).
4. **`dev/run` work:** parallel `test all` (#5), more than one test stack per worktree (#4), and the
   snapshot cache (#6). Which of them, in which order?
5. **Product seams for tests:** `JOB_POLL_MS` as a settable policy (#8). Separately, the Move dialog's
   open path at 50k selected (about 40 ms of script plus 15 ms of style work) sits on the 50 ms budget
   and makes a1-perf's median check fail about one alone-run in 5–10. Should a track make it cheaper,
   or should the budget for that action change?
6. **Perf tier contents:** a1-perf alone, the client timing specs alone, and the `large` perf suite.
   Should one real heavy upload (a 24 MP photo outlasting PHP's limit) run there too?
7. **CI split** into parallel jobs with the snapshot cache (§6c).
