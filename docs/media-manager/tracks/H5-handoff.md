# H5 handoff: performance at 50k and test health

Track [H5](H5.md) of M5 ([M5.md](M5.md)), on `mm/h5`, branched from `feature/media-manager` at `16d1c90`
(batches 1 and 2 merged). Not pushed.

## 1. What works

- **Every plan §9 budget is measured** on the final code at 50k (§2), first tiles included, by
  `dev/run test perf-tier`. The tier's new last step, `first-tiles`, also runs alone:
  `dev/run test first-tiles` (it seeds or restores `large` and rebuilds the app image itself).
- **First tiles: 581 → 291 ms cold, 455 → 171 ms warm** (median of 7, large seed): the app no longer
  waits 300 ms for React's Suspense reveal throttle before it asks for its data (§3).
- **Select all then M at 50k:** 0 of 50 openings over 50 ms in a1-perf alone ×10 (2 of 50 before) (§4).
- **CI:** e2e-mock runs on three runners and `unit` on its own; e2e-mock's shards and e2e-live's stacks
  use Playwright's `--shard` test by test (D115, §6).
- **Test infrastructure:**
  - the browser runner's start-up failures ("The iframe … did not become ready within 60000ms") are
    root-caused and gone (§7);
  - `WPU_CPUSET=github` pins the test stacks like a 4 vCPU GitHub runner; `dev/run cpuset github`
    prints the CPUs for `taskset` on the host (§8);
  - extra test stacks are capped by free memory on Linux (§8);
  - the lazy-chunk waits hold up to a load of about 85 (§9).
- **Flakes:** every one met in this track is root-caused and fixed (§7).
- **Owner decisions D112–D114** (§5, §4, §13): the scroll frame is accepted, the chunking stays, and the
  client's hashed assets are now served immutable (a missing one answers 404).

## 2. Plan §9 budgets at 50k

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

## 3. First tiles

**The measurement** (`e2e/live/first-tiles.perf.spec.ts`, tagged `@perf`): the production image under
`/wp-upload/` behind the test proxy, the `large` seed (50 000 items), logged in through `POST session`,
1440 × 900. It times navigation start to the first frame after a tile's picture has loaded (a capturing
`load` listener on grid images, then two animation frames). Seven cold loads (a new browser context each:
an empty HTTP cache), seven warm reloads in one context, and for the record seven cold loads with 50 ms
added to every response by Chromium's network emulation. It prints the median, the p95 and the network
shape: requests before the first tile by kind, bytes, protocol, how many scripts and stylesheets came
before the first API call and when they ended, when the API calls ended, when the first picture was
requested. Enforced only with `WPU_TIMING_BUDGETS=enforce` (the local tier): p95 ≤ 1.5 s cold and warm,
and the first API call at most 150 ms after the boot scripts (median).

**What it found:** every load sat idle for about 250 ms. A Chromium trace of a cold load showed no
main-thread work from 85 to 342 ms, then a timer firing the app's first render. `App.tsx` rendered the
media manager through `React.lazy` under `<Suspense fallback={null}>`: the empty fallback committed at
about 40 ms, the chunk arrived at about 80 ms, and React held the revealed content back until 300 ms after
the fallback appeared (its Suspense reveal throttle). The session check, the first request, waited for
that render.

**The fix (grant, `9b50743`):** `main.tsx` imports the media manager's chunk itself and renders once it
has loaded; `App.tsx` is gone. The entry still holds no media-manager code, the chunk is still lazy, and
the bundle budget's definition (D89) is unchanged, so no owner decision is needed: the brief's static
import (one combined budget) wasn't necessary.

| Median (p95) of 7, ms | Before | After |
| --- | --- | --- |
| cold cache | 581 (936) | 291 (676) |
| warm cache | 455 (510) | 171 (189) |
| first API call after the boot scripts, cold | 311 | 14 |
| cold, 50 ms per response, HTTP/1.1 | 1508 (1578) | 1512 (1578) |

