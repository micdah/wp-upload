# wp-upload companion plugin: changelog

The plugin follows semver (`WPU_VERSION`), and its REST API has its own level (`WPU_API`). Changes within a
major version only add to the API, and updates are rare because site owners install them by hand; see
[docs/architecture.md](../docs/architecture.md), "Plugin versioning and updates".

Release headings read `## 1.0.0 (2026-12-01)` (or `## 1.0.0 - 2026-12-01`), with `- ` items written for site
owners: `plugin/scripts/build.mjs` turns those sections into the zip's `changelog.json`, which the app shows
on its update screens as plain text, so items use no Markdown. Sections without a date, such as
"Unreleased", are skipped.

## 1.0.1 (2026-12-30)

- Internal housekeeping only. Nothing changes on your site, so update whenever it suits you.

## 1.0.0 (2026-12-18)

- The first release of the companion plugin for the WordPress Media Uploader app. The app needs it: it
  adds the REST routes the app's media manager uses.
- Requires WordPress 7.0 or later and PHP 8.1 or later. On an older site it registers nothing and logs why.
- Install it from the app's setup screen: download the zip and upload it under Plugins → Add New → Upload
  Plugin, or copy the single file wp-upload-companion.php into wp-content/mu-plugins/.
- Lists your whole media library, or one folder, in a stable order, and sorts and filters it by date, title,
  file name, file size, dimensions, type, month, orientation and missing alt text. Search covers alt text,
  file names and photo metadata too.
- Edits titles, alt text, captions and descriptions of many items at once, and attaches or detaches media.
- Moves media to the Trash and restores it (when the site has MEDIA_TRASH on), and deletes permanently.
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
