# 0007 — Image edits happen in place and keep the id and URL

Status: Accepted

## Context

An image in the library is usually embedded in posts by its URL. Users crop, rotate, flip and scale images,
restore originals, regenerate smaller sizes and replace files, and expect the posts to show the result. Core's
REST image edit saves the result as a new attachment, and wp-admin's own editor writes a new file name.

## Decision

- Edits, undo, restore original, regenerate and replace happen **in place**: the item keeps its id and its
  URL, as wp-admin's editor does for the attachment record, so posts show the change at once.
- The plugin runs its own `WP_Image_Editor` pipeline. It keeps backups beside the file for undo (several
  steps) and for Restore original, under unguessable names, and deletes them with the item.
- The app adds `?v=<modified time>` to its own image URLs, so browsers don't show a cached old version.
- Replace keeps the item's file name and URL and requires the same file type. Old smaller-size files whose
  dimensions no longer exist are kept, so posts that embedded them still show an image; they are deleted with
  the item.
- Editing a GIF warns first that an animated GIF keeps only its first frame; undo and restore bring the
  original back.
- When an operation can't keep the URL (restoring an image that was edited in wp-admin), the API reports it
  and the app warns.

## Alternatives considered

- **Core's REST `/edit`,** which saves the result as a copy. Rejected: posts keep showing the old image, and
  the library fills with near-duplicates.
- **Calling core's `wp_save_image()` and `wp_restore_image()` over REST.** A prototype showed them unusable
  outside wp-admin's request flow, and they write a new file name, which changes the URL.
- **Deleting old smaller sizes on replace.** Rejected: posts embedding a size that no longer exists would show
  a broken image.

## Consequences

- Browsers and CDNs may hold the old pixels under the same URL until their caches expire; the app's own views
  cache-bust.
- Edit backups take disk space in the uploads folder until the item is deleted or the plugin uninstalled.
- The plugin owns image-processing code that must keep working across WordPress releases.
