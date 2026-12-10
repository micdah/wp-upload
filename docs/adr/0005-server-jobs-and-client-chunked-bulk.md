# 0005 — Long operations are server jobs; bulk operations are chunked by the client

Status: Accepted

## Context

Some WordPress operations take minutes: generating an image's smaller sizes after an upload, an edit, a
regenerate or a replace, especially when several run in parallel on a modest host. Others are quick per item
but come in thousands, such as moving a selection to a folder or editing 500 captions. Neither should hold a
browser request open or freeze the UI, and the site must not be flooded.

## Decision

- **Long operations run as server jobs:** uploads, image edits, edit undo, restore, regenerate and replace.
  The route validates the request, answers at once with a job id, and the client polls the job states in
  one batched request.
- **One concurrency budget,** `UPLOAD_CONCURRENCY`, covers every job from every browser and tab, so the
  server never sends WordPress more heavy work than configured. A large regenerate releases its slot between
  items, so it doesn't starve uploads.
- **No short timeouts** on these WordPress calls; ordinary reads get per-call timeouts.
- **Bulk operations are chunked by the client** (a fixed number of ids per request), with progress in the
  UI. Per-item routes are time-budgeted and return what they didn't get to, which the server sends again.
  There are no server-side bulk jobs: a reload stops the rest, and Undo covers what was done.
- When an image job's read-back fails after WordPress applied the change, the job fails with that fact
  recorded, and the client refetches instead of retrying.

## Alternatives considered

- **Synchronous requests with long timeouts.** A closed tab or a proxy's read timeout would abort the work
  half-way, and the browser's per-host connection limit would block the UI behind slow requests.
- **Server-side bulk jobs.** Survive a reload, but need job state per selection, progress reporting and
  partial Undo on the server. Client chunking gives progress and Undo with no new server state.
- **A concurrency limit per browser only.** Several tabs or users could still overload the site.

## Consequences

- The server's job registry is in memory (ADR 0002): a restart loses running jobs, and the client says so.
- Bulk changes are not atomic: a failure or reload leaves the first chunks applied, which the UI reports.
- The concurrency setting is the one knob for how hard the app may push the site.
