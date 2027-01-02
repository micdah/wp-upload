<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/logo-dark.svg">
    <img src="docs/readme/logo-light.svg" alt="WordPress Media Uploader" width="366" height="56">
  </picture>
</p>

<h3 align="center">Your WordPress media library, finally fast.</h3>

<p align="center">
  A self-hosted media manager for WordPress. Upload hundreds of files at once, file them into folders, fix alt text and captions in batches, crop images in place, and clean up without breaking a single post. It runs as one Docker container next to your site.
</p>

<p align="center">
  <a href="https://github.com/micdah/wp-upload/actions/workflows/build.yml"><img src="https://img.shields.io/github/actions/workflow/status/micdah/wp-upload/build.yml?branch=master&label=CI%20Build" alt="CI Build status"></a>
  <a href="https://github.com/micdah/wp-upload/tags"><img src="https://img.shields.io/github/v/tag/micdah/wp-upload?sort=semver&filter=v*&label=release" alt="Latest release"></a>
  <a href="https://github.com/micdah/wp-upload/pkgs/container/wp-upload"><img src="https://img.shields.io/badge/image-ghcr.io%2Fmicdah%2Fwp--upload-1971c2" alt="Container image: ghcr.io/micdah/wp-upload"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8957e5" alt="License: MIT"></a>
</p>

<p align="center">
  <b><a href="#why-wordpress-media-uploader">Features</a> · <a href="#take-the-tour">Tour</a> · <a href="#get-started">Get started</a> · <a href="#configuration">Configuration</a> · <a href="#development">Development</a></b>
</p>

<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/screenshots/hero-dark.jpg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/demo-dark.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshots/hero.jpg">
  <img src="docs/screenshots/demo.webp" alt="The media manager in action: eight photos dropped on the page upload in parallel, are dragged into a folder, get their alt text in one batch edit, and one is opened full size and cropped">
</picture>

## Why WordPress Media Uploader

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/readme/icons/upload.svg" width="32" height="32" alt=""><br>
      <b>Upload in bulk</b><br>
      Drop a whole shoot. Files upload several at a time, land in the folder you have open, and show their progress right on the tile.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/icons/folder-plus.svg" width="32" height="32" alt=""><br>
      <b>Folders that keep up</b><br>
      Your FileBird folders, with drag and drop, a searchable tree and <code>M</code> to move. FileBird's data stays as it is.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/icons/pencil.svg" width="32" height="32" alt=""><br>
      <b>Edit one or a hundred</b><br>
      Title, alt text, caption and description for any selection. Mixed values stay untouched unless you change them, and Undo is one click away.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <img src="docs/readme/icons/crop.svg" width="32" height="32" alt=""><br>
      <b>Crop and rotate in place</b><br>
      The image changes, its URL doesn't, so every post that shows it keeps working. Restore the original whenever you like.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/icons/shield-check.svg" width="32" height="32" alt=""><br>
      <b>Delete without regrets</b><br>
      See every post, gallery and page that uses an item before it goes. With WordPress's media Trash turned on, you can bring it back.
    </td>
    <td width="33%" valign="top">
      <img src="docs/readme/icons/bolt.svg" width="32" height="32" alt=""><br>
      <b>Fast at any size</b><br>
      Tens of thousands of items in a smooth justified grid, a command palette and a shortcut for everything, and just as at home on an iPad or phone.
    </td>
  </tr>
</table>

## Take the tour

### Drop, and it's filed

Drag files onto the page or pick them with <kbd>U</kbd>. They upload in parallel straight into the open folder, with progress on each tile. Then drag them anywhere in the folder tree, or press <kbd>M</kbd> to move a selection.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/upload-dark.jpg">
  <img src="docs/screenshots/upload.jpg" alt="Uploading: several photos upload in parallel into the open folder, with progress in the upload tray and on their tiles">
</picture>

<table>
  <tr>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/folders-dark.jpg">
        <img src="docs/screenshots/folders.jpg" width="400" alt="Folders: three photos dragged onto a folder in the tree, which highlights as the drop target">
      </picture><br>
      Drag a selection onto any folder.
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/detail-dark.jpg">
        <img src="docs/screenshots/detail.jpg" width="400" alt="Detail view: a photo full size with the filmstrip below">
      </picture><br>
      Open any item full size and flick through.
    </td>
  </tr>
</table>

### Fix details in one go

