# 0013 — Client architecture and state ownership

Status: Accepted

## Context

The client is a large, keyboard-driven single-page app that must work at `/` and under any sub-path behind a
reverse proxy, survive reloads and Back/Forward, and stay fast at 50,000 items. Its libraries (virtualisation,
drag and drop, view transitions) need a current React.

## Decision

- **Stack:** React 19, Mantine 9 and Vite. The media manager is a lazily loaded chunk with its own Mantine
  provider and theme, from the login screen on; the entry only loads it (ADR 0014).
- **State has one owner per kind:**
  - server state in TanStack Query, with one invalidation map driven by the library revision (ADR 0003);
  - UI state that crosses features (selection, focus, overlay, panels, connectivity) in one Zustand store,
    plus feature-local stores;
  - shareable state in **query parameters, never path segments**, so relative URLs keep working under any
    sub-path and the app has one entry URL. Only entering detail mode pushes a history entry; everything
    else, including changing folder, replaces it, so Back returns to the grid.
- **Detail mode is an overlay** over the grid, which stays mounted and inert, so scroll position, virtualiser
  state and selection survive the round trip.
- **Commands and keys:** features implement commands in one registry; buttons, menus, keys and the palette
  run them, and see the same availability and reason. One key dispatcher routes every global key (ADR 0018).
- **The app's root URL is the library.** An old `?view=library` bookmark is accepted and the parameter
  dropped.

## Alternatives considered

- **Path-based routing** (`/item/123`). Breaks relative asset and API URLs under a sub-path, or needs the app to
  know its mount path.
- **Detail mode as its own page.** Loses the grid's scroll and virtualisation state, and the morph back needs
  the grid's tile to exist.
- **One global store for everything,** server data included. Caching, refetching and invalidation would be
  reimplemented by hand.
- **Mantine's Spotlight for the palette** and **Mantine's Tree for folders.** Spotlight lacks async groups and
  the app's own key handling; Tree lacks virtualisation and drop zones. Both are custom over Mantine parts.
- **Staying on React 18 and Mantine 8.** The libraries the UI needs require React 19; the upgrade was done
  first, separately.

## Consequences

- Every new piece of shareable state is a query parameter; no client-side router can be added without a
  different approach to relative URLs (for example a runtime `<base>`).
- Features depend on `core/` only, which keeps areas independent.