The first cold load of a run is always the slowest (the app server's caches start cold). Network shape
after (cold, last run): 145 requests before the first tile (93 scripts, 15 stylesheets, 3 fonts, 5 API
calls, 1 `session`, 28 pictures), 1.55 MB, all HTTP/1.1 (the test proxy has no HTTP/2); 55 scripts and
stylesheets before the first API call, loaded by 84 ms; API done at 229 ms; first picture requested at
248 ms.

The 50 ms case doesn't improve because there the boot scripts take longer than the throttle anyway
(55 files over six HTTP/1.1 connections: loaded by 778 ms), then the API calls run one after another
(session → bootstrap → collection, facets, rev → items: done at 1447 ms).

## 4. The chunk count (47 initial files)

**Numbers first**, all with the first-tiles spec (median of 7 cold loads):

| Build | Boot files before the first API call | Local | 50 ms per response, HTTP/1.1 | 50 ms per response, HTTP/2 |
| --- | --- | --- | --- | --- |
| today's chunking (47 initial media-manager files) | 55 | 581 ms (lazy root), 291 ms (after §3) | 1508 ms (boot files loaded by 774 ms) | 762 ms (loaded by 399 ms) |
| one `vendor` group for all of `node_modules` (a `codeSplitting` group, measured, not kept) | 27 | 608 ms (lazy root) | 1171 ms (loaded by 488 ms) | — |

HTTP/2 was measured by enabling it on the test proxy for one run (not kept: `dev/proxy` isn't this
track's). The vendor group moves React and Mantine into one chunk the entry loads: entry 194.5 kB, initial
media manager 61.6 kB, 16.6 kB more in all than today, and it breaks the entry budget's definition.

**Decision: keep today's chunking.** On the dev stack (the budget's own setting) the file count costs
nothing measurable: the boot files load in about 80 ms. It matters only over a slow HTTP/1.1 link, where
halving the files saved about 340 ms of 1.5 s, and HTTP/2 saves more (750 ms) without touching the build.
**Owner decision D113 (2026-12-14):** today's chunking stays; the README recommends HTTP/2 at the reverse
proxy (H6 writes that sentence).

## 5. Select all then M, and scrolling, at 50k

**Select all then M (grant, `2add4e1`).** a1-perf alone ×10 before: 2 of 50 openings had a task over
50 ms (53 and 62 ms), medians passing. Per-opening CPU profiles (30 openings, a minified build with source
maps; `/tmp` tooling, not committed): the open path is about 20 ms of script plus about 10 ms of style and
layout (the 37–40 + 13–18 ms of M4 are gone with the earlier fixes); the slow openings were the ones a
garbage collection of 25–32 ms landed in. Sampled allocation profiles: 5–8 MB per opening, 2.6 MB of it
`cachedItemsById`'s map of every cached item, plus `readTargets`' array of 50 000. Now up to 100 targets are
read while the dialog opens, one cache lookup each, so one item's title and "From" show at once; more are
read in a transition, a task of its own after the first paint, and "From" and Current follow. a1-perf
alone ×10 after: **0 of 50 openings over 50 ms**, 10 of 10 passed. Test: `MoveDialog.browser.spec.tsx`
"reads a large selection's folders after it opens: From and Current follow" (fails with the deferred read
switched off).

**Scrolling (grant, `de6f34d`).** a1-perf's scroll budget (no task over 50 ms, best of three passes)
failed 1 of 10 alone-runs: all three passes had a 52–63 ms task. A trace of the long jumps: the grid's
scroll listener read `scrollTop` right after the virtualizer's listener had put a screenful of new rows in
the DOM, which recalculated their style inside the event (24–38 ms). It now takes the offset the
virtualizer already read. Largest task in a three-pass trace: 60 → 47 ms; a1-perf alone ×10: 10 passed,
4 tasks over 50 ms in 14 passes (at most 54 ms) against 5 (60 ms). **Not fully fixed:** the frame's own
style recalculation of the new rows (25–30 ms) still shares a task with the scroll listeners (about
11 ms), so a long jump can still reach 50–54 ms; the best-of-three rule absorbed it in 20 of 20 runs after
the fix. Making it cheaper needs fewer elements or style work per tile, or the virtualizer rendering
outside the scroll event (`useFlushSync: false`, at the cost of a blank frame on fast scrolls).
**Owner decision D112 (2026-12-14):** the occasional 50–54 ms frame is accepted for 1.0; tiles and the
flush behaviour stay as they are.

## 6. CI time

**Before** (GitHub run 48532053995, the batch 2 PR, all green): **11 min 9 s** for the run. The longest job
was `e2e-mock` at **11 min 5 s**: checkout and caches 14 s, `up test` 2 min 13 s (54 s of it importing the
runner image from the Actions cache), then `test e2e-mock` 8 min 17 s, of which the mock build is about
10 s and the tests 8.0 min on 2 workers (945 s of test time; 31 % of it WebKit specs). Then `live`
8 min 25 s (its runner image import took 2.5 min that time; 32–78 s in other runs), `static` 7 min 11 s
(`unit` 4 min 11 s of it, 213 s the client's browser specs on 3 workers), `contract` 6 min 36 s.

**What changed** (`media-manager.yml` and `dev/run` only; every job still checkout → caches → `dev/run`;
actionlint clean; `permissions: contents: read`, no publishing, triggers unchanged):

- `e2e-mock` is a matrix of three runners, each running `WPU_E2E_MOCK_SHARD=<i>/3 dev/run test e2e-mock`,
  which passes Playwright's `--shard=<i>/3`. Its timeout is 20 min (was 30).
- `unit` moved out of `static` to a job of its own.
- `e2e-live`'s project is fully parallel now, so `--shard` splits its tests, not its files, over the
  stacks (it had split files: 114 s against 82 s of tests on GitHub).

**After, estimated by emulating the runner** (`WPU_CPUSET=github`: 4 threads, 2 Playwright workers; the
same commit's whole e2e-mock took 449 s there against GitHub's 497 s step, so GitHub ≈ 1.1 × local):

| Job | Before | After (estimate) |
| --- | --- | --- |
| `e2e-mock` | 11 min 5 s | 3 runners of about 5 min 50 s: 14 s + `up` 2 min 13 s + shard 157–163 s local (≈ 3 min on GitHub) + 20 s |
| `static` | 7 min 11 s | ≈ 3 min (lint with the runner image, typecheck, plugin-static, version-bump, audit) |
| `unit` | (in `static`) | ≈ 5 min 30 s (setup and runner image ≈ 1 min 20 s, `unit` 4 min 11 s) |
| `live` | 8 min 25 s | ≈ 6 min 20 s with a typical runner-image import, ≈ 8 min 10 s with a slow one like that run's |
| `contract` | 6 min 36 s | unchanged |
| **Whole run** | **11 min 9 s** | **≈ 6.5 min** (≈ 8 min when `live`'s image import is slow) |

The orchestrator's push will show the real times; the runner-image import (32–150 s across runs) is
now the largest variable.

**Measured on GitHub (PR #53, shards split by duration then):** each e2e-mock shard 5.4–6.1 min, the whole
run about 9.5 min.

**D115 (owner, 2026-12-14): no duration files.** The first version spread spec files by committed and
recorded durations; the owner found the files fragile (every added, renamed or removed spec means
updating them). Now both suites use Playwright's own `--shard` over fully parallel projects (`6d2d244`):
tests are split evenly by count, with nothing to update. On a runner's CPU count (`WPU_CPUSET=github`):

| Shards | By durations | By Playwright's `--shard` |
| --- | --- | --- |
| e2e-mock 1, 2, 3 | 159, 157, 163 s | 138, 209, 132 s |
| e2e-live 1, 2 | 100, 121 s | 114, 103 s |

The longest e2e-mock shard is about 45 s longer (about 50 s on GitHub); e2e-live comes out more even.
Accepted, as the owner asked. Live isolation: within a shard the live tests still run one at a time
(`--workers=1`, one stack each); every file resets its per-test state in `beforeEach`/`afterEach`
(`TestData`, variant restore, upload cleanup), none uses serial mode or a shared `beforeAll`, so a test can
land on any stack in any mix. The full sharded e2e-live passed on three stacks and on two pinned ones.

## 7. Flakes: root causes and fixes

| Where | Symptom | Root cause | Fix | Proof |
| --- | --- | --- | --- | --- |
| client browser runner (any targeted run) | "The iframe … did not become ready within 60000ms", about 1 run in 5, never a full run | `VITEST_BROWSER_DEBUG=1`: the failing iframe's page loaded but its tester never posted `ready`; its module requests had failed. `ip monitor` inside the private network namespace (`isolated-network.mjs`): the kernel adds the veth pair's IPv6 link-local addresses 1.5–1.7 s after the link comes up, just as Chromium loads the first test iframes, and Chromium fails requests in flight on an address change (`ERR_NETWORK_CHANGED`), the very thing the namespace exists to avoid. Full runs spend longer starting up, past that moment | No link-local addresses on the pair (`addrgenmode none`) and a fixed documentation-range IPv4 address on it before the browser starts (without an address Chromium reports itself offline and the app's specs fail) (`a582172`) | Two spec files run alone: 9 of 42 runs failed to start before; 0 of 43 after |
| e2e mock `keyboard-only.spec.ts` "search, sort, filter and select" | 2 selected, one `aria-selected` tile (baseline gate; 1 of 48 at load 17) | Its keys reached the grid while it still showed the filtered rows (`aria-busy`), so X and Shift+→ selected neighbours there; once the unfiltered rows replaced them, the second item was off-screen (the failure's page snapshot) | Wait for the grid's `aria-busy` to clear after Clear all (`667f7ee`) | 192 of 192 at load 14 after |
| client `batch.browser.spec.tsx` "reports a partial Undo with the real count" | no Undo message (full run at load 46) | It waited for the fake library to hold the new captions, then undid at once, before the app had the save's answer and registered its Undo | Wait for `canUndo()`; the same wait in two usage specs that undo after waiting only for the fake (`9e27dc3`) | With the save held 1.5 s by an MSW handler: fails every time before, passes after |
| perf tier: a1-perf select all then M; scrolling | tasks over 50 ms | §5 | §5 | §5 |
| e2e live `author-permissions.spec.ts` "…a mixed selection edits and deletes only the own items" (GitHub, PR #53) | axe `color-contrast` on the inspector's save status (`.status`) | "Saved" starts fading out 1.55 s after it appears (220 ms, `saved-fade`), the app's one delayed animation; the axe check after the caption save landed in that fade. The axe helper emulates reduced motion, but nothing stopped this fade under it | Under `prefers-reduced-motion: reduce` "Saved" doesn't fade; it stays fully visible until it goes (`a193cf5`). Checked the rest: the other text-bearing fades (peek, editor) end within the helper's 400 ms settle, the folder flash already stops under reduced motion, the return ring changes no text, and every other colour or opacity transition takes 90 ms | With the animation held part-way (opacity 0.01) axe failed on the same selector before and passes after; the live test alone under `WPU_CPUSET=github --repeat-each=15`: 15 of 15 |

Flakes seen in M5 before this track (batch notes): the detail nudge read after its animation cleared it,
the delete menu's lazy-chunk wait, the kept-Undo spec checking the server instead of the app, the
keyboard-only upload flow's focus after a re-layout, the per-user live switch counting any rev poll, and
on GitHub the Trash confirm's Enter before its focus. All fixed in their batches.

## 8. Test infrastructure

- **`WPU_CPUSET=github`** (`dev/lib/stack.sh`): pins the test stacks to the machine's last two cores and
  their hyperthreads (four cores without hyperthreads), like GitHub's 4 vCPU runner; Vitest starts 3
  workers and Playwright 2 there. `dev/run cpuset github` prints the list, for
  `taskset -c "$(dev/run cpuset github)" npm run test:browser -w client -- <file>` on the host.
  **Checked against a race that reached CI:** the Trash-on axe sweep without the focus wait added after
  its GitHub failure (`fa7be54`): `WPU_CPUSET=github dev/run test e2e-mock -- mock/axe-sweep.spec.ts
  --grep "Trash on" --repeat-each=30`: 4 of 30 failed at the toast, as on GitHub; with the wait 30 of 30
  passed.
- **Extra stacks by free memory** (`dev/lib/shards.sh`): on Linux, `test all`, `e2e-live` and
  `plugin-contract` read `MemAvailable`, keep 3 GB free and start only the extra stacks (1.5 GB each)
  that fit: e2e-live's shards go down first, then the contract installs run one after another. One line
  says what was chosen. `WPU_LIVE_SHARDS` and `WPU_CONTRACT_PARALLEL`, when set, win. Tests: 7 cases in
  `dev/tests/test-stacks.sh`.
- **Shards:** `WPU_E2E_MOCK_SHARD=<i>/<n>` runs one e2e-mock shard; it and e2e-live's stacks pass
  Playwright's `--shard` (`playwright_shard_arguments`), test by test (D115). Arguments after `--` win
  over the shard setting.
- **`dev/run test changed`** maps `e2e/live/*.perf.spec.ts` to the perf tier (and never to e2e-live).
- **wordpress.org outages (D116):** three CI jobs once failed `up` on a wordpress.org 502. The plugin zip
  and checksum downloads now retry what may pass later (no connection, timeout, 5xx, 429: five attempts,
  2 + 4 + 8 + 16 s, each logged; `dev/wordpress/setup/fetch-with-retries.sh`); a 404 fails at once and a
  mismatch is never retried. A verified zip's checksums are saved next to it, and when wordpress.org stays
  unreachable the cached zip is verified against that copy with a warning (none saved: nothing installed).
  CI caches `dev/.cache/downloads` in every stack job, saved only after a successful `up`. Tests: a fake
  curl in `dev/tests/fetch-with-retries.sh` (502 then 200, no answer and 429, 404, giving up); in the
  container, an unreachable checksum host fell back to the saved copy and, without one, failed clearly;
  `dev/run up test` from an empty download cache installed and verified both plugins. Changing
  `dev/lib/wordpress.sh` and `dev/wordpress/setup/` changes the seed cache key, so the first CI run seeds
  `small` (and `large` with `[perf]`) once.

## 9. Lazy-chunk waits

Brief item 6 and the batch notes' "three specs still wait with the default 1 s": the default isn't 1 s.
`test/setup/browser.ts` sets `asyncUtilTimeout: 4000` for every browser spec, so `grid/toolbar`,
`inspector/editDetails` and `core/keymap/tooltips` already wait 4 s for their lazy chunks, the same
suite-wide approach the rest use (a few add their own 5 s). There is no earlier readiness signal than the
chunk's UI appearing. The supported load, measured with busy loops beside the runs:

| Load | Run | Result |
| --- | --- | --- |
| 46 | the whole browser project (740 tests) | 739 passed; the failure was the Undo race in §7 |
| 85–87 | the whole browser project | 740 of 740 |
| 84 | the three specs alone, ×6, each a cold Vite | 6 of 6; slowest test 2.7 s of its 4 s |

Nothing changed in the specs for this. The earlier misses at load 44 likely came from failed module
requests, which §7's IPv6 fix also removes.

## 10. Test health

**Prune candidates and names** (`5169136`):

| Candidate | Decision | What covers it |
| --- | --- | --- |
| `grid.browser.spec.tsx` click model vs `ctrlclick.browser.spec.tsx` "a click focuses without selecting; Shift+click ranges…" | keep both | They differ: grid's uses synthetic events; ctrlclick's real pointer focuses the tile on press, before the Shift+click handler runs |
| `summary.browser.spec.tsx` "`E` opens the Edit tab, and again collapses the inspector" vs `saveNext.browser.spec.tsx`'s keymap test | removed from summary | saveNext's "opens the Edit tab, again collapses the inspector, and a third time opens it" now also checks `aria-pressed` and the reopen; it runs with one item selected, the removed test with none (the same command path) |
| `Shell.browser.spec.tsx` scheme storage vs `harness.browser.spec.tsx` "stores the scheme under its own key, not the old page's" | removed from harness | The old page is gone; Shell's spec checks the app's toggle stores `wpu-mm-color-scheme` |
| "not built yet" names in `toolbar`, `info`, `edges` | renamed | "… an action whose command isn't registered is disabled" |

**test-speed §5 #10–#14:**

| # | Item | Status |
| --- | --- | --- |
| 10 | contract `-scaled` cases on small images | not done: `contract` (6.6 min on GitHub) isn't the slowest job after the split |
| 11 | axe helpers wait for animations instead of 400 ms | half done earlier (reduced motion is emulated); the 400 ms settle per scheme remains in `e2e/support/axe.ts` (not this track's file). e2e-mock no longer sets the CI time, so left |
| 12 | `after_restore` in one wp-cli container | not done: about 4 s a restore, a few restores per job |
| 13 | PHPStan result cache | not done: CI starts without it anyway; `static` is now about 3 min |
| 14 | fewer runs for unbudgeted perf baselines | not done: the `[perf]` job is opt-in, not on the CI path |

**Slowest files after H3 and H4:** on GitHub, `axe-sweep` (106 s, 11 tests), `b6-responsive`,
`keyboard-only`, `keyboard.webkit`, `display-adaptation`, `b2-upload` (52–56 s each); the longest single
test is 17 s (`a3-folders` Move to…, two axe-sweep tests). The mock project runs fully parallel, so no file
is a critical path; the shards balance them. Nothing split.

## 11. Gate

Run once at the end, at `6e7d6e8`, `npm ci` first.

| Step | Result | Wall |
| --- | --- | --- |
| `npm ci` | ok | 6 s |
| `dev/run test all` | all 9 suites passed: stack 2 s (running and seeded), lint 1 s, typecheck 3 s, unit 88 s (server 796, client 1856 tests), plugin-static 19 s, plugin-contract 344 s (plugin 235, oldest 268, mu-plugin 158 s), server-live 44 s (58), e2e-mock 174 s (178 passed), e2e-live 222 s (36 passed, 1 skipped as before; shards 130, 133 and 121 s) | 485 s |
| `npm run budget -w client` | entry 69.89 kB (74.10), initial media manager 169.47 kB (200), 47 files | < 1 s |
| `dev/run test perf-tier` | all five steps passed with budgets enforced (§2) | 274 s |
| `ci.yml` host steps: `npm run check`, `typecheck -w client`, `build`, `typecheck -w server`, `test -w server` | all ok; server 796 tests | 8 s |
| `dev/run down` | done, volumes kept | — |

The memory line in the gate: "Memory: 25.4 GB available, about 1.5 GB per extra test stack, 3.0 GB kept
free: e2e-live on 3 stack(s), plugin-contract's installs at once".

**`dev/run test all` before and after:** 522 s at the start of the track (the stack was brought up in it,
107 s, and e2e-mock failed: §7), 485 s at the end with the stack running. The local gate's critical path
is the WordPress lane (plugin-contract then server-live, 388 s), which this track didn't change.

**Targeted runs while working:** every changed spec file; `MoveDialog`, grid and shell browser specs; the
mutation checks named in §3 and §5; `dev/tests/*.sh` and `dev/perf/*.test.mjs`; a1-perf alone ×10 three
times; first-tiles nine times (including the lazy-root mutation, the vendor-chunk and HTTP/2 variants);
the stress runs of §7 and §9; the CI emulation of §6.

**Bundle:** entry 69.91 → 69.89 kB, initial media manager 169.56 → 169.47 kB (47 files both): `App.tsx`'s
lazy wrapper is gone, the Move dialog's change is in its lazy chunk.

## 12. Tests added, changed and removed

- **Added:** `e2e/live/first-tiles.perf.spec.ts` (perf tier); `MoveDialog.browser.spec.tsx` "reads a large
  selection's folders after it opens…"; `dev/perf/budget.test.mjs` per-sort payload case; `dev/tests/test-stacks.sh`
  memory cap, known durations, mock shard setting and GitHub CPU cases; `dev/tests/changed-map.sh` live perf
  spec case.
- **Changed:** `keyboard-only.spec.ts`, `batch.browser.spec.tsx`, `usage.browser.spec.tsx` (readiness waits,
  §7); `saveNext.browser.spec.tsx` (merged checks); three renames (§10).
- **Removed:** `summary.browser.spec.tsx`'s `E` test and `harness.browser.spec.tsx`'s scheme-key test (§10).

## 13. Grants used, change requests, deviations

**Grants used** (each commit says "(H5 grant)"):

- `client/src/main.tsx`, `client/src/App.tsx`: render once the chunk loaded; `App.tsx` deleted (§3). Not
  the static import the grant names, but the same purpose with less change: D89 stays as it is.
- `features/folders/MoveDialog.tsx` and its spec (§5); `features/grid/GridView.tsx` (§5).
- Spec files: the readiness waits of §7 and the prunes and renames of §10.

**Outside the list, handed to this track:** `client/scripts/isolated-network.mjs` (the browser runner's
start-up failures were assigned to H5).

**Owner decision D114 (2026-12-14), implemented (`3edffef`):** `server/src/app.ts` serves the built client's
`assets/` (every file there is named `name-<hash>.ext`) with `Cache-Control: public, max-age=31536000,
immutable`, set only for names with a content hash (`isContentHashed`). `index.html`, the favicons and the
SPA fallback keep `express.static`'s `public, max-age=0`. A missing `assets/` path answers a plain-text 404
instead of falling through to the page. Paths are relative to the mount, so it holds at `/` and behind a
prefix-stripping proxy. Tests (`server/src/app.spec.ts`, "caching"): a hashed asset is immutable; `/` and
`/index.html` revalidate; a missing `assets/` file (also nested) is a 404, not HTML, not immutable (fails
without the 404 handler); a nested app path gets the page without immutable; which names count as hashed.
Checked: `npm run check`, `typecheck -w server`, `build` then `test -w server` (801 tests), and the `ci.yml`
Docker steps on a local build (`/healthz` 200, `/` 200, `/api/status` 401 without `WWW-Authenticate`, login
200, then 200), with `curl -I`:

```text
/assets/index-lLfHgugT.js       200  Cache-Control: public, max-age=31536000, immutable
/                               200  Cache-Control: public, max-age=0
/assets/missing-AAAAAAAA.js     404  text/plain
/some/nested/path               200  Cache-Control: public, max-age=0, text/html
```

**Change requests:** none needed. Suggestions, not requests:

- The session check, then bootstrap, then the collection run one after another; over a 50 ms link that is
  most of the 640 ms between the first API call and the first picture.
- `e2e/support/axe.ts` waits 400 ms per scheme at every checkpoint (§10 #11).

**Deviations:** the static import of brief item 2 wasn't needed (above); the chunking stays (§4); the scroll
budget's remaining 50–54 ms tasks are reported with their cause, not fixed (§5); the grid's scroll change has
no test that fails without it (§14, finding 5).

## 14. Final review

`final-reviewer` (high effort) over `git diff 16d1c90...HEAD`, the brief, M5.md and this handoff: no high or
medium findings; the product changes, the workflow, the shard balance and the no-process-references rule
checked out. Fixed (`16a49b3`):

| # | Finding | Fix |
| --- | --- | --- |
| 1 | `WPU_E2E_MOCK_SHARD` with no files ran the whole project; with `-- <files>` (or the perf tier's a1-perf) it added the shard's files | An empty shard stops with a message; arguments after `--` win and the shard is ignored, as for e2e-live |
| 2 | `mock_spec_files` dropped any file containing `tag: '@perf'` | Excluded by name (`a1-perf`, `*.perf.spec.ts`) like the live list and `changed.sh`; the tag stays Playwright's |
| 3 | `dev/run spec-durations` emptied the committed file before parsing | Writes aside; a run with no durations stops and keeps the committed file (the command is gone since D115) |
| 6 | first-tiles closed its contexts only on success, and the console guard didn't watch its pages | Each context closes in `finally`; console and page errors of the measured pages fail the test |
| 7 | `addrgenmode` fails on a kernel without IPv6, silently dropping the isolation | Only set where `/proc/sys/net/ipv6` exists |
| 8 | `dev/run test first-tiles` alone enforced nothing and didn't build the plugin | Enforces like the tier (report-only with `WPU_PERF_REPORT_ONLY=true`) and builds the plugin first |
| 9 | `client/src/main.tsx` didn't map to the perf tier in `test changed` | Mapped |
| 11, 12, 13, 14 | An empty memory line; helpers without a why-comment and a redundant `if`; three stale comments (shards' "without any record", the workflow's perf-tier comment); MemAvailable read before the main stack starts | Fixed; the last one is a comment (the 3 GB headroom covers it) |

Not acted on, with reasons:

- **4** (Move dialog: Enter during the frame before a large selection's targets are read can choose the
  items' current folder, a no-op move with an Undo): needs a key within about one frame of the dialog
  opening; harmless if it happens. Left as a known trade-off.
- **5** (no test fails if the grid's scroll change is reverted): a1-perf, the trace and the ×10 stress are
  the evidence; a test counting `scrollTop` reads would pin an implementation detail of the virtualizer.
  Recorded as a deviation from "each with a test".
- **10** (the default sort's payload is checked twice; `COLLECTION_SORTS` repeats `shared/library-api.ts`'s
  sort keys): harmless; importing TypeScript from `shared/` into `dev/perf` would be a new pattern there.
- **15** (the removed summary `E` test ran with nothing selected): the keymap test covers the command with
  an item selected; the empty-selection case of `E` is the same command path. Noted in §10.

## 15. What to check on the iPad

- The first load on the LAN mock: the library appears sooner (no 300 ms blank), nothing flashes.
- `./?mock-scenario=large&mock-images=picsum`: select all (Cmd+A), then `M`: the dialog opens at once;
  "From …" and the Current mark may appear a moment later.
- Fast scrolling and long jumps in the large mock: tiles fill in as before.

## 16. For H6, the orchestrator and the owner

**For H6 (docs):** the testing and CI facts to carry into `docs/development.md`:

- jobs: `static` (lint, typecheck, plugin-static, version-bump, audit), `unit`, `e2e-mock` ×3
  (`WPU_E2E_MOCK_SHARD=<i>/3`), `live`, `contract`, `perf` (`[perf]` only);
- `WPU_CPUSET=github` and `dev/run cpuset github` to reproduce the runner and stress a racy spec;
- `dev/run test first-tiles` and the perf tier's five steps; the budgets table of §2;
- shards: Playwright's `--shard` over fully parallel projects, nothing to maintain (D115);
- the memory cap and its one-line message;
- the supported load for the browser specs (§9);
- `isolated-network.mjs` now also pins the namespace's addresses (why: §7);
- for the README's HTTP/2 recommendation (D113): first tiles at 50k, cold, with 50 ms added to every
  response: **HTTP/1.1 ≈ 1.5 s (1508 ms median) against HTTP/2 ≈ 0.76 s (762 ms)**; on the dev stack the
  number of files costs nothing measurable (§4);
- the server's caching (D114): hashed `assets/` are immutable for a year, `index.html` revalidates, a
  missing asset is a 404.

**Not changed, as the brief says:** `media-manager.yml`'s triggers still list only `feature/media-manager`;
they gain `master` once the owner decides on the merge (M5 Q3).

**Proposed changelog lines (app):** "The library shows its first pictures about 0.3 s sooner on every load."
"Move to… opens without a hitch with tens of thousands of items selected." "The app's scripts and styles
are cached for good after the first visit, so later visits skip a request per file." No plugin change.

**Open questions:** none; the owner settled scrolling (D112), chunking (D113) and asset caching (D114).

## 17. Branch and commits

`mm/h5`, from `16d1c90`:

- 667f7ee test: let the unfiltered view load before the keyboard-only spec selects in the grid (H5 grant)
- f042888 feat(dev): cap extra test stacks by free memory
- 97ee9c9 feat(dev): e2e-mock shards spread by committed spec durations, and WPU_CPUSET=github
- 3108239 ci: e2e-mock on three runners, and unit on its own runner
- a582172 fix(test): give the browser specs' network namespace a fixed address, not a late IPv6 one
- 9b50743 perf: render the media manager once its chunk has loaded, not through a lazy root (H5 grant)
- 1d44c82 test: first tiles at 50k in the perf tier, cold and warm
- 2add4e1 perf(folders): read a large selection's targets after the Move dialog opens (H5 grant)
- de6f34d perf(grid): take the scroll anchor's offset from the virtualizer, not scrollTop (H5 grant)
- aadf1b0 test(perf): measure the collection payload in every sort
- 9e27dc3 test: undo only once the app offers it, not once the fake has the change (H5 grant)
- 5169136 test: settle the last prune candidates and the "not built yet" test names (H5 grant)
- 6e7d6e8 test(dev): fake CPU groups as an array
- 335274e docs: perf budgets at 50k, suite health, CI split and runner emulation (H5)
- 16a49b3 fix: final review of the perf and test-health work
- 5d6a4fc docs: H5 handoff
- 3edffef perf(server): serve the client's hashed assets as immutable, and 404 a missing one
- 509fd3d docs: record D112-D114 (M5 performance) and update the H5 handoff
- a193cf5 fix(inspector): no fade on the Saved status when motion is reduced
- 6d2d244 refactor(dev): split shards with Playwright's --shard, not recorded spec durations
- 5ffbc18 docs: record D115 (M5 test strategy) and how shards are split now
- 7b31e2b docs: H5 handoff for the Saved-fade axe fix and D115
- 4f7ec12 docs: fix a table row in the H5 handoff
- bd85b0d fix(dev): retry wordpress.org plugin downloads, and verify offline against saved checksums
- 9dc16ca ci: cache the verified plugin downloads in every job that starts a stack
- c97c8dd docs: record D116 (M5 test strategy) and the plugin download retries and cache
- (this handoff's update)