Select a few items or a few hundred and edit their title, alt text, caption and description together. The alt-text pass walks you through every image that still needs one, and the editor crops, rotates and flips without changing the image's URL.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.jpg">
  <img src="docs/screenshots/hero.jpg" alt="Batch edit: several photos selected, with the inspector showing their shared fields and Mixed values">
</picture>

<table>
  <tr>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/alt-pass-dark.jpg">
        <img src="docs/screenshots/alt-pass.jpg" width="400" alt="Alt-text pass: an image without alt text, with the field ready and Save and next">
      </picture><br>
      The alt-text pass: type, <kbd>Enter</kbd>, next.
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/editor-dark.jpg">
        <img src="docs/screenshots/editor.jpg" width="400" alt="Image editor: a photo with a crop in progress">
      </picture><br>
      Crop and rotate in place.
    </td>
  </tr>
</table>

### Clean up without breaking posts

The Usage panel lists every post, page and gallery that shows an item. Delete warns you before you remove something in use, and with WordPress's media Trash turned on, nothing is gone for good until you empty it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/usage-dark.jpg">
  <img src="docs/screenshots/usage.jpg" alt="Usage: the inspector listing the posts and galleries that use the selected photo">
</picture>

<table>
  <tr>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/delete-dark.jpg">
        <img src="docs/screenshots/delete.jpg" width="400" alt="Delete confirmation: a warning that the photo is used in three places, listing them">
      </picture><br>
      Delete warns when an item is in use.
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/trash-dark.jpg">
        <img src="docs/screenshots/trash.jpg" width="400" alt="Trash: deleted items with the days left before they go for good">
      </picture><br>
      Changed your mind? It's in the Trash.
    </td>
  </tr>
</table>

### Fast, and made for the keyboard

Fifty thousand items scroll as smoothly as fifty. Every action has a shortcut and a place in the command palette, and the layout adapts to an iPad or a phone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/big-library-dark.jpg">
  <img src="docs/screenshots/big-library.jpg" alt="A library of 50,000 items in the justified grid, scrolled to the middle">
</picture>

<table>
  <tr>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/palette-dark.jpg">
        <img src="docs/screenshots/palette.jpg" width="360" alt="Command palette: a query typed, with matching commands and folders">
      </picture><br>
      <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>K</kbd> finds any command or folder.
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tablet-dark.jpg">
        <img src="docs/screenshots/tablet.jpg" width="340" alt="iPad layout: the library in landscape">
      </picture><br>
      At home on an iPad…
    </td>
    <td valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-dark.jpg">
        <img src="docs/screenshots/phone.jpg" width="110" alt="Phone layout: the library on a phone">
      </picture><br>
      …and on a phone.
    </td>
  </tr>
</table>

## Get started

You need a WordPress 7.0+ site, a user with the Editor role, and Docker.

1. In wp-admin, go to **Users → Profile → Application Passwords** and create one.
2. Start the app:

   ```sh
   docker run -d -p 3001:3001 \
     -e WP_URL=https://example.com \
     -e WP_USERNAME=your-username \
     -e WP_APP_PASSWORD="xxxx xxxx xxxx xxxx xxxx xxxx" \
     -e AUTH_USERNAME=admin \
     -e AUTH_PASSWORD=change-me-to-something-long-and-random \
     ghcr.io/micdah/wp-upload:latest
   ```

3. Open `http://localhost:3001`, log in, and follow the setup screen. It hands you the companion plugin to
   upload in wp-admin.

FileBird (for folders) and Visual Portfolio are optional. For Docker Compose, every setting and putting it on
the internet, read on.

