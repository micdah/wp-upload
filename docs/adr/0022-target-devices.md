# 0022 — Target devices

## Context

The app is used on desktop browsers and on an iPad Pro with a Magic Keyboard and trackpad, and sometimes on a
phone to upload a few photos. iPadOS Safari differs from desktop browsers in ways that break common web
patterns: a trackpad click is a plain mouse event, taps are reported as mouse clicks, a trackpad pinch never
reaches the page, and the page itself rubber-bands.

## Decision

- **Desktop and iPad with keyboard and trackpad are first-class;** the phone layout is a usable fallback for
  browsing, simple edits and uploads.
- **iPad constraints the code follows:**
  - never `user-select: none` on anything clickable or focusable: a trackpad click makes the page the
    keyboard's first responder only through WebKit's text interaction, which `user-select: none` disables, so
    shortcuts stopped reaching the page. Chrome blocks selection another way;
  - take the pointer type and the pressed element from the press, not the click, and never move or remount
    what the user is pressing;
  - nothing decorative over a text field takes pointer events: a light trackpad tap that lands on it
    focuses the field without starting its text session, so the field doesn't take typing until a second
    tap;
  - a trackpad pinch is Safari's page zoom and `Cmd` doesn't reach wheel events, so the stage zooms with a
    double click or tap, `Z` and `+`/`-`;
  - a zoomed picture pans with the browser's own scrolling, which feels native and stops at the edges;
  - the page never scrolls or overscrolls vertically; regions scroll themselves;
  - WebKit doesn't pass a FormData body into a service worker's fetch, so the mock build sends uploads as
    bytes; production has no service worker and sends the file as is.
- Changes that touch input, scrolling or layout are checked in WebKit tests and by hand on the iPad.

## Alternatives considered

- **Phone first,** as the old upload page was. The media manager's density and keyboard use belong on larger
  screens; the phone keeps a simpler layout.
- **`user-select: none` on the chrome,** the usual fix for stray text selection. Tried and reverted for the
  reason above.
- **Pinch-to-zoom from the trackpad.** Not possible: iPadOS sends the page no events for it.
- **Custom panning with pointer events.** Rejected in favour of native scrolling.
- **Wrapping picked files in new `File` objects** for the iPad. Tried and removed: the empty upload bodies came
  only through the mock's service worker, not from production.

## Consequences

- Some desktop-standard patterns are off limits, and the reasons live in the code beside the helpers that
  replace them.
- WebKit-specific tests and a device check are part of changing input handling.
