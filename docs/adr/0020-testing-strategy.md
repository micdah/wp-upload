# 0020 — Testing strategy; local Docker equals CI

## Context

The app spans a React client, an Express server and a PHP plugin over WordPress and FileBird, and it must work
under a sub-path behind a TLS proxy. A test that passes only on one machine, or fails only sometimes, costs
more than it catches. Wall-clock budgets measured on a busy, shared machine measure the machine.

## Decision

- **Every behaviour is tested at the cheapest layer that can show it:** unit tests for pure logic, browser
  component tests against a fake library, plugin contract tests over HTTP, server tests with WordPress mocked
  and live, and end-to-end tests only for what needs a real browser, the production build or WordPress. Each
  end-to-end flow runs once, with axe in both colour schemes at each checkpoint.
- **No hosted environments; local Docker equals CI.** One Compose project with two modes, driven by one script
  (`dev/run`): a dev mode for hot reload and a test mode where every test runs, including the production image
  under a sub-path behind a TLS proxy. CI calls the same commands, with nothing CI-only beyond caches.
  Everything is pinned, seeds are deterministic, and every suite starts from a restored snapshot.
- **Third-party plugins are verified file by file** against wordpress.org's published checksums, and nothing
  that fails is installed. An outage of wordpress.org doesn't stop a stack: transient failures are retried,
  and a zip that verified before is checked against the checksums saved with it.
- **A stateful fake library behind MSW** serves the mock build and the component tests; the plugin contract
  tests compare real responses with the same shared fixtures, which keeps the fake honest.
- **Zero flaky tests.** A test that fails once is a bug: its root cause is found and fixed, and the fix is
  proven by forcing the slow path the race needs. A suite is never rerun to prove stability.
- **Tests act only on a settled app.** Most flakes are a step taken before the UI it relies on has caught up,
  which a fast machine hides. One settled signal (nothing in flight, no overlay mid-fade) is what the shared
  test helpers wait for by default. Tests read it from what they can already see; the app has no test hooks
  for it.
- **Simulate slow and failing paths** (dev hooks, held requests, injectable intervals) instead of waiting for
  them; one real heavy case lives in the opt-in performance tier.
- **Tiers:** targeted runs of what a change can affect while working, the full gate once in parallel when done,
  and CI in parallel jobs.
- **Test runs on one machine take turns.** Each run is sized for the whole machine, so overlapping runs from
  different clones or worktrees measure the machine, not the code. Suites that start a browser or a WordPress
  stack wait for one another across every clone and worktree a user runs on the machine; static checks don't
  wait.
- **Shards split tests by count, never by recorded durations,** using the test runner's own sharding over
  fully parallel suites, so adding, renaming or removing a spec needs no other change.
- **Timing budgets are enforced only on an explicit flag,** which the local performance tier sets when it runs
  each check alone. Elsewhere, including CI, a timing check fails only on a hung UI and reports its numbers.
- Tests are pruned and refactored as part of normal work, and named after the behaviour they cover.

## Alternatives considered

- **A shared staging site or hosted WordPress.** Tests would depend on its state and availability, and nobody
  could reproduce a CI failure locally.
- **WordPress Playground** for live tests. It works without Docker, but runs on SQLite, which breaks parity with
  a real MySQL or MariaDB site.
- **Rerunning failed tests** to get green. Hides real races; rejected.
- **Timing budgets enforced in every run.** Tried and reverted: a budget check inside the parallel suite failed
  CI on a shared runner with no code change.
- **Splitting shards by recorded spec durations.** Tried and replaced: slightly more even shards, but every
  added, renamed or removed spec meant updating the records.
- **Pinning a hash of each third-party zip.** wordpress.org rebuilds zips without changing their files, which
  broke every stack until verification moved to per-file checksums.
- **Running every end-to-end flow once per colour scheme.** Tried and replaced: a third of the end-to-end time
  went into copies; checking axe in both schemes inside one flow covers the same ground.
- **End-to-end video playback tests.** The test browsers can't be relied on to play common video codecs;
  playback is tested end to end through audio, and the video player's UI in component tests.

## Consequences

- Contributors need Docker for the full gate; mock-mode client work and host unit tests run without it.
- A CI failure reproduces locally with the same commands, CPUs pinned like the runner.
- Every flake costs an investigation; in exchange, a red run means something.
- A test run can wait for a run from another clone or worktree to finish before it starts.
- The settled signal sees only work already under way: what starts after a timer, a lazy chunk or an image
  load isn't in it, so a test that relies on such work waits for what it shows.
