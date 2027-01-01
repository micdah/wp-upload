# 0020 — Testing strategy: unit and integration tests on one Compose stack

## Context

The app spans a React client, an Express server and a PHP plugin over WordPress and FileBird, and it must work
under a sub-path behind a reverse proxy. A test that passes only on one machine, or fails only sometimes, costs
more than it catches. Test tooling is code too: every layer of it has to be learned, kept working and kept in
step with CI. Wall-clock budgets measured on a busy, shared machine measure the machine.

## Decision

- **Two kinds of test, the cheapest that can show a behaviour:**
  - **Unit tests** sit next to the code they test. Pure logic runs in Node. Components run in a real browser
    against a stateful fake library: Chromium for everything, and WebKit for touch and Safari behaviour
    (ADR 0022). The server's unit tests mock WordPress.
  - **Integration tests** live in `test/`, one folder per feature, and run in one Playwright suite against a
    real WordPress with the companion plugin, FileBird and Visual Portfolio, and the production image under a
    sub-path. Browser specs drive the app. API specs check the plugin, WordPress and the app over HTTP; they
    may also run the server in-process when a check needs to intercept its calls.
- **The fake stays honest.** One set of contract checks runs against both the fake library and the real app,
  and real responses are validated against the shared schemas.
- **One Compose stack and a seed script.** The same stack serves development and the integration tests, on
  the developer's machine and in CI, so a CI failure reproduces locally with the same commands. Each worktree
  gets its own stack. Every image and third-party plugin is pinned, and the plugins are checked against
  wordpress.org's published checksums. The seed is deterministic, and every integration run starts from its
  snapshot.
- **CI does what CI is good at.** It splits the integration suite over parallel jobs with Playwright's
  sharding and caches the seed snapshot. Locally the suite runs on one stack, one test at a time.
- **Tests yield the CPU.** Development happens on a machine that also runs other services, so the client's
  browser tests and the test stack run in containers with the lowest CPU share. CI's runners do nothing else,
  so there the client's tests run directly.
- **No TLS in tests.** The test browser opens the app at `localhost`, which browsers treat as a secure
  context, so service workers and the clipboard work without certificates.
- **Zero flaky tests.** A test that fails once is a bug: its root cause is found and fixed, and the fix is
  proven by forcing the slow path the race needs. A suite is never rerun to prove stability.
- **Tests act only on a settled app.** Most flakes are a step taken before the UI it relies on has caught up,
  which a fast machine hides. One settled signal (nothing in flight, no overlay mid-fade) is what the shared
  test helpers wait for by default. Tests read it from what they can already see; the app has no test hooks
  for it.
- **Simulate slow and failing paths** (dev hooks in the stack's mu-plugin, held requests, injectable
  intervals) instead of waiting for them.
- **Only deterministic budgets.** Sizes are checked (the bundle, ADR 0014, and the collection payload per
  item); timings are not.
- Tests are pruned and refactored as part of normal work, and named after the behaviour they cover.

## Alternatives considered

- **A shared staging site or hosted WordPress.** Tests would depend on its state and availability, and nobody
  could reproduce a CI failure locally.
- **WordPress Playground** for integration tests. It works without Docker, but runs on SQLite, which breaks
  parity with a real MySQL or MariaDB site.
- **A test orchestrator of our own** that CI called for everything: parallel suites, extra stacks for
  sharding, a shared seed cache, a map from changed paths to specs, and runs taking turns across worktrees.
  Replaced: it grew to thousands of lines of shell, with its own tests, mostly to rebuild what CI, Compose and
  the test runners already do.
- **Separate tiers** for plugin contract tests, server tests against WordPress, end-to-end tests against the
  fake library and end-to-end tests against WordPress. Replaced: the same behaviour was set up in several
  runners, and most of the fake-library end-to-end checks repeated component tests.
- **A TLS-terminating proxy and a dev CA in the test stack.** Replaced: it only proved what localhost already
  gives the browser, and cost certificate handling in every container.
- **Running the browser tests on the host with `nice`.** It has no effect on services in containers: the kernel
  divides the CPU between control groups first, and `nice` only orders processes within one.
- **Timing budgets and a performance tier.** Replaced: wall-clock checks were noisy on shared machines, ran
  only on request, and measured Chromium on a desktop, so they missed what mattered on the target devices.
- **Rerunning failed tests** to get green. Hides real races; rejected.
- **Pinning a hash of each third-party zip.** wordpress.org rebuilds zips without changing their files.
- **End-to-end video playback tests.** The test browsers can't be relied on to play common video codecs;
  playback is tested through audio, and the video player's UI in component tests.

## Consequences

- Contributors need Docker for the integration tests. The client's browser tests use it where it is installed;
  the other unit tests run without it.
- A full local integration run is serial and slower than CI's sharded run.
- Nothing proves the production image behind a TLS-terminating proxy; the session cookie's `Secure` flag is
  covered by a unit test.
- Overlapping integration runs from several worktrees share the machine's CPUs; a slowdown that fails a test
  is treated as a flake and root-caused.
- Yielding the CPU has a price: while other services take most of it, a local run of the client's browser
  tests can hit its time limits. This is the one exception to the zero-flake rule: such a failure says nothing
  about the code, and CI decides.
- Every flake costs an investigation; in exchange, a red run means something.
- The settled signal sees only work already under way: what starts after a timer, a lazy chunk or an image
  load isn't in it, so a test that relies on such work waits for what it shows.
- Performance regressions are found by profiling when they are suspected, not by the test suite.
