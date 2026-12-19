# 0019 — Accessibility goal: WCAG 2.2 AA

## Context

The app replaces WordPress's media library for its users, so it must be usable with a keyboard alone, a
screen reader, zoom and forced colours, not only with a mouse. Many of its interactions (dragging to folders,
resizing the folder column, placing a crop) are drags by nature.

## Decision

- The design goal is **WCAG 2.2 level AA.** Features are designed and built to meet it; the app makes no
  formal conformance claim.
- **Verification is light:** one axe sweep over the main screens in both colour schemes, plus the keyboard
  behaviour that feature tests already exercise. Anything else is checked by hand when a change calls for it.
- **Every drag has a single-pointer and keyboard alternative,** for example Move to… for media and folders,
  or number fields for the crop's position. The current ones are listed in
  [behaviour.md](../behaviour.md#folders).
- **Nothing time-limited without a way around it:** Undo outlives its toast (ADR 0017).
- **Status messages go through one polite live region,** including refusals with their reason and finished
  uploads.
- **Accepted exception:** single-key shortcuts (2.1.4) can't be turned off (ADR 0018).

## Alternatives considered

- **AA without the 2.2 additions.** 2.2's focus-not-obscured, dragging and target-size criteria matter most for
  this app's panels, trays and drags.
- **Widening the folder column's resizer to a 24 px target.** Tried and reverted: it covered the grid's gutter,
  where scrolling then stopped working. The width presets meet the criterion instead.
- **Disabling single-key shortcuts by default.** Would make the keyboard-first app worse for everyone else.
- **Axe at every end-to-end checkpoint, plus keyboard-only, focus-order, screen-reader-semantics and
  display-adaptation tests.** Replaced: it cost a large share of the end-to-end time and code for a goal that
  is valuable but not essential to the app's users; one sweep catches most regressions axe can see.

## Consequences

- Every new feature is designed with a keyboard path, a non-drag path, an accessible name and announcements.
- Regressions in focus order, announcements or display adaptation aren't caught automatically; they show up
  in manual checks or reports.
- The 2.1.4 exception is the one known gap against the goal.
