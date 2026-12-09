# Feature-branch CI

`.github/workflows/media-manager.yml` runs on every push to `feature/media-manager` and on PRs into it.
Every job only calls `dev/run` (D18), so a local run of the same commands is a CI run. See
[test-speed.md](test-speed.md) §6 for why the jobs are split this way.

## What CI runs

Parallel jobs, each on its own `ubuntu-latest` runner (4 vCPUs, 16 GB for a public repository):

| Job | Steps (`dev/run …`) | Local CI-like time |
| --- | --- | --- |
| `static` | `test lint`, `test typecheck`, `test unit`, `test plugin-static`, `test version-bump --base <before>` | ≈ 4 min |
| `e2e-mock` | `up test`, `test e2e-mock` (no seed) | ≈ 7 min |
| `live` | `seed-key small`, `up test`, `seed small`, `test server-live`, `test e2e-live` (`WPU_LIVE_SHARDS=2`: two stacks) | ≈ 7 min (≈ 5 min on a seed cache hit) |
| `contract` | `seed-key small`, `up test`, `seed small`, `test plugin-contract` (three installs at once, on extra stacks) | ≈ 8 min |
| `perf` | only on a push whose head commit says `[perf]`: `up test`, `seed small`, `seed large`, `test perf-tier` (`WPU_PERF_REPORT_ONLY=true`) | ≈ 10 min (seeding both profiles: 5 of them) |

Every step after a failed one still runs where it can (`!cancelled()`), then `dev/run logs`, the
`test-results/` upload and `dev/run down --volumes`.

What CI adds, and nothing else:

- `CI=true`: dev/run adds `dev/compose.ci.yml` (the buildx GitHub Actions cache for the runner and app
  images; speed only), and Playwright forbids `.only`.
- Caches: the npm cache (`dev/.cache/npm`, keyed on `package-lock.json`), the composer cache
  (`static`), and the seed snapshot (`dev/.cache/seed-snapshots`, keyed on `dev/run seed-key small`,
  saved right after seeding).
- Nothing else is cached. In particular the FileBird and Visual Portfolio zips are downloaded on every
  run: verification needs wordpress.org's checksums anyway (below), and the downloads take about a
  second.

## Third-party plugins

FileBird Lite and Visual Portfolio are pinned by slug and version (`dev/lib/common.sh`). dev/run downloads
`https://downloads.wordpress.org/plugin/<slug>.<version>.zip` and checks it against wordpress.org's
official per-file checksums, `https://downloads.wordpress.org/plugin-checksums/<slug>/<version>.json`
(`dev/wordpress/setup/verify-plugin-zip.php`): the zip must hold exactly the listed files, each with a
listed SHA-256. A file can list several hashes (readme.txt does after a rebuild); any of them matches. If
the checksums can't be fetched, or anything doesn't match, nothing is installed and `up` fails.

A pinned hash of the zip itself doesn't work: wordpress.org rebuilds plugin zips, which changes their
bytes while the files stay the same.

## Reproducing CI locally

Run each job's steps in a fresh clone, so nothing from your worktrees (`node_modules`, `dev/.state`,
`dev/.cache`, the shared seed cache under the git common dir, downloaded zips) is reused:

```sh
git clone --branch <branch> <your clone> /tmp/wpu-ci && cd /tmp/wpu-ci
export WPU_MODE=test
export WPU_CPUSET=0,1,8,9   # two cores and their hyperthreads: a 4 vCPU runner
export WPU_SEED_CACHE_DIR="$PWD/dev/.cache/seed-snapshots"   # empty, as on a cache miss
```

- **Don't set `CI=true`.** It adds `compose.ci.yml`, whose cache needs the Actions runtime. Without it
  only image builds and Playwright's `.only` check differ.
- **`WPU_CPUSET`** pins every container of the test stacks (`dev/compose.cpuset.yml`). Pick CPUs that
  are free, and real cores with their siblings (`lscpu -e`). Vitest and Playwright size their workers
  from the CPUs they may use (`availableParallelism()`), so they start as many workers as on the runner:
  Vitest 3, Playwright 2. Several jobs can run at once in separate clones on separate CPU sets.
