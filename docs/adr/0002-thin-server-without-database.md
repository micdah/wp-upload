# 0002 — A thin, stateless server without a database

## Context

The browser can't talk to WordPress directly: the Application Password must never reach it, and the app
needs its own login. So a server sits between them. It could be a plain proxy, or it could keep its own copy
of the library to answer queries WordPress can't. With the companion plugin doing all SQL (ADR 0001), the
second role isn't needed.

## Decision

- The server is a thin proxy, built on Hono. It holds the WordPress credentials and the login session, normalises
  WordPress and plugin answers into the app's own types, maps errors, caches reads briefly by library
  revision (ADR 0003), runs long operations as in-memory jobs (ADR 0005), streams downloads and serves the
  bundled plugin zip.
- It has no database and keeps no state a restart needs. Its cache and job registry live in memory.
- It runs `.ts` files directly on Node, without a build step.
- Its routes are declared from the shared API contract (ADR 0023).

## Alternatives considered

- **A server-side index of the library,** crawled from core REST and kept fresh by polling. It would make
  sorting and filtering possible without a plugin, but needs a store, an initial crawl and a sync protocol,
  and it duplicates what WordPress's own database already is. Rejected once the plugin was accepted.
- **A database for jobs,** so uploads and image jobs survive a restart. Rejected: jobs last seconds to
  minutes, the server rarely restarts mid-job, and WordPress keeps the outcome either way. The client says
  when the server no longer knows a job and refetches.

- **Express,** which the server first ran on. Replaced: it has no request validation or API description of its
  own, and Hono's OpenAPI integration gives both from one route declaration.

## Consequences

- Nothing to migrate or back up; WordPress is the single source of truth.
- A restart loses running jobs and the cache; the client recovers by refetching.
- Several server instances would not share jobs or the cache. The app is meant to run as one container.
