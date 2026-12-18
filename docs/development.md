# Development

How to run the app locally, test it, and release it. How the app is built is in
[architecture.md](architecture.md), what the UI does in [behaviour.md](behaviour.md), and why in the
[decision records](adr/README.md); the testing strategy is ADR 0020, CI and releases ADR 0021.

## Prerequisites

- **Docker** (with Compose) for the dev and test stack. It runs WordPress, every test suite and the
  production image, so nothing else needs installing for a full run.
- **Node.js 24 and npm** for the fast inner loop on the host: `npm ci` once.

Without Docker, only mock-mode client work and host unit tests are possible.

## Running the app

### Against a local WordPress

```sh
npm ci
dev/run up dev       # WordPress, FileBird, Visual Portfolio, the plugin source, an Editor and an Author user
dev/run seed small   # about 200 images, documents and media, 15 folders, 30 posts that use them
npm run dev          # the server and Vite with hot reload
```

`dev/run up dev` writes `dev/.env.wp` with the stack's URL and Application Password; `npm run dev -w server`
reads it. Open the URL Vite prints; Vite proxies `/api` and `/session` to the server on port 3001. `dev/run
info` prints this worktree's ports and URLs, and `dev/run wp <args>` runs WP-CLI against the stack.

To run against a real site instead, copy `server/.env.example` to `server/.env` and fill it in (see the
README's configuration table). `npm run serve` builds the client and serves it from the server on one port,
as the image does.

### The mock build

```sh
npm run dev:mock -w client
```

The mock build replaces the server with a stateful fake library in a service worker (MSW), so the whole UI
works without a backend. It is never part of a production build: the bundle check fails if mock code gets
in. URL parameters set the scene:

| Parameter | Effect |
|---|---|
| `?mock-scenario=<id>` | `normal`, `pro`, `per-user`, `no-filebird`, `filebird-inactive`, `author`, `trash`, `offline`, `loading`, `empty`, `large` (50,000 items, 300 folders), `indexing`, `no-facets-controls`, `plugin-missing`, `plugin-forbidden`, `plugin-outdated`, `plugin-too-new`, `plugin-update-available`, `wp-unreachable`, `wp-auth-failed` |
| `?mock-images=picsum` | Real photos instead of generated placeholders |
| `?mock-items=<n>` | A generated library of that size |
| `?mock-latency=<ms>`, `?mock-job-speed=<factor>`, `?mock-offline-after=<ms>` | Slower reads and writes; job durations times the factor (0 finishes at once); WordPress goes away after that time |
| `?mock-keylog`, `?mock-gesturelog` | Show the key and gesture events the page receives (for debugging on devices) |

Scenarios combine with commas (`?mock-scenario=author,trash`) and are remembered for the tab. A small
switcher in the bottom-left corner changes them, and end-to-end tests drive the fake through
`window.__wpuMock` (`client/src/media-manager/mocks/devtools.ts`).

### On a phone or tablet (the LAN HTTPS mock)

Service workers need a secure context, so another device on your network needs the mock over HTTPS:

```sh
dev/run up test                                # once: creates the dev CA
client/scripts/mock-lan-cert.sh <LAN address>  # makes a certificate for this machine's LAN address
```

The script prints the command that starts the HTTPS mock dev server and the CA file to install on the
device (on an iPad: open the file, install the profile in Settings, then turn on full trust under General →
About → Certificate Trust Settings).

### README screenshots

```sh
npm run screenshots -w e2e
```

Renders the README's screenshots and animated demo from the mock build with picsum photos, in both colour
schemes, into `docs/screenshots/`. The images are committed, so run it again when the UI they show changes.
It needs internet access (picsum.photos) and Playwright's Chromium on the host.

## The dev and test stack: `dev/run`

`dev/run` is the single entry point for people and CI alike, so a local run and a CI run are the same
commands. `dev/run --help` lists everything; the main parts:

- **Two modes of one Compose project.** `dev` runs only the database and WordPress (with the plugin source
  mounted), for hot reload on the host. `test` runs everything the tests need: WordPress with the **built**
  plugin, a `runner` container in which every test command runs (Node and the pinned Playwright browsers),
  the **production image** of the app, and an nginx proxy that serves the app under `/wp-upload/` with the
  prefix stripped, the mock build under its own sub-path, and WordPress over TLS signed by a dev CA that only
  the stack trusts. `up test` builds the app image and the plugin (with the runner image) while WordPress
  starts, each with its own log in `test-results/up/`. A runner image built from the current inputs isn't
  built again.
- **Isolation.** Each worktree gets its own Compose project and port block, derived from its path, so
  parallel worktrees and CI jobs never share a stack.
- **Deterministic data.** `dev/run seed small|large` seeds with fixed randomness and dates, then snapshots the
  database and uploads; every suite restores a snapshot first (`dev/run reset`). Snapshots are cached by a
  key over every seed input and shared by all worktrees of a clone (`dev/run seed-cache`), so a seed is a
  restore in seconds. `large` (50,000 items, 300 folders, 5,000 posts) is for the perf suite only.
- **Variants without restarts:** `dev/run variant trash=on|off filebird=on|off peruser=on|off vp=on|off
  role=editor|author`, through a dev-only mu-plugin that never ships. It also offers dev hooks that make
  slow and failing paths happen on demand, such as making PHP die while an upload's sizes are generated.
- **Pinned everything:** images by digest; WordPress 7.1.5; FileBird Lite 6.5.9 and Visual Portfolio
  3.11.0; npm through the lockfile; Playwright in both `package.json` and the runner image, checked against
  each other.
- **Verified third-party plugins.** FileBird and Visual Portfolio come from wordpress.org and are verified
  file by file against wordpress.org's published checksums; a hash of the zip itself can't be pinned,
  because wordpress.org rebuilds zips without changing their files. Nothing that fails verification is
  installed. A wordpress.org outage doesn't stop a stack: downloads retry what may pass a moment later
  (never a missing file or a mismatch), a verified zip is kept with a copy of its checksums, and when
  wordpress.org stays unreachable the kept zip is verified against that copy, with a warning. During an
  outage the files are therefore checked against the checksums as they were when that zip last verified;
  the next run that reaches wordpress.org checks them afresh.
- **Output** (results, Playwright traces, WordPress's `debug.log`, compose logs) goes to `test-results/`,
  locally and in CI. `dev/run down` stops the stacks (add `--volumes` to delete their data).

## Tests

### Layers

Every behaviour is tested at the cheapest layer that can show it.

| Layer | Where | Runs |
|---|---|---|
| Plugin static | `plugin/` | `php -l` on PHP 8.1 and 8.4 (and 7.4 for the shipped files, so the minimum check can still run and explain itself on an old site), PHPStan level 8 with WordPress stubs and a rule against SQL built outside `prepare()`, and the single-file build |
| Plugin contract | `plugin/tests/contract/` | Vitest over HTTP against the stack's WordPress, across the variants and both roles; responses are checked against `shared/` fixtures, which keeps the mock honest. Three installs: the current build, the oldest supported release, and the install-sensitive subset as a must-use plugin |
| Server | `server/src/**/*.spec.ts` | Vitest and supertest with WordPress mocked; no stack needed (CI Build's `check` job runs these on the host) |
| Server live | `server/src/**/*.live.spec.ts` | The server's WordPress calls against the stack, from their own Vitest config |
| Client unit | `client/src/**/*.spec.ts` | Vitest in Node, for pure logic: layout, selection, URL codec, key map, permissions, undo, geometry |
| Client browser | `client/src/**/*.browser.spec.tsx` | Vitest browser mode in Chromium with the fake library behind MSW (`renderLibrary`, `failOnReactWarnings()`) |
| Bundle and URL guards | `client/scripts/bundle-budget.mjs`, `server/src/app.spec.ts` | The bundle budgets; no root-relative URLs, no MSW and no media-manager code in the entry |
| End-to-end, mock | `e2e/mock/` | Playwright against the mock build behind the stack's proxy, in Chromium, plus `*.webkit.spec.ts` for touch and Safari behaviour |
| End-to-end, live | `e2e/live/` | Playwright against the production image under `/wp-upload/` and the stack's WordPress |

End-to-end tests cover only what needs a real browser, the production build or WordPress: real input
events, downloads, file pickers, reloads, WebKit touch, the sub-path, live data. Each runs a flow once and
checks axe in both colour schemes at each checkpoint (`expectNoAxeViolationsInBothSchemes`);
`e2e/mock/axe-sweep.spec.ts` covers screens no flow reaches.

Spec files are named after their area and what they cover: `<area>[-<what>][.webkit|.perf].spec.ts`, with
the areas from the vocabulary in [architecture.md](architecture.md#vocabulary) (for example
`e2e/mock/folders.spec.ts`, `e2e/mock/trash-touch.webkit.spec.ts`, `e2e/live/folders-per-user.spec.ts`).
A flow that runs in both projects lives in `e2e/support/<area>.ts`, and each project's spec only passes its
options.

What is verified against a real WordPress, beyond the contract: FileBird off, per-user mode and the Author
role in the UI; `MEDIA_TRASH` on and off; uploads into folders; `https` file and size URLs behind a TLS
proxy; hydration and usage requests staying under 2 kB of URL; upload recovery when PHP dies making the
sizes. What can't be: FileBird Pro (no licence; mock data only), a real WAF or CDN, multisite.

### Tiers

```sh
dev/run test changed --dry-run   # while working: the suites and spec files the diff maps to
dev/run test changed             # run them (lint and typecheck first)

npm ci                           # once, when a change is done: the full gate
dev/run test all                 # every suite below, in parallel
npm run budget -w client         # the bundle numbers
dev/run test perf-tier           # only when performance-relevant code changed
dev/run down                     # keep the volumes
```

`dev/run test changed [--base <ref>]` maps the changed paths to suites and spec files through a table in
`dev/lib/changed.sh`; a path the table doesn't know runs the full gate's suites. Check its plan with
`--dry-run`. By hand:
`npm run test -w client -- --changed <ref>`, `npm run test -w server`, `dev/run test e2e-mock -- mock/<files>`,
`dev/run test e2e-live -- live/<files>`, `WPU_CONTRACT_INSTALLS=plugin dev/run test plugin-contract --
tests/contract/<area>.spec.ts`, `dev/run test server-live -- <files>`.

`dev/run test all` runs `lint`, `typecheck`, `unit` (both builds, server and client tests, the bundle
budget), `plugin-static`, `plugin-contract`, `server-live`, `e2e-mock` and `e2e-live`. The static suites run
while the stack starts and seeds; then the contract and server-live suites on the main stack, e2e-live on
extra stacks and e2e-mock all at once. Logs go to `test-results/all/<suite>.log`, and every suite runs even
after a failure.

**One test run at a time per machine.** Suites that start a browser or a WordPress stack take turns across
every clone and worktree you run on the machine (ADR 0020); static checks don't wait. A run that has to
wait says which worktree and suite hold the turn.

Extra test stacks take about 1.5 GB of memory each. On Linux, `dev/run` starts only as many as fit in the
free memory, keeping some headroom, and prints one line saying what it chose; e2e-live's shards go first,
then the contract installs run one after another. `WPU_LIVE_SHARDS` and `WPU_CONTRACT_PARALLEL`, when set,
win.

**Sharding.** e2e-live's stacks and e2e-mock's CI shards use Playwright's own `--shard` over fully parallel
projects, so tests are split evenly by count and nothing records how long a spec takes: adding, renaming or
removing specs needs no other change (ADR 0020). On one stack, live tests run one at a time, because they
share its WordPress and its variants; each test sets up and restores what it changes, so any test can land
on any stack.

**The client's test runner** runs Vitest in a private network namespace on Linux (the client's `test`
scripts, `client/scripts/isolated-network.mjs`). Docker adds and removes host network interfaces whenever
any stack starts or stops a container, and Chromium fails requests in flight on every such change, which
broke test imports at random. The namespace fixes its own addresses before the browser starts for the same
reason. Where the namespace can't be created (containers, CI), the tests run as before.

Also run CI Build's checks on the host when you touch what they cover (see [CI](#ci)).

### Performance

| Measure | Budget |
|---|---|
| Plugin `/collection`, `/facets` and Uncategorized | p95 ≤ 300 ms at 50,000 items (searches are measured, not budgeted) |
| Collection payload | ≤ 250 kB gzip at 50,000 items for the default sort, ≤ 300 kB for any sort |
| Justified layout of 50,000 items | ≤ 50 ms |
| Long tasks while scrolling (best of three passes), selecting all, and opening Move to… after selecting all | none over 50 ms |
| Initial media-manager chunk | ≤ 200 kB gzip (with the entry chunk's own limit; see architecture.md) |
| First tiles: navigation to the first picture painted, production image under the sub-path, logged in, 50,000 items | p95 ≤ 1.5 s, with a cold and a warm browser cache |

The **perf tier** (`dev/run test perf-tier`) is opt-in: run it when you change performance-relevant code
(the grid, `core/collection`, the justified layout, the plugin's query and index code, selection at scale).
It runs, one after another: the client timing specs alone (`--maxWorkers=1`), the 50,000-item end-to-end
flow alone, one real 24-megapixel upload that genuinely outlasts PHP's time limit, the plugin query and
payload benchmark on the `large` seed, and the first-tiles measurement (also runnable alone with
`dev/run test first-tiles`), which prints the network shape behind its numbers.

A long scroll jump at 50,000 items can still produce an occasional frame just over 50 ms (the browser's own
style work for a screenful of new tiles); the scrolling budget takes the best of three passes, which holds.
Over a slow link, first tiles depend mostly on how many files load in parallel: HTTP/2 at the reverse proxy
roughly halves the time over HTTP/1.1, which is why the README recommends it rather than fewer, larger
chunks (ADR 0014).

The two end-to-end performance specs are `e2e/mock/grid.perf.spec.ts` (the 50,000-item grid flow, the
tier's `grid-perf` step) and `e2e/live/first-tiles.perf.spec.ts`. Both are tagged `@perf` and run only with
`WPU_PERF=1`, which the tier sets, so the ordinary e2e runs skip them.

Timing budgets are enforced only with `WPU_TIMING_BUDGETS=enforce`, which the local perf tier sets when it
runs each check alone. Everywhere else, in the parallel suites and in CI, a timing check fails only on a hung
or frozen UI and logs its numbers: a wall-clock budget measured on a shared, busy machine measures the
machine, not the code. In the report-only CI job the numbers, with any overrun, go to the job summary and
`test-results/`. The reference for the budgets is a 16-core developer machine.

### Principles

The reasons are in ADR 0020.

- **Zero flaky tests.** A test that fails once is a bug: find the root cause and fix it. Never rerun a suite
  to prove stability. Prove a fix by forcing the slow path the race needs (a delayed or held response, a gap
  between two steps) and showing that the test failed that way before and passes now.
- **Simulate slow and failing paths** instead of waiting for them or doing real heavy work: dev hooks in the
  stack's mu-plugin (for example `X-WPU-Dev-Die-In-Subsizes`), held MSW handlers, injectable intervals and
  policies. The one real heavy case lives in the perf tier.
- **Act only on a settled app.** The app has settled when no request or query is in flight, no overlay is
  part-way through a fade and the search box's text has reached the URL. The shared helpers that render or
  open the app, and the axe check, wait for it, so a test can't start before the data its first step needs
  has arrived. After a step whose results the next one relies on, wait for settled again (`settled()` in the
  browser specs, `appSettled()` end to end) or for what the app shows, and never hold an element across a
  step that can re-render it. Work that starts later (after a timer, a lazy chunk or an image load) isn't
  part of it: wait for what that work shows. The settled check reads only what tests can see (the query
  client, the page's requests, the DOM), so the app has no hooks for it.
- **Wait for signals, not time.** Wait for what the app shows (a tile, a lazy feature's root, an
  announcement), never a fixed sleep. The browser specs' default wait for the UI is raised suite-wide, and it
  holds for lazy chunks even under heavy machine load; a lazy feature needs no longer wait of its own.
- **One flow per end-to-end test, axe in both schemes at each checkpoint;** don't repeat a browser spec in
  end-to-end.
- **Live specs clean up after themselves** and restore any variant they switch, even after a failure. They
  leave the app first, so it doesn't refetch what the cleanup removes.
- **Prune as you go.** Delete tests a change makes redundant, refactor slow ones, and note what still covers
  what you removed. Test-suite health is part of reviewing a change.
- **Name tests after the behaviour they cover,** never after how or when they were written.

## CI

Two workflows (ADR 0021): **CI Test** runs every gate on pull requests and never publishes; **CI Build** runs
the fast checks on a merge to `master`, then releases.

**CI Test** (`.github/workflows/pr.yml`) runs on every pull request, into any branch, and on manual dispatch.
A new push to the pull request cancels the run in progress. It runs the `dev/run` suites as parallel jobs, each
"checkout, restore caches, `dev/run`", with no CI-only logic: anything CI needs goes into `dev/run`.

| Job | Runs |
|---|---|
| `static` | `dev/run test lint`, `typecheck`, `plugin-static`, `version-bump` against the pull request's base commit, and the dependency audit; uploads the plugin zip |
| `unit` | `dev/run test unit`: dev/run's own tests, both builds, the server's and the client's specs, the bundle budget |
| `e2e-mock` (three runners) | `dev/run up test`, then one shard of `dev/run test e2e-mock` each (`WPU_E2E_MOCK_SHARD=<i>/3`; no seed) |
| `live` | `up test`, `seed small` (a restore on a cache hit), `test server-live`, `test e2e-live` on two stacks |
| `contract` | `up test`, `seed small`, `test plugin-contract` (three installs at once) |
| `perf` | Only when the pull request's title contains `[perf]` (push after adding it: a title edit starts no run), or on a manual run with its `perf` input: the perf tier, report-only |

Steps after a failed one still run where they can, then the logs and `test-results/` are uploaded and the
stack is removed.

What CI adds, and nothing else: `CI=true` makes `dev/run` use the GitHub Actions build cache for the runner
and app images, and makes Playwright refuse `.only`; caches hold the npm and composer downloads, the seed
snapshot, and the verified plugin downloads (saved only after a stack started, so they never hold a file
that failed verification). Caches only affect speed. Only the caches and real runner speed can't be checked
locally.

**CI Build** (`.github/workflows/build.yml`) runs on every push to `master` and on manual dispatch, one run at
a time and never cancelled. Its `check` job runs `npm ci`, `npm run check`, both typechecks, the client
build, the server tests and the client's unit project, then builds the Docker image and checks `/healthz`,
the public page, `/api/status` answering 401 without `WWW-Authenticate`, and a login. The same checks on the
host:

```sh
npm ci
npm run check                  # Biome format and lint, plus the process-reference guard
npm run typecheck -w client
npm run build
npm run typecheck -w server
npm run test -w server         # reads client/dist, so build first
npm run test:unit -w client
```

On `master` only, its `release` job then publishes (see [Releasing](#releasing)). A manual run on another
branch runs only `check`.

### Reproducing CI locally

Run a job's steps in a fresh clone, so nothing from your worktrees is reused, on CPUs pinned like a
4-vCPU runner:

```sh
git clone --branch <branch> <your clone> /tmp/wpu-ci && cd /tmp/wpu-ci
export WPU_MODE=test
export WPU_CPUSET=github   # two cores and their hyperthreads, like a 4-vCPU runner
export WPU_SEED_CACHE_DIR="$PWD/dev/.cache/seed-snapshots"   # empty, as on a cache miss
```

`WPU_CPUSET=github` picks the machine's last two cores and their hyperthreads and says which (a list such as
`0,1,8,9` works too); Vitest and Playwright then start as many workers as on the runner. Don't set `CI=true`
(its cache needs the Actions runtime). For an e2e-mock shard set `WPU_E2E_MOCK_SHARD=<i>/3`, for the live job
`WPU_LIVE_SHARDS=2`, for the perf job `WPU_PERF_REPORT_ONLY=true`, and give `version-bump` the pull request's
base commit with `--base <sha>`. Then run the job's steps from CI Test's table and finish with
`dev/run down --volumes`.

**Races that only show on the slower runner** show up locally on the runner's CPU count. Stress runs there
find races; a fix is proven by forcing the slow path the race needs (see [Principles](#principles)):

```sh
WPU_CPUSET=github dev/run test e2e-mock -- mock/<file>.spec.ts --repeat-each=20
taskset -c "$(dev/run cpuset github)" npm run test:browser -w client -- <spec file>
```

## Guards in `npm run check`

- **Biome** formats and lints (single quotes, no semicolons, 2-space indent). The husky pre-commit hook runs
  `biome check --write --staged`.
- **No process references.** Names, comments, test titles, messages and docs describe behaviour and state
  reasons. They contain no paragraph numbers and no references to the planning process (its phases, work
  streams, experiments, reviews and change requests). The only decision reference allowed is an ADR number
  ("ADR 0007"), because ADRs are part of the repository ([docs/adr/](adr/README.md)). A reference to an API
  document names it by path and heading (`docs/plugin-api.md`, "Uploads into a folder"). The guard fails
  `npm run check` on such references in tracked files, with a small allowlist whose entries each say why.

  The guard is `scripts/check-process-references.mjs`. Run it alone with
  `node scripts/check-process-references.mjs [<path>...]`: without paths it checks every tracked file, and
  each finding prints as `path:line: pattern: text`. Its patterns and allowlist are in the script, and its
  own tests (`node --test 'scripts/*.test.mjs'`) run in `dev/run test unit`.

- **Dependency audit:** `npm run audit:deps` (or `dev/run test audit`) fails on high or critical advisories
  in production and dev dependencies, and fails, rather than passes, when the registry can't answer. An
  advisory without a fix gets a reviewed exception in `scripts/audit-exceptions.json` that expires within 90
  days. It runs in the `static` CI job, not in `dev/run test all` (it needs the registry).

## Releasing

**The app.** Merging to `master` runs CI Build. Once its checks pass, its `release` job tags the commit with
the next version and pushes the image to GHCR as `latest` and that version (ADR 0021). There are no GitHub
releases; a major's upgrade notes go in the README. The bump is a patch by default. The tag action reads every commit message merged since the last version tag: if any contains
`#major`, it bumps the major version, else `#minor` the minor one. So a breaking release says `#major` in its
merge commit message, and no other commit message should contain either word by accident. Only tags shaped
like `v1.2.3` count as versions; the plugin's `plugin-v*` tags don't.

**The plugin.** The app's image bundles the plugin build of the same commit, and plugin updates follow the
policy in ADR 0010. To release a plugin version:

1. Raise `Version:` and `WPU_VERSION` in `plugin/wp-upload-companion/wp-upload-companion.php` (semver), and
   `WPU_API` when the API gained something (minor) or broke (major; avoid).
2. Add a dated section to `plugin/CHANGELOG.md` (`## 1.1.0 (2027-01-15)` with `- ` items), written for site
   owners: the build turns dated sections into `changelog.json`, which the app shows in its update screens.
3. `npm run build -w plugin`, `dev/run test version-bump`, and the contract suite on all three installs.

The `release` job then tags the released commit `plugin-v<version>` when that tag doesn't exist yet, so no
manual tag is needed. CI's "oldest supported plugin" install builds from the oldest `plugin-v*` tag that
still meets the server's required API level.

Between releases, any change to the shipped plugin source needs a version bump (`dev/run test version-bump`
checks it), so a running site can never hold stale code under a version it already has.
