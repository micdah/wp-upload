# wp-upload companion plugin: changelog

The plugin follows semver (`WPU_VERSION`), and its REST API has its own level (`WPU_API`). Changes within a
major version only add to the API, and updates are rare because site owners install them by hand; see
[docs/architecture.md](../docs/architecture.md), "Plugin versioning and updates".

Release headings read `## 1.0.0 (2026-12-01)` (or `## 1.0.0 - 2026-12-01`), with `- ` items written for site
owners: `plugin/scripts/build.mjs` turns those sections into the zip's `changelog.json`, which the app shows
on its update screens. Sections without a date, such as "Unreleased", are skipped.

## 1.0.0 (draft: the date is set at release)

- The first release of the companion plugin for the WordPress Media Uploader app. The app needs it: it
  adds the routes the app's media manager uses, under `wp-json/wp-upload/v1`.
- Requires WordPress 7.0 or later and PHP 8.1 or later. On an older site it registers nothing and logs why.
- Install it from the app's setup screen: download the zip and upload it under Plugins → Add New → Upload
  Plugin, or copy the single file `wp-upload-companion.php` into `wp-content/mu-plugins/`.
- Lists your whole media library, or one folder, in a stable order, and sorts and filters it by date, title,
  file name, file size, dimensions, type, month, orientation and missing alt text. Search covers alt text,
  file names and photo metadata too.
- Edits titles, alt text, captions and descriptions of many items at once, and attaches or detaches media.
- Moves media to the Trash and restores it (when the site has `MEDIA_TRASH` on), and deletes permanently.
- Shows where each item is used: featured images, blocks, classic content, galleries, the site logo and
  icon, and Visual Portfolio galleries. Places in posts you can't read are only counted.
- Crops, rotates, flips and scales images in place, keeping their address, with undo and Restore original;
  regenerates thumbnails; replaces a file under the same address.
- Works with FileBird folders (Lite, and Pro's colours and name sorting when Pro is detected) through
  FileBird's own functions, without changing FileBird's data. FileBird's per-user mode is read-only.
- Helps the app finish large uploads that time out while WordPress makes their smaller sizes, without
  uploading a duplicate.
- Needs the Editor or Author role (any user who can upload files); every change checks WordPress's
  permissions for that item. Adds nothing to your site's front end and no settings page.
- Deleting the plugin removes its tables, settings and image-edit backups; your media stays.

## Unreleased

- 1.0.0-dev.8: security hardening.
- Image operations refuse an item whose file lies outside the uploads folder, and never delete files outside it.
- Image errors no longer include server file paths.
- Edit backups get longer random names.
- The upload token is validated however it is written.
- wp-admin pages no longer cost the plugin a query.
- Uninstalling also removes upload tokens and the undo backups of edited images.
- `/usage` no longer lists posts the user can't read: it only counts them, in a new `unreadable` field,
  and sends nothing else about them (no id, type, status or title).
- 1.0.0-dev.7: upload tokens. API level 1.2.
- Uploads can carry a token in the `_wpu_upload_token` attachment meta, and
  `GET /media/by-upload-token/{token}` finds the item an upload created, also after PHP died making its
  sub-sizes (feature `upload-token`). The app needs this to finish such uploads without uploading a
  duplicate.
- The token shows only in edit-context media responses, and the lookup finds only the current user's own
  items (409 `wpu_upload_token_conflict` when several carry the token).
- 1.0.0-dev.6: faceted filter counts.
- `/facets` answers `controls`: counts for the filter controls, each dimension with every other active
  filter applied but not its own (feature `facets-controls`). API level 1.1.
- `/facets` computes all its counts in one pass over the folder, so filtered counts cost no more than
  unfiltered ones.
- 1.0.0-dev.5: refinements to usage, replace, folder counts and uninstall.
- Replacing an image with one of another aspect ratio keeps the old sub-size files, so posts that
  embedded them keep an image; they are deleted with the item.
- A `[gallery]` without ids counts the post's attached images as used, and stays current when images
  are attached, detached, trashed or restored.
- Visual Portfolio's "no image" placeholder is reported as used by Visual Portfolio.
- Folder counts for Authors count only the items they can see.
- The uninstall clean-up is registered on activation, so deleting the plugin right after activating
  it (for example through the REST API) still removes its tables and options.
- 1.0.0-dev.4: fixes.
- `sizesPending` counts only sizes the attached file itself is large enough for, so an edited
  `-scaled` image no longer stays "Processing".
- The media index stores each attachment's `post_modified_gmt` (schema 2): future-dated items no
  longer keep it stale. Maintenance steps work in small sub-batches that save their cursor, and large
  PDFs are read only at both ends for their page count.
- The maintenance and schema locks are released only by their holder; the rev option is recreated
  without recursion; deactivating over REST marks the index stale.
- `GET /trash` counts only what the user may see; a no-op folder assign doesn't bump the rev; every
  id list and number is parsed the same way (JSON integers, duplicates dropped).
- 1.0.0-dev.3: the write side.
- Batch metadata edits, attach and detach (`POST /media/batch`).
- Trash, restore, permanent delete and empty Trash.
- Where-used index for core blocks, featured images, classic content, `[gallery]`, the site logo and
  icon, and Visual Portfolio galleries (`GET|POST /usage`).
- In-place image edits that keep the file's URL, with Undo (10 steps) and Restore original.
- Regenerate sub-sizes and replace a file under the same URL.
- 1.0.0-dev.2: the read side.
- `GET /info`, `GET /rev`, `GET /collection`, `GET /facets`, the folder routes
  (`GET/POST/PATCH/DELETE /folders`, `POST /folders/assign`) and `POST /maintenance/step` work.
- The `wpu` field on `/wp/v2/media` (the edit and usage keys are stubs).
- New table `wp_wpu_media_index`, built by maintenance steps and kept current by hooks.
- Works as a regular plugin and as a mu-plugin from one built file.
- Logs why it registers no routes when PHP or WordPress is below the minimum.
- 1.0.0-dev.1: scaffold. Every `wp-upload/v1` route is registered and answers 501
  `wpu_not_implemented`.
