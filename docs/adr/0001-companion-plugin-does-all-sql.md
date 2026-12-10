# 0001 — A required companion plugin does all SQL

Status: Accepted

## Context

The app is a media manager for one WordPress site: browse tens of thousands of items in a stable order,
filter and sort them, organise them in folders, edit metadata in batches, edit images, see where an item is
used, and work through the Trash. Reading WordPress core's source showed that its REST API can't serve that:

- paging has no stable order while items change, and there is no sort or filter by file size, dimensions,
  file name or missing alt text, and no month list;
- there are no batch writes, no where-used, no restore original, regenerate or replace, and core's image
  edit always creates a new attachment;
- FileBird's public API can list folders, create them and assign files, but can't rename, move or delete a
  folder or say which folder an item is in, and `/wp/v2/media` can't be filtered by folder.

The app started as an upload page that worked with core alone, which users could keep using without
installing anything on their site.

## Decision

- A companion WordPress plugin, with its own REST namespace, does all SQL the app needs: the ordered
  collection, facet counts, folders over FileBird, batch metadata, trash, the where-used index and in-place
  image operations. It keeps its own index tables.
- The plugin is **always required**, with or without FileBird. There are no degraded modes: one capability
  set, and no workaround code paths for a site without the plugin.
- Without the plugin, the app shows an onboarding screen that offers the plugin's zip and explains how to
  install it. Nothing else works until it is installed.
- The old upload page is removed: the media manager is the only UI.

## Alternatives considered

- **Core REST plus FileBird's public API only.** No new artifact for users to install, but no folder rename,
  move or delete, no Uncategorized listing, no stable order, and none of the sorts, filters, where-used or
  image operations. It would have been an upload page with a grid, not a media manager.
- **FileBird's internal `filebird/v1` REST routes.** Full folder management, but undocumented and changed in
  FileBird's own security releases; still no folder filter on the media list. See ADR 0008.
- **A server-side index built by crawling the site** (100 items per request, kept fresh by polling for
  modified items and sweeping ids). It would give dimensions up front and size sorting without the plugin,
  at the cost of sync complexity, an initial crawl, a database in the server, and still no folder management
  or image operations. See ADR 0002.
- **Design for the plugin but degrade without it,** hiding what's missing. Rejected: every feature would need
  two code paths and tests for both, for a site that can install one file.
- **Keeping the old upload page as a fallback for sites without the plugin.** Initially planned. Rejected:
  two UIs to maintain, and the media manager's own upload and phone layout cover what the old page did.

## Consequences

- Users install a plugin, by hand, on their site. Onboarding, the plugin's versioning and its update policy
  exist because of this (ADR 0010).
- The repository owns a PHP artifact with its own tests, static analysis and release process.
- Queries are fast at 50,000 items because they run as indexed SQL next to the data.
- The server can stay a thin proxy (ADR 0002).
- Upgrading from the old upload page requires installing the plugin, and sites below the plugin's WordPress
  and PHP minimums stay on the old version.
