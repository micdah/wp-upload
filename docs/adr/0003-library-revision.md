# 0003 — One library revision for caching and change detection

Status: Accepted

## Context

The library changes from many places: the app, wp-admin, other plugins, other users. The server caches
reads to stay fast at 50,000 items, and the client must notice changes made elsewhere without reloading.
Both need a cheap, correct answer to "has anything changed since?".

## Decision

- The plugin keeps one option, `wpu_rev`, that hooks bump on every change to media, metadata, folders, trash
  or usage, wherever the change came from. A bump is one atomic SQL update to a value that only grows, so
  concurrent bumps never collide and a reinstalled plugin never reuses an old value.
- Every plugin answer that reads library data carries the revision read **before** its query, so a response
  is never tagged newer than its data.
- The server keys its short-lived read cache on the route, the query and the newest revision it has seen,
  and refreshes that revision from a cheap revision route at most every few seconds and from every mutation.
  ETags are built from it.
- The client polls the revision while the page is visible, on focus and on reconnect. A new revision
  invalidates the queries that depend on it through one invalidation map.
- Saving a post bumps the revision only when the post's usage rows change, so ordinary post editing doesn't
  invalidate the library.

## Alternatives considered

- **ETags per item.** Correct for single items, but listing and counting queries would still need a way to
  know whether anything in the set changed.
- **Sweeping ids** or polling core for items modified after a time. Costly at 50,000 items, misses deletions
  and folder changes, and doesn't cover changes that don't touch the post's modified time.
- **Pushing changes to the client.** Would need the server to learn about changes first, which brings back
  polling one level down, plus a push channel that reverse proxies may buffer.

## Consequences

- One number makes caching and change detection simple and correct, including for changes made in wp-admin.
- Any change invalidates all cached reads at once; at this scale that is cheap.
- Every new plugin hook that changes library data must bump the revision, or the app won't see the change.
