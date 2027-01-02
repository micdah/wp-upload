# Development

How to run the app locally, test it, and release it. How the app is built is in
[architecture.md](architecture.md), what the UI does in [behaviour.md](behaviour.md), and why in the
[decision records](adr/README.md); the testing strategy is ADR 0020, CI and releases ADR 0021.

## Prerequisites

- **Node.js 26 and npm** on the host: `npm ci` once.
- **Docker** (with Compose) for the stack: WordPress, the integration tests and the production image run in
  it, as do the plugin's PHP checks.

Without Docker, the mock build and the unit tests still work; the client's browser tests then run directly on
the machine.

## Running the app

### Against a local WordPress

```sh
npm ci
npm run stack:dev    # WordPress, FileBird, Visual Portfolio, the plugin source, the seeded library
npm run dev          # the server and Vite with hot reload
```

`npm run stack:dev` starts the dev stack and seeds it: about 200 images, documents and media, 15 folders and
30 posts that use them, an Editor app user and an Author user. WordPress is at `http://localhost:8080`
(`admin` / `admin`). The server reads `dev/dev.env`, which holds the stack's fixed local credentials. Open
the URL Vite prints; Vite proxies `/api` and `/session` to the server. To run two worktrees' dev stacks at
once, give the second other ports, for example `WPU_WP_PORT=8081 npm run stack:dev` and
`WP_URL=http://localhost:8081 PORT=3002 WPU_VITE_PORT=5174 npm run dev`. `npm run stack:dev` leaves an
already seeded WordPress as it is, so your changes survive a restart; `npm run stack:dev:reset` puts the
seeded library back. `npm run stack:dev:down` stops it.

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
| `?mock-editor-fault=<fault>` | Every image job of the tab fails that way (the faults are listed in `client/src/media-manager/mocks/handlers/editor.ts`) |
| `?mock-keylog`, `?mock-gesturelog`, `?mock-uploadlog` | Show the key and gesture events the page receives, or the upload requests the mock reads (for debugging on devices) |

Scenarios combine with commas (`?mock-scenario=author,trash`) and are remembered for the tab. A small
switcher in the bottom-left corner changes them (`client/src/media-manager/mocks/scenarioSwitcher.ts`).

### On a phone or tablet (the LAN HTTPS mock)

Service workers need a secure context, so another device on your network needs the mock over HTTPS:

```sh
client/scripts/mock-lan-cert.sh <LAN address>  # a local CA and a certificate for this machine's LAN address
```

The script prints the command that starts the HTTPS mock dev server and the CA file to install on the
device (on an iPad: open the file, install the profile in Settings, then turn on full trust under General →
About → Certificate Trust Settings).

### The API's documentation

The server serves it at `/api/docs` (behind the login). After changing a schema or route in `shared/`, write
the committed copy again:

```sh
npm run openapi      # docs/openapi.json; a server test fails while it is out of date
```

### README screenshots

```sh
npm run screenshots -w client
```

Renders the README's screenshots and animated demo from the mock build with picsum photos, in both colour
schemes, into `docs/screenshots/`. The images are committed, so run it again when the UI they show changes.
It needs internet access (picsum.photos) and Playwright's Chromium on the host.

## The stack

The stack is one Compose project per worktree (`dev/stack.yml`), named after the worktree, so parallel
worktrees and CI jobs never share one. `dev/compose` is `docker compose` for it (`dev/compose ps`,
`dev/compose logs app`); the npm scripts use it.

- **The test stack** runs WordPress with the **built** plugin, the **production image** of the app, an nginx
  proxy that serves the app under `/wp-upload/` with the prefix stripped, and a `tests` container with Node
  and the pinned Playwright browsers. It publishes no ports. The tests container shares the proxy's network,
  so the test browser opens the app at `http://localhost/wp-upload/`, a secure context without TLS, and
  WordPress at `http://wordpress`.
- **The dev stack** (`WPU_STACK=dev`, which `npm run stack:dev` sets) runs only the database and WordPress,
  with the plugin source mounted, on a host port.
- **Deterministic data.** `dev/seed.sh` installs WordPress, the pinned plugins and the users, seeds the library
  with fixed randomness and dates, and snapshots the database and uploads into `dev/.cache/snapshots/`. When a
  snapshot made from the same inputs exists, it restores that instead, in seconds. `dev/seed.sh --fresh`
  seeds again regardless.
