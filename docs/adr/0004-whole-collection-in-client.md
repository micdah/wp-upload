# 0004 — The client holds the whole ordered collection and hydrates what's visible

Status: Accepted

## Context

The grid is justified: each row's height depends on the aspect ratios of the items in it, so laying out row
1,000 needs every earlier item's dimensions. Detail mode steps through the same order, selection ranges span
it, and the scrollbar should reflect the whole folder. Paged lists can't provide that, and their order
shifts when items are added during paging.

## Decision

- The plugin returns the current view's whole filtered, sorted collection in one response, as compact rows of
  id, width, height and kind, with the item id as the final tie-breaker so the order is total and stable.
  Collection visibility follows core's read check, so every row can be hydrated.
- The client holds that list and lays out the full grid from it. It **hydrates** only what is on screen:
  titles, URLs and the rest come from an items route in chunks of at most 100 ids.
- The collection is not loaded in chunks. A measurement at 50,000 items put the compressed payload at about
  224 kB and the client's parse at about 14 ms, which is fast enough. Revisit if libraries approach about
  55,000 items or the payload budget is missed.

## Alternatives considered

- **Core's paged media list.** No dimensions up front, unstable order across pages, and no way to step or
  select across pages without loading them all anyway.
- **Chunked collection loading** (the first rows at once, the rest in the background). More moving parts —
  placeholder rows, partial ranges, ordering between chunks — for a gain a measurement showed isn't needed at
  the supported size.

## Consequences

- Layout, scrolling, stepping and range selection over the whole folder are instant.
- The payload grows with the library; the collection payload has a budget, and very large libraries are a
  known limit.
- Every view (grid, filmstrip, detail, Save & next) walks one list, so they never disagree about order.