> [!NOTE]
> Keep it behind its login and HTTPS. See [Network access](#network-access-and-exposing-it-publicly).

## Requirements

- **WordPress 7.0 or later on PHP 8.1 or later.** These are the companion plugin's minimums; below them the
  plugin registers nothing and the app explains why.
- **The companion plugin** (`wp-upload-companion`), bundled with the app. See
  [The companion plugin](#the-companion-plugin).
- **A WordPress user with the Editor role** (or Administrator) and an Application Password for it. An Author
  works too, with WordPress's own limits: other people's media is read-only. A user without `upload_files`
  (Contributor, Subscriber) can't use the app, and it says so.
- **Optional: [FileBird](https://wordpress.org/plugins/filebird/) Lite** for folders.
  Without it the app works without folders. FileBird Pro's folder colours and name sorting are offered when
  Pro is detected, but they are tested against simulated data only.
- **Optional: [Visual Portfolio](https://wordpress.org/plugins/visual-portfolio/)**.
  When it is active, its galleries count as places where an image is used.
- **Docker**, or Node.js 24 or newer to run from a checkout.

## Running it with Docker

An image is published to GHCR on every merge to `master`: [`ghcr.io/micdah/wp-upload`](https://github.com/micdah/wp-upload/pkgs/container/wp-upload),
tagged `latest` and with its version (for example `v2.0.0`).

Before you start, create a WordPress Application Password: **wp-admin → Users → Profile → Application
Passwords**. Give it a name (for example "media uploader") and copy the generated password, spaces included.

### `docker run`

```sh
docker run -d -p 3001:3001 \
  -e WP_URL=https://example.com \
  -e WP_USERNAME=your-username \
  -e WP_APP_PASSWORD="xxxx xxxx xxxx xxxx xxxx xxxx" \
  -e AUTH_USERNAME=admin \
  -e AUTH_PASSWORD=change-me-to-something-long-and-random \
  ghcr.io/micdah/wp-upload:latest
```

Open `http://localhost:3001` and log in with `AUTH_USERNAME` and `AUTH_PASSWORD`. The first time, the app
shows how to install the companion plugin.

### `docker compose`

A `docker-compose.yml`:

```yaml
services:
  app:
    image: ghcr.io/micdah/wp-upload:latest
    ports:
      - "${PORT:-3001}:3001"
    environment:
      WP_URL: ${WP_URL}
      WP_USERNAME: ${WP_USERNAME}
      WP_APP_PASSWORD: ${WP_APP_PASSWORD}
      AUTH_USERNAME: ${AUTH_USERNAME}
      AUTH_PASSWORD: ${AUTH_PASSWORD}
      HOST: 0.0.0.0
      PORT: 3001
      UPLOAD_CONCURRENCY: ${UPLOAD_CONCURRENCY:-8}
      MAX_FILE_SIZE_MB: ${MAX_FILE_SIZE_MB:-200}
      TRUST_PROXY: ${TRUST_PROXY:-false}
      SESSION_SECRET: ${SESSION_SECRET:-}
      SESSION_MAX_AGE_DAYS: ${SESSION_MAX_AGE_DAYS:-30}
      DOWNLOAD_PRIVATE_HOSTS: ${DOWNLOAD_PRIVATE_HOSTS:-}
    restart: unless-stopped
```

And a `.env` file next to it:

```sh
WP_URL=https://example.com
WP_USERNAME=your-username
WP_APP_PASSWORD=xxxx xxxx xxxx xxxx xxxx xxxx
AUTH_USERNAME=admin
AUTH_PASSWORD=change-me-to-something-long-and-random
# Generate with: openssl rand -base64 48
SESSION_SECRET=
```

Then `docker compose up -d`, and `docker compose pull && docker compose up -d` to update.

### About the image

- It ends on `gcr.io/distroless/nodejs26-debian13:nonroot`: no shell, no package manager, and the process
  runs as a non-root user (UID 65532).
- It holds no `.env` file; every setting comes from the environment.
- It bundles the matching companion plugin, which the app offers for download.
- `GET /healthz` (no login) answers as soon as the process is up, without touching WordPress, for health
  checks.
- The app's scripts and styles carry a content hash in their file names, so the server marks them cacheable
  for a year (`immutable`); browsers, proxies and CDNs never need to ask for them again. The page itself is
  always revalidated, so an upgrade shows at the next load. A missing script or style answers 404.

## The companion plugin

The app needs its companion plugin on the WordPress site. Core's REST API can't list a folder in a stable
order, sort by size or dimensions, find where an image is used, edit an image in place or manage the Trash;
the plugin adds those routes under `wp-json/wp-upload/v1`, and works with FileBird only through FileBird's own
functions, without changing FileBird's data. It has no settings page and adds nothing to the front end.

**Installing it.** When the plugin is missing, the app opens on a setup screen with a **Download plugin**
button. Then, as an Administrator, either:

- in wp-admin, go to **Plugins → Add New → Upload Plugin**, choose the zip and activate it; or
- unzip it and copy the single file `wp-upload-companion.php` into `wp-content/mu-plugins/`. It works the
  same as a must-use plugin, which can't be deactivated by accident.

Then choose **Check again** in the app.

**Updates.** The app bundles the plugin version it was built with. When the installed plugin is older but
still compatible, the app keeps working, shows an update icon in the toolbar, and lists what's new with the
download and the install steps; features that need the newer plugin say so where they would be. When the
installed plugin is too old to work with this app, or too new for it, the app shows a blocking screen that
says which one to update. Plugin updates are manual, so they are rare, and changes within a major version
only add to the plugin's API. Its history is in [plugin/CHANGELOG.md](plugin/CHANGELOG.md).

**Uninstalling.** Deleting the plugin in wp-admin removes its tables, options, upload tokens and the backups
it kept to undo image edits. Media, metadata, folders and the edited images themselves stay. As a must-use
plugin, removing the file leaves its tables behind; they are harmless, and a later install reuses them.

## Configuration

All settings are environment variables, read once at startup (`server/src/config/env.ts`). The client has no
configuration of its own.

| Variable | Required / default | Description |
| --- | --- | --- |
| `WP_URL` | Required | Base URL of the WordPress site (no trailing slash). |
| `WP_USERNAME` | Required | The WordPress user the Application Password belongs to. Its role decides what the app may do. |
| `WP_APP_PASSWORD` | Required | That user's Application Password. Keep the spaces as WordPress shows them. |
| `AUTH_USERNAME` | Required | Username for logging in to this app. |
| `AUTH_PASSWORD` | Required | Password for logging in to this app. Use a long, random value, especially if the app is reachable from the internet. |
| `HOST` | `0.0.0.0` | Interface to bind to. `127.0.0.1` restricts the app to this machine. |
| `PORT` | `3001` | Port to listen on. |
| `UPLOAD_CONCURRENCY` | `8` | How many uploads the server sends to WordPress at once, across all browsers and tabs. Also the upper bound of the per-browser "parallel uploads" setting. |
| `MAX_FILE_SIZE_MB` | `200` | Largest accepted upload, in MB. The app enforces the lower of this and WordPress's own limit (PHP's `upload_max_filesize` and `post_max_size`). |
| `WP_REQUEST_TIMEOUT_MS` | `300000` (5 min) | How long to wait for WordPress. Generous on purpose: WordPress generates an image's smaller sizes while the request is open, which can take minutes under parallel load. |
| `TRUST_PROXY` | `false` | Which client address the login lockout sees behind reverse proxies. Behind proxies, set the **number of proxies** in front of the app, usually `1`. Also accepts a comma-separated list of proxy addresses or CIDR subnets and the presets `loopback`, `linklocal` and `uniquelocal`. Avoid `true`: it trusts the leftmost `X-Forwarded-For` entry, which clients control unless the proxy overwrites the header. Invalid values stop the server at startup. |
| `SESSION_SECRET` | Derived | Key that signs the session cookie: at least 32 random characters (`openssl rand -base64 48`); shorter values stop the server. Without it, `WP_APP_PASSWORD` stands in. Changing it, `AUTH_USERNAME` or `AUTH_PASSWORD` logs out every browser. |
| `SESSION_MAX_AGE_DAYS` | `30` | How long a login lasts, in whole days (1–400). Using the app renews it at most once a day. |
| `DOWNLOAD_PRIVATE_HOSTS` | Unset | Hosts on private network addresses that downloads may fetch files from, besides `WP_URL`'s own host and port: comma-separated `host` (ports 80 and 443) or `host:port` entries, IPv6 addresses in brackets. See [Downloads](#downloads). An invalid entry stops the server at startup. |

The login lockout (10 failed attempts within 5 minutes per client address) is fixed. In the compose file
above, `PORT` and `HOST` inside the container stay `3001` and `0.0.0.0`; `${PORT:-3001}` only changes the
host-side port.

### Downloads

Downloading an item streams its file through the app, so the browser saves it under its real name. The
server fetches the file the way an anonymous visitor would, without WordPress credentials, so a site that
protects its uploads folder gets a download error. To keep the server from being used to reach your own
network, a download may reach a private address (LAN, loopback, link-local and similar ranges) only on
`WP_URL`'s own host and port, or on a host listed in `DOWNLOAD_PRIVATE_HOSTS`. Every other host, CDNs
included, and every redirect must resolve to public addresses. Downloads ignore `HTTP_PROXY` and
`HTTPS_PROXY`, because a proxy would hide the address being checked.

If your files are served from a private address under another name or port than `WP_URL` (split DNS, a file
server on the LAN, an internal offload host), list it, for example
`DOWNLOAD_PRIVATE_HOSTS=files.example.com,media.example.com:8080`; otherwise those downloads fail with 502.

## Network access and exposing it publicly

By default the server listens on all interfaces, so other devices on your LAN can reach it. Set
`HOST=127.0.0.1` to restrict it to this machine.

The app is protected by its login page. Logging in sets a session cookie (`wp_upload_session`: `HttpOnly`,
`SameSite=Lax`, `Secure` over HTTPS, signed with `SESSION_SECRET`) that every `/api` request needs. The page
itself, its scripts, styles and icons are public, since they contain no secrets, and so is `/healthz`. The
login is all that stands between the internet and your WordPress credentials, so before exposing the app:

- **Put a TLS-terminating reverse proxy in front of it** (nginx, Caddy, Cloudflare Tunnel, a hosting
  platform's load balancer). The app doesn't terminate HTTPS itself. Have the proxy send
  `X-Forwarded-Proto` and set `TRUST_PROXY`, so the app sees HTTPS and marks the cookie `Secure`.
- **Set `TRUST_PROXY` to the number of proxies in front of the app** (usually `1`), so the login lockout is
  keyed on each client's real address. Left at `false`, every request seems to come from the proxy and a few
  wrong passwords lock everyone out.
- **Only expose the app through the proxy** when `TRUST_PROXY` is set; otherwise clients could connect
  directly with their own `X-Forwarded-For`. Docker-published ports bypass host firewalls such as ufw: bind
  the port to localhost (`"127.0.0.1:${PORT:-3001}:3001"`) or put proxy and app on a shared Docker network
  without `ports:`.
- **Use a long, random `AUTH_PASSWORD` and set `SESSION_SECRET`.** Sessions are signed cookies: logging out
  removes the cookie from that browser, but a copied cookie stays valid until it expires. Change
  `SESSION_SECRET` or `AUTH_PASSWORD` to log out every browser at once.
- **Never run the development servers publicly.**

There is no HTTP Basic Auth, so browsers never show their own login prompt. Non-GET requests that the
browser marks as cross-site (`Sec-Fetch-Site`), sibling subdomains included, are rejected.

### Serving under a sub-path

The app works at the root of a domain or under any sub-path, for example `https://example.com/wp-upload/`:
the client only uses relative URLs and keeps its state in query parameters. The proxy must strip the prefix,
and the page must be loaded with the trailing slash. With nginx, trailing slashes on both the `location` and
the `proxy_pass` URL strip the prefix, and nginx redirects `/wp-upload` to `/wp-upload/`:

```nginx
location /wp-upload/ {
    proxy_pass http://127.0.0.1:3001/;

    # The client's address, for the login lockout. Pair with TRUST_PROXY=1.
    proxy_set_header X-Forwarded-For $remote_addr;
    # So the app knows the request was HTTPS and marks the session cookie Secure.
    proxy_set_header X-Forwarded-Proto $scheme;

    # nginx's default (1 MB) is too small for media. Keep it a little above
    # MAX_FILE_SIZE_MB for the multipart overhead.
    client_max_body_size 210m;
}
```

The default read timeouts are fine: an upload's request ends once the file has reached the app, which then
sends it to WordPress in the background.

**Enable HTTP/2 at the proxy** (in recent nginx, `http2 on;` in the `server` block). The app loads as several dozen
small files, which HTTP/1.1 fetches about six at a time; over a slow connection, HTTP/2 roughly halves the
time until the first pictures show. On a fast local network it makes no noticeable difference.

The session endpoint sits at the app's root (`<mount>/session`) and sets its cookie without a `Path`, so the
browser scopes it to the mount path (`/wp-upload` here) and other apps on the same host never receive it.

### Scripted access

Scripts log in like the browser and keep the session cookie:

```sh
curl -c cookies.txt \
  -H 'Content-Type: application/json' \
  -d '{"username": "admin", "password": "..."}' \
  https://example.com/wp-upload/session

curl -b cookies.txt https://example.com/wp-upload/api/status
```

`GET <mount>/session` returns the logged-in user (401 without a session), and `DELETE <mount>/session` logs
out. `GET <mount>/api/status` answers `{connected, user, reason}`: whether WordPress accepts the
Application Password.

The app documents its own API: log in, then open `<mount>/api/docs` to read it and try requests. The same
description is in the repository as an OpenAPI document, [docs/openapi.json](docs/openapi.json).

## Upgrading from v1

Version 2 replaces the upload page with the media manager. Nothing in WordPress needs migrating: folders stay
in FileBird, media in WordPress, and the browser keeps its "parallel uploads" setting.

1. **The companion plugin is now required.** After the upgrade the app opens on its setup screen until the
   plugin is installed ([The companion plugin](#the-companion-plugin)). Uploads need it too.
2. **WordPress 7.0 and PHP 8.1 are the minimum.** On an older site the plugin registers nothing and the app
   shows why. Stay on the last v1 image until the site is upgraded: pin the newest `v1.*` tag listed on the
   [package page](https://github.com/micdah/wp-upload/pkgs/container/wp-upload) instead of `latest`.
3. **`FILEBIRD_API_KEY` is no longer used.** Folders come from the companion plugin. A leftover value only
   logs one warning at startup, so existing compose files keep working; remove it when convenient, and
   delete the FileBird API key in wp-admin if nothing else uses it.
4. **New: `DOWNLOAD_PRIVATE_HOSTS`.** If item files are served from a private address under another host or
   port than `WP_URL`, list that host, or downloads fail. Downloads also ignore `HTTP_PROXY` and
   `HTTPS_PROXY` now. See [Downloads](#downloads).
5. **Reload tabs of the old page.** An upload page left open across the upgrade gets errors on its next
   request; reloading opens the media manager.
6. **Old bookmarks keep working.** The app's root is the media manager; a `?view=library` bookmark still
   opens it, and the parameter is dropped from the address bar.
7. **Removed server routes:** `GET /api/media/check`, `POST /api/media`, `GET /api/media/jobs`,
   `DELETE /api/media/jobs/:id`, `GET /api/folders`, `POST /api/folders` and `GET /api/server-load` now
   answer 404; the app's API lives under `/api/library/`. `GET /api/status` answers only `connected`, `user`
   and `reason` (`wpUrl`, `maxFileSizeMb`, `uploadConcurrency` and `filebirdEnabled` are gone). `/healthz`
   and `/session` are unchanged. The server-load display is gone.

## Compatibility and limits

- **FileBird.** The plugin calls FileBird's own PHP functions for every folder change and only reads its
  tables, so it never alters FileBird's data. FileBird's internals can change between releases; the plugin
  detects what it needs and reports FileBird's version, and it is tested with the version pinned in
  [`dev/seed.sh`](dev/seed.sh). FileBird's **per-user folders** mode is shown read-only, with a notice: browsing
  and filtering by your own folders work, folder changes don't.
- **FileBird Pro.** Colours and sorting by name are offered when Pro is detected, and written only through
  FileBird's own functions, but they have not been tested against a licensed Pro site.
- **Where-used** covers core: featured images; image, gallery, file, cover, media-and-text, video and audio
  blocks; classic content (`wp-image-N`, `[gallery]`); and the site logo and icon. With Visual Portfolio, also
  its galleries and saved layouts. Page builders, ACF fields, WooCommerce and theme options are not detected,
  so "not used" can be wrong; the app says the index may be incomplete. The index builds in the background
  after the plugin is installed.
- **Places you can't view.** An Author sees only how many places in other people's unpublished posts use an
  item, never which posts.
- **Downloads** are fetched without WordPress credentials ([Downloads](#downloads)). There is no ZIP
  download.
- **Multisite** is untested; the plugin can be activated per site.
- **Size.** Tested at 50,000 items. The whole folder's order is loaded at once, so libraries far beyond that
  will start to feel slower.
- **Requests to WordPress** stay below 2 kB of URL. A reverse proxy or firewall in front of WordPress that
  caps request lines below that is not supported.
- **Uploads** keep running on the server once the browser has sent them, but the server keeps their status
  in memory: after a restart the app says it lost track of uploads that were still in progress.
- **Browsers:** current Chromium-based browsers and Safari, including Safari on iPad with a keyboard and
  trackpad; these are what the automated tests run. Keyboard shortcuts work on US and Danish layouts.

## Development

See [docs/development.md](docs/development.md) for the dev stack, the tests and CI,
[docs/architecture.md](docs/architecture.md) and [docs/behaviour.md](docs/behaviour.md) for how the app
works, and the [decision records](docs/adr/README.md) for why.