- **The live job:** `export WPU_LIVE_SHARDS=2`.
- **The perf job:** `export WPU_PERF_REPORT_ONLY=true` (without it, the tier enforces the budgets).
- **version-bump** needs the push's "before" commit: `dev/run test version-bump --base <sha>`.
- Then run the job's steps from the table, in order, and finish with `dev/run down --volumes`.

Memory isn't limited this way. The `live` job runs two test stacks (the main one and one extra shard
stack) and `contract` three (the `oldest` and `mu-plugin` installs on extra stacks), about 1.5 GB each,
well below the runner's 16 GB.

## Root causes found and fixed

Every run on the branch failed until this fix. In order:

| Run (commit) | Failed | Root cause | Status |
| --- | --- | --- | --- |
| first push (`6c3a057`) | static `plugin-static`; plugin-contract, server-live, e2e-mock, e2e-live | Exit 3, "not available yet": the suites' files didn't exist yet (tracks P1, S1, F2, D). By design. | Gone: every suite exists. |
| M1 review (`b1c32c9`) | static `unit` | Spike C1's browser spec asserted no long task while the grid re-laid out at 50k, inside the parallel unit run. A 69 ms long task on the runner failed it: a wall-clock budget measured on a shared 4 vCPU machine. | Gone: the spike was removed in `d839e30`; timing budgets are enforced only in the local perf tier (`WPU_TIMING_BUDGETS=enforce`, `client/src/media-manager/test/timingBudgets.ts`, D46, D95). |
| M2 (`97fa157`) | static `unit` | `grid.browser.spec.tsx` triggered one rev poll after an external edit. When a poll that left before the edit was still in flight, the triggered poll joined it, saw the old rev and never refetched. | Gone: fixed in `620c3e2` (it polls until a poll sees the new rev). |
| M2 (`97fa157`) | `e2e-mock` (3 tests) | A tile swapped its placeholder for the picture when it hydrated. On the slower runner a click's press landed on the placeholder and its release on the picture, which is no click: focus moved, nothing was selected. The slice test also read tile labels before hydration ("Loading"). | Gone: fixed in `620c3e2` (the tile itself is the pointer target; the test waits for hydration). |
| M3 (`1882a91`) | `e2e-live` (a4 Usage panel, axe) | The click on the inspector rail's Usage button leaves the pointer on it. Its tooltip opens after 400 ms and then fades in, while the axe helper waited 400 ms and ran. On the runner axe met the tooltip part-way through the fade: at opacity 0.5 or less its text is below 4.5:1 (`color-contrast` on the tooltip's `#_r_…_` id). Reproduced locally by holding the tooltip at fixed opacities. | Fixed: `e2e/support/axe.ts` emulates `prefers-reduced-motion: reduce` around its checks, so Mantine's transitions (`respectReducedMotion`) have no duration and a tooltip that opens shows its final colours. |
| M4 (`d839e30`) | every stack job, at `up test` | wordpress.org rebuilt the FileBird 6.5.9 zip, so it no longer matched the pinned zip hash. Local runs reused an older cached zip. | Fixed: verification against wordpress.org's per-file checksums (above). |

Also found while reproducing:

- Playwright's default worker count is half of `os.cpus()`, which counts every host CPU even in a
  container limited to fewer. With CPUs pinned, e2e-mock started 8 workers on 4 CPUs and 15 tests timed
  out. On the runner it starts 2 (4 vCPUs), so CI was never affected. The config now uses
  `availableParallelism()`.
- The client timing budgets (`timingBudgets.ts`) were enforced whenever Vitest ran with one worker,
  which the default unit run does on a 2 vCPU runner (a private repository's `ubuntu-latest`). And the
  `[perf]` job enforced a1-perf's and the client timing specs' budgets, though D46 makes it report-only;
  only `perf` honoured `WPU_PERF_REPORT_ONLY`. Now budgets are enforced only with
  `WPU_TIMING_BUDGETS=enforce`, which `dev/run test perf-tier` sets locally. With
  `WPU_PERF_REPORT_ONLY=true` the tier sets `report` instead: only a frozen UI fails, and the timing
  lines (with any overrun) go to the job log, the job summary and `test-results/perf-tier/timings.md`.

## Only verifiable on GitHub

- The buildx GitHub Actions cache and the `actions/cache` save and restore of the seed snapshot.
- Real runner speed. The `[perf]` job is report-only, so only a frozen UI can fail it; how close the
  runner's numbers come to the budgets shows in its job summary.