- **Fixed local credentials.** The users' Application Passwords are fixed (`dev/wordpress/setup/users.php`),
  so the compose file, `dev/dev.env` and the tests hold them as constants.
- **Variants without restarts:** `trash=on|off filebird=on|off peruser=on|off vp=on|off role=editor|author`,
  through a dev-only mu-plugin that never ships (`POST /wp-json/wpu-dev/v1/variant`, or
  `dev/compose run --rm wpcli wp wpu-dev variant trash=on`). One-shot faults armed through
  `POST /wp-json/wpu-dev/v1/faults` make failing paths happen on demand, such as making PHP die while an
  upload's sizes are generated, so tests drive them through the real app.
- **Pinned everything:** images by digest, WordPress, FileBird Lite and Visual Portfolio at fixed versions
  (`dev/seed.sh` installs the plugins with wp-cli and checks them against wordpress.org's published
  checksums), npm through the lockfile, and Playwright in `package.json` and the tests image, checked against
  each other. Renovate keeps the pins current ([Dependency updates](#dependency-updates)).
- `npm run stack:down` stops the test stack; `dev/compose down --volumes` also deletes its data (the snapshots
  stay in `dev/.cache/`).

## Tests

### Two kinds

Every behaviour is tested at the cheapest layer that can show it (ADR 0020).

| Kind | Where | Runs |
|---|---|---|
| Unit, server | `server/src/**/*.spec.ts` | Vitest and supertest with WordPress mocked |
| Unit, client logic | `client/src/**/*.spec.ts` | Vitest in Node: layout, selection, URL codec, key map, permissions, undo, geometry |
| Unit, client components | `client/src/**/*.browser.spec.tsx` | Vitest browser mode in Chromium with the fake library behind MSW (`renderLibrary`, `failOnReactWarnings()`) |
| Unit, touch and Safari | `client/src/**/*.webkit.browser.spec.tsx` | The same in WebKit with an iPad's touch screen (ADR 0022) |
| Integration | `test/<feature>/*.spec.ts` | Playwright in Chromium against the production image under `/wp-upload/` and the stack's WordPress |
| Integration, API | `test/<feature>/*.api.spec.ts` | Playwright's HTTP client against the companion plugin, WordPress and the app, across the variants and both roles; responses are checked against the schemas in `shared/` |

The contract checks in `client/src/media-manager/mocks/contract/checks.ts` run against both the fake library
(in the client's tests) and the real app (in `test/system/`), which keeps the fake honest.

Integration tests cover only what needs the real stack: WordPress's and the plugin's behaviour, the
production build, the sub-path, real downloads and reloads. One axe sweep (`test/a11y/`) checks the main
screens in both colour schemes (ADR 0019). The feature folders follow the vocabulary in
[architecture.md](architecture.md#vocabulary).

What the integration tests verify against a real WordPress: FileBird off, per-user mode and the Author role
in the UI; `MEDIA_TRASH` on and off; uploads into folders; hydration and usage requests staying under 2 kB of
URL; upload recovery when PHP dies making the sizes. What they can't: FileBird Pro (no licence; mock data
only), a real WAF or CDN, multisite.

The plugin's static checks (`npm run check:plugin`) build the single file and run `php -l` on PHP 8.1 and 8.4
(and 7.4 for the shipped files, so the minimum check can still run and explain itself on an old site) and
PHPStan level 8 with WordPress stubs and a rule against SQL built outside `prepare()`.

### Running them

```sh
npm run test -w client                     # client unit tests (Node, Chromium, WebKit)
npm run test -w client -- --changed master # only those the change since master can affect
npm run test -w server
npm run test:scripts                       # the repo scripts' own tests

npm run stack:up                           # once: build, start and seed the test stack
npm run test:integration                   # the whole integration suite, one test at a time
npm run test:integration -- test/folders/  # one feature; any Playwright arguments work
npm run test:integration -- --project=api  # only the API tests
```

`npm run test:integration` restores the seed snapshot first, so every run starts from the same data. The
suite runs one test at a time: its tests share one WordPress and its stack-wide variants, and each test
restores what it changes. Results, traces and the HTML report go to `test-results/integration/`;
`dev/compose logs` and `dev/compose exec wordpress cat wp-content/debug.log` show the stack's side. The
integration suite's oldest-plugin run, as in CI:

```sh
export WPU_PLUGIN_DIR="$(node plugin/scripts/build-oldest.mjs)"
npm run stack:up                           # every later command must see WPU_PLUGIN_DIR too
npm run test:integration -- --project=api
unset WPU_PLUGIN_DIR
npm run stack:reset                        # back to the current build (a restore)
```

**Tests yield the CPU.** The client's `test` and `test:browser` scripts run in the stack's `unit` container
(`dev/client-tests.sh`), and every service of the test stack has the lowest CPU share there is. A run uses the
whole machine when it is idle, and gives way to other containers and system services when it isn't. Programs
started from a terminal still share the CPU with it. The dev stack keeps the normal share.

The client's tests need no running stack, but they leave a network, an image and a volume of dependencies
behind. Before deleting a worktree, remove them, along with its test stack and that stack's data, with
`dev/compose --profile tests --profile php down --volumes --rmi local`.

In CI, and where Docker isn't installed, the client's tests run directly. On Linux,
Playwright's WebKit then works only on the distributions Playwright supports (Ubuntu and Debian).

Before a change is done, run CI's checks (see [CI](#ci)).

### Performance

| Measure | Budget |
|---|---|
| Initial media-manager chunk | ≤ 200 kB gzip (with the entry chunk's own limit; see architecture.md) |
| Collection payload | a budget in gzip bytes per item, on the seeded library, for the default sort and the largest sort (`test/grid/payload.api.spec.ts`) |

`npm run budget -w client` prints the bundle numbers; the client's tests enforce them. Only sizes have
budgets (ADR 0020): timings are profiled when a change is suspected of slowing something down, on the target
devices where it matters (ADR 0022). Over a slow link, the time to the first tiles depends mostly on how many
files load in parallel: HTTP/2 at the reverse proxy roughly halves it over HTTP/1.1, which is why the README
recommends it rather than fewer, larger chunks (ADR 0014).

### Principles

The reasons are in ADR 0020.

- **Zero flaky tests.** A test that fails once is a bug: find the root cause and fix it. Never rerun a suite
  to prove stability. Prove a fix by forcing the slow path the race needs (a delayed or held response, a gap
  between two steps) and showing that the test failed that way before and passes now.
- **Simulate slow and failing paths** instead of waiting for them or doing real heavy work: dev hooks in the
  stack's mu-plugin, held MSW handlers, injectable intervals and policies.
- **Act only on a settled app.** The app has settled when no request or query is in flight, no overlay is
  part-way through a fade and the search box's text has reached the URL. The shared helpers that render or
  open the app, and the axe check, wait for it, so a test can't start before the data its first step needs
  has arrived. After a step whose results the next one relies on, wait for settled again (`settled()` in the
  browser specs, `appSettled()` in integration tests) or for what the app shows, and never hold an element
  across a step that can re-render it. Work that starts later (after a timer, a lazy chunk or an image load)
  isn't part of it: wait for what that work shows. The settled check reads only what tests can see (the
  query client, the page's requests, the DOM), so the app has no hooks for it.
- **Wait for signals, not time.** Wait for what the app shows (a tile, a lazy feature's root, an
  announcement), never a fixed sleep. The browser specs' default wait for the UI is raised suite-wide, and it
  holds for lazy chunks on a busy machine; a lazy feature needs no longer wait of its own. Only when other
  services take most of the CPU can a local run exceed it ([ADR 0020](adr/0020-testing-strategy.md)).
- **Don't repeat a unit test in an integration test.**
- **Integration tests clean up after themselves** and restore any variant they switch, even after a failure.
  They leave the app first, so it doesn't refetch what the cleanup removes. The shared fixtures remove the
  server's upload jobs after every test.
- **Prune as you go.** Delete tests a change makes redundant, refactor slow ones, and note what still covers
  what you removed. Test-suite health is part of reviewing a change.
- **Name tests after the behaviour they cover,** never after how or when they were written.

## CI

Two workflows (ADR 0021): **CI Test** runs every gate on pull requests and never publishes; **CI Build** runs
the fast checks on a merge to `master`, then releases.

**CI Test** (`.github/workflows/pr.yml`) runs on every pull request, into any branch, and on manual dispatch.
A new push to the pull request cancels the run in progress. Its jobs run the same npm scripts as above:

| Job | Runs |
|---|---|
| `static` | `npm run check`, `npm run typecheck`, `npm run check:plugin`, the plugin version-bump check against the pull request's base commit, and the dependency audit; uploads the plugin zip |
| `unit` | the scripts' tests, the client build, the server's unit tests and the client's tests in Node |
| `client-browser` (two runners) | half each of the client's browser tests, Chromium and WebKit (`npm run test:browser -w client -- --shard`) |
| `integration` (four runners) | `npm run stack:up`, then half of one Playwright project each: `browser` or `api` (`npm run test:integration -- --project … --shard …`) |
| `plugin-oldest` (two runners) | half each of the API tests against the oldest supported plugin release (ADR 0010) |
| `summary` | one test summary on the run's page, from every suite's JUnit report, also when tests fail |
| `CI Test` | passes only when every job above but `summary` passed: the one check branch protection needs |

Browser specs and API specs are split separately, because the browser specs are slower and would otherwise
gather in one shard.

What CI adds: parallel jobs, the shards, caches (the seed snapshots, keyed on a hash of the seed's inputs and
the plugin build; Playwright's browsers; the GitHub Actions build cache for the app image, which `CI=true`
makes `dev/compose` use), Playwright refusing `.only` and annotating failures, and the test summary. Caches
only affect speed.

**JUnit reports.** Every suite writes one to `test-results/junit/` (locally too): `server.xml`, `client.xml`,
`scripts.xml` and `integration.xml`. `node scripts/test-summary.mjs "<label>=<report>" ...` turns them into
the summary CI shows: totals per suite, each failure with its error, the slowest tests, and every test in a
collapsed list. The integration suite also names every test file slower than a minute.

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
  own tests run in `npm run test:scripts`.

- **Dependency audit:** `npm run audit:deps` fails on high or critical advisories in production and dev
  dependencies, and fails, rather than passes, when the registry can't answer. An advisory without a fix gets
  a reviewed exception in `scripts/audit-exceptions.json` that expires within 90 days. It runs in the `static`
  CI job.

## Dependency updates

Renovate opens the update pull requests (ADR 0021); its schedule, grouping and exceptions are in
[`renovate.json`](../renovate.json), and its dependency dashboard issue lists what is pending. Nothing merges on
its own. A new pin in a place Renovate doesn't read by itself, such as a shell script, needs a `# renovate:`
comment and a custom manager like the one for `dev/seed.sh`.

Some updates need a maintainer's edits on the branch:

- **Node major:** approve it on the dependency dashboard. Renovate changes the `node` images, CI's
  `node-version` and `@types/node`. Change the rest by hand: the distroless image's name in `Dockerfile`, the
  version check in `dev/tests.Dockerfile`, the docs that name the Node version, and `engines` in `package.json`
  and `server/package.json` when the minimum changes.
- **WordPress, FileBird or Visual Portfolio:** the integration suite shows whether the companion plugin still
  works with the new version. A fix in the plugin's source needs a version bump ([Releasing](#releasing)).
- **A transitive package with an advisory:** Renovate opens security pull requests for direct dependencies only.
  When the dependency audit fails on a transitive one, update it by hand (`npm audit fix`), or merge the lock
  file maintenance pull request when that includes the fix.
- **PHP and MariaDB lines:** Renovate only offers patches within the current line. Move to a new line by editing
  `dev/stack.yml`.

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
3. `npm run build -w plugin`, `node plugin/scripts/check-version-bump.mjs --base origin/master`, and the
   integration suite's API tests on the current build and the oldest supported release.

The `release` job then tags the released commit `plugin-v<version>` when that tag doesn't exist yet, so no
manual tag is needed. CI's oldest-plugin run builds from the oldest `plugin-v*` tag that still meets the
server's required API level (`plugin/scripts/build-oldest.mjs`).

Between releases, any change to the shipped plugin source needs a version bump (`check-version-bump.mjs`
checks it in CI), so a running site can never hold stale code under a version it already has.
