# 0009 — Where-used index scope and conservative counting

Status: Accepted

## Context

Before deleting or replacing an item, users need to know where it is used, and an "unused" filter helps clean
up the library. WordPress records usage in many ways (featured images, block attributes, classic markup,
shortcodes, theme settings), plugins add their own, and some can't be detected at all. A wrong "unused" can
lead to deleting an image a page still shows.

## Decision

- The plugin keeps a where-used index, built in the background and kept current by hooks. **Its scope is
  WordPress core plus Visual Portfolio:** the ways core itself records that a post or the site uses an item
  (for example featured images, media blocks, classic `wp-image-N` markup, the `[gallery]` shortcode, the
  site logo and icon), and, with Visual Portfolio active, its galleries and saved layouts. The detected
  contexts are listed in [plugin-api.md, “`GET /usage` and `POST /usage`”](../plugin-api.md#get-usage-and-post-usage).
- The index always parses content itself rather than trusting another plugin's own index.
- **When in doubt, count as used:**
  - a `[gallery]` without ids counts the post's attached images;
  - a Visual Portfolio gallery switched to another source still counts its stored images;
  - Visual Portfolio's "no image" placeholder counts as used by Visual Portfolio;
  - places in posts the user can't read are counted, not listed (ADR 0011).
- The UI says the index may be incomplete: page builders, ACF fields, WooCommerce and theme options are not
  detected.

## Alternatives considered

- **Scanning content on demand** for each item. Too slow for an "unused" filter or a batch delete warning at
  this size.
- **Trusting Visual Portfolio's own layout index.** Rejected: it can lag behind the content; parsing is the
  single source of truth.
- **Detecting page builders and other plugins.** Each stores references differently; left out of 1.0 rather
  than half-supported.
- **Remembering which posts have id-less `[gallery]` shortcodes,** so attaching an image doesn't rescan
  content. A design change not worth making for 1.0: the rescan is one unindexed query per request.

## Consequences

- "Unused" errs towards "used"; a false "used" costs a confirm, a false "unused" could cost content.
- New content types need parser work; Visual Portfolio support depends on its storage format staying stable.
- Attaching an image to a post costs one content scan per request until that is optimised.
