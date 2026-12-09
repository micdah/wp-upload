# Track H2 (M5): plugin security review — handoff

Branch `mm/h2`, from `5208324` (`feature/media-manager` with the M5 briefs). Scope: [H2.md](H2.md). Docker
was available; everything below ran against this worktree's stacks. No grants used; `server/**` was only
read (its findings are change requests, §6). `WPU_VERSION` is not bumped (the orchestrator's).

## 1. Summary

- The plugin holds up as an attacker with `upload_files` sees it: every route answers 403 `wpu_forbidden`
  (never 401) without the capability, every per-item route checks `edit_post`/`delete_post` on that
  item, SQL values go through `prepare()` or are integers and whitelists, and core's REST nonce guards
  cookie callers. Nothing found lets an Author reach other users' data or files.
- Seven fixes, all small and covered by a contract test that fails without them (§3.2): path
  containment for image files, no server paths in error reasons, 64-bit backup names, the upload token
  validated on every write path, no query on ordinary wp-admin pages, a lock released on error, and
  uninstall removing the token meta and orphaned undo backups.
- A PHPStan rule now fails `plugin-static` on SQL that interpolates a value outside `prepare()` (§4).
- PHPStan stays at level 8: level 9 reports 206 errors, `max` 625, almost all `mixed` from WordPress's
  untyped meta (§5).
- The server's one real finding is a Medium SSRF in `items/:id/download`: a redirect from the file
  host can make the server fetch from its own network and stream the answer back. CR-1 has a fix, checked against this repo's axios outside the repo
  (§6).
- No fix closes something an Author could exploit, so I recommend **not** raising `minMinor`.

## 2. Route-by-route review

Permission: every route's `permission_callback` is `Support\Permissions::upload_files`,
`Permissions::info` or `Mutation\Api::can_upload`; each returns a 403 `WP_Error`, never `false`. Checked
over HTTP for every registered route and method (taken from the namespace index, so new routes are
covered automatically), anonymously and with a cookie but no nonce.

| Route | Per-item check | Input validation and bounds | SQL | Time budget | What an Author can do | Findings |
|---|---|---|---|---|---|---|
| `GET /info` | — | none | options, cached consistency check (constants) | none | read their own caps, the site's limits | Info: the 403 tells anyone the plugin's version and API (by design, plugin-api.md §3.3) |
| `GET /rev` | — | none | one prepared `SELECT` | none | read the rev | — |
| `GET /collection` | `Query\Visibility`: `inherit` unless the parent is unreadable, own or `read_private_posts` for `private`, own trashed only | `folder` regex, `q` ≤ 200 chars and 10 terms, enums from whitelists, `month` regex, unknown params ignored | fragments from integer casts and whitelists; `q` through `esc_like()` + `prepare()`; ignores documented inline (§4) | none; 422 over 250 000 rows | list what wp-admin lists for them | Info: `q` matches `post_content` of every visible attachment (as wp-admin's search) |
| `GET /facets` | as `/collection` | as `/collection` | as `/collection` | none | counts of the same set | — |
| `POST /media/batch` | `edit_post` per item; `set.post` needs an existing post of a type that can own media and `edit_post` on it | JSON object, unknown keys 400, 1–100 items, JSON integers only, lengths 1000/1000/5000/65535 | WordPress APIs only | 20 s, `remaining` | edit their own items (kses applies without `unfiltered_html`), attach them to posts they can edit, detach them | Fixed: a per-item `wpu_internal` message is passed on without server paths |
| `POST /media/trash` | `delete_post` per item; 409 when Trash is off | `ids` 1–100 positive integers | WordPress APIs | 20 s | trash their own items | — |
| `POST /media/delete` | `delete_post` per item | as above | WordPress APIs | 20 s | delete their own items | — |
| `GET /trash` | `Visibility::trash()` | none | prepared + visibility fragment | none | count their own trashed items | — |
| `POST /trash/restore` | `delete_post` per item | as above | WordPress APIs | 20 s | restore their own items | — |
| `POST /trash/empty` | `delete_post` per item; others counted as `skipped` | `budgetMs` 100–20 000 | prepared | `budgetMs` | delete their own trashed items | Low, not fixed: before the budget starts it lists and primes every trashed post and checks each one, so one request costs O(trash size); repeating it costs the same again, nothing more |
| `GET`/`POST /usage` | refs to posts the caller can't `read_post` say "Private post" without URLs | `ids` 1–100 | prepared `IN` placeholders | none | see where any item is used, titles only of posts they can read | Info: an unreadable post's id, type and status still show (contract); a draft test was added |
| `POST /media/{id}/edit`, `/edit/undo`, `/restore`, `/regenerate` | `edit_post` | ops ≤ 20, JSON integers, crop and scale checked against the image under the lock, `expectedModified` format | metadata through WordPress | none; `set_time_limit(0)` (the only routes that lift it); per-item lock, 10 min | edit their own images | Fixed: the attached file must resolve inside the uploads folder, and no file outside it is ever deleted; backup names carry 64 random bits; error reasons carry no server paths |
| `POST /media/{id}/replace` | `edit_post` | `file` required, unknown fields 400, size ≤ `wp_max_upload_size()`, `wp_check_filetype_and_ext()` with the user's allowed types, same MIME, `wp_handle_sideload()` (`test_form` off, the same types); the upload's name is never used as a path | — | as above | replace their own items' files with content of the same type | Tests added: SVG and PHP posing as PNG are refused; a `../../evil.php.png` name lands only under the item's own name |
| `GET /folders` | per-user mode: the current user's tree | none | prepared | none | read the tree and visible counts | — |
| `POST /folders`, `PATCH`/`DELETE /folders/{id}` | none per folder: `upload_files`, as FileBird's own routes (`FolderController`, `FolderApi`); 409 in per-user mode | name 1–200 after trim and FileBird's sanitising, JSON integers, `#rrggbb`, cycle check, folder exists | prepared reads; writes only through FileBird's PHP | none | create, rename, move, recolour or delete any shared folder, as in FileBird's UI | Info, by design: deleting a folder moves everyone's files in it to Uncategorized; no media is deleted |
| `POST /folders/assign` | `edit_post` per item (`skipped`) | 1–5000 ids, folder exists | prepared `IN` placeholders | none (5000 ids tested under 20 s) | file their own items | — |
| `POST /maintenance/step` | — | `budgetMs` 100–20 000 | prepared or constant | `budgetMs`; lock 120 s | run index work | Low, not fixed: on a ready index each step runs the consistency check and the folder reconcile (full scans); the lock serialises steps, any uploader can repeat them, like any `/collection` call. Test added: the lock is released when a step throws |
| `GET /media/by-upload-token/{token}` | own items only (`post_author`), then `edit_post` | path `[A-Za-z0-9-]{8,64}` | `WP_Query` | none | find their own uploads | Fixed: the token is validated on every write path. Decision below |
| `wpu` field on `/wp/v2/media` | core decides readability; `null` without `upload_files` | — | primed, prepared | — | raw caption and description of items they can read (as wp-admin) | — |
| `_wpu_upload_token` meta | protected key; `auth_callback` needs `upload_files`, and core first needs `edit_post` on the item; schema `context: edit` | REST: schema pattern; every other path: `sanitize_callback` | — | — | write it on their own items | Fixed: an invalid value written through XML-RPC custom fields or code was stored as is |
| Hooks outside REST | — | — | — | — | — | Fixed: every wp-admin page read the non-autoloaded `uninstall_plugins` option; now only the Plugins screen and WP-CLI do. Low, not fixed: attaching an image to a post (uploads from the post editor too) runs one unindexed `LIKE '%[gallery%'` scan of indexable posts, once per request (the `[gallery]` without ids rule). No admin-ajax, admin-post, XML-RPC, shortcode, asset or page-output hook (test added) |

**Upload token: keep it after the upload (recommendation).** Removing it would need the plugin to know
when an upload is finished. Only the server knows that, after post-process. A plugin-side delete on
metadata save would break exactly the case the token exists for: PHP killed while making sub-sizes. The
token is random per upload, only visible in the edit context, found only by its uploader, and carries no
data. Uninstall now removes it.

**Edit backups.** They sit next to the item in the public uploads folder as
`<name>-wpub<token>.<ext>`, with the recorded original as `-wpuo<token>`. Core does worse for privacy: a
wp-admin edit leaves the untouched original at its old, known URL and names the edit
`-e<ms timestamp><3 digits>`. Ours keep the URL and move the old pixels to a backup name. The token was
32 bits (feasible to brute-force for one known file); it is now 64. Deleting the item deletes them
(stack files through `delete_attachment`, the recorded original through WordPress's backup sizes).
Directory listing on the uploads folder would expose them, as it exposes everything there.

**Not changed, by design:** Authors list and search every attachment wp-admin shows them, and may manage
shared folders (FileBird parity). Network activation stays untested (plugin-api.md §9.5); tables use
`$wpdb->prefix`, so per-site activation works.

## 3. Findings and fixes

### 3.1 Findings by severity

| # | Severity | Finding | Fix |
|---|---|---|---|
| P1 | Low | Imagick's error messages name the absolute server path (`improper image header '/var/www/html/wp-content/uploads/…'`); the plugin passed them on as `wpu_image_error.data.reason`, and the server on to the browser | `Mutation\Api::without_paths()` removes the site's own folders (uploads, `wp-content`, `ABSPATH`), then the folders of any other absolute path (the file name stays), for every message passed on: image editor reasons, `wp_restore_image()`'s, `wp_update_post()`'s |
| P2 | Low | Image operations trusted the attached file's path: a `_wp_attached_file` with `../` (only an administrator or code can write it) made regenerate write sub-sizes into, and delete files from, folders outside the uploads folder | `Images\Files::in_uploads()` (the normalised path under the uploads base dir, no `..` segment; by text, so symlinked year folders and stream-wrapper uploads keep working) refuses such items with 500 `wpu_io_error`, and `Files::delete()` never deletes outside, also on attachment delete |
| P3 | Low | Backup and temp names used 32 random bits | 64 bits |
| P4 | Low | Every wp-admin page cost one query (`register_uninstall_hook()` reads `uninstall_plugins`, not autoloaded) | Recorded on `load-plugins.php` and in WP-CLI; activation records it as before |
| P5 | Low | Uninstall left `_wpu_upload_token` meta and every undo backup; with the stacks' meta gone, nothing would ever delete those files, not even WordPress when the item goes | Uninstall drops every stack first (old sub-sizes that posts may embed are kept, recorded in `_wp_attachment_backup_sizes` as a replace does; the recorded original stays for wp-admin's "Restore image"), then deletes both meta keys. Where the plugin runs in the same request (WP-CLI uninstalling an active plugin) it no longer recreates `wpu_rev` at shutdown |
| P6 | Low | `UsageIndex::ensure_schema()` released its lock only on success; a throw left it for 60 s | `try`/`finally`, as `MediaIndex` already did |
| P7 | Info | `_wpu_upload_token` was validated only by the REST schema; XML-RPC custom fields or code could store any value (harmless: the lookup's path pattern can't match it) | `sanitize_callback` keeps only a valid token |
| P8 | Low | `/trash/empty` costs O(trash) before its budget; `/maintenance/step` on a ready index runs two full scans per call | Not fixed: bounded per request, no amplification, comparable to a `/collection` call |
| P9 | Low (perf) | The `[gallery]` rescan runs an unindexed content scan whenever an image's parent changes, uploads from the post editor included | Not fixed: one query per request; a fix needs the usage index to remember which posts have id-less galleries (a design change) |
| P10 | Info | `/usage` still shows an unreadable post's id, type and status | Contract; the title and URLs are hidden. Raise it if the status of others' drafts should be hidden too |
| P11 | Info | The SQL was safe but three spots built `IN (…)` lists or type lists by string joining (`esc_sql`, `intval`) | Now `%d`/`%s` placeholders, enforced by the new PHPStan rule |

### 3.2 Tests added

New files (named after what they cover):

- `plugin/tests/contract/security.spec.ts`:
  - every route and method answers 403 `wpu_forbidden`, never 401: anonymously, with a cookie but no
    nonce, and to a logged-in Contributor with a valid nonce (a temporary user);
  - with a valid nonce a cookie call is served; with a wrong one core refuses it;
  - an Author sees another user's draft as "Private post";
  - the token is validated on every write;
  - no server paths in errors, and the item lock is released on error;
  - nothing is written or deleted outside the uploads folder (the routes, and the plugin's own deletes);
  - 64-bit backup names;
  - replace refuses SVG and PHP posing as PNG, and never uses the uploaded name;
  - the item lock expires after PHP is killed holding it (`X-WPU-Dev-Die-In-Subsizes`, then the expiry
    moved into the past);
  - the maintenance lock and both schema locks are released when a step or schema update throws.
- `plugin/tests/contract/page-footprint.spec.ts` (install-sensitive, added to `install-sensitive.ts`): no
  plugin queries, remote calls or output on a front-end page and on `wp-admin/profile.php`; the
  uninstall callback is recorded when the Plugins screen loads; no admin-ajax, admin-post, XML-RPC,
  shortcode or page-output hooks; the plugin file prints nothing when requested directly. The
  Plugins-screen test needs the eval route (in WP-CLI the plugin records the callback on every load) and
  is skipped without it. A probe
  mu-plugin, written for the spec and removed after it, records queries whose stack passes through
  `WpUpload\Companion\` (`SAVEQUERIES`).
- `plugin/tests/contract/support/cookies.ts`: a browser-style login (auth cookies and a REST nonce made
  through the eval route).
- `plugin/tests/phpstan/InterpolatedSqlRule.php`, `rules.php`: the SQL rule (§4).

Changed: `maintenance.spec.ts`'s uninstall test crops an image (renaming its medium size) and checks:

- the token and backup meta and the undo backup files are gone;
- the item's file, the old medium size (recorded in the backup sizes) and the recorded original stay.

It reactivates the plugin in a `finally` (a failed check used to leave the plugin uninstalled for every
spec after it) and deletes its item. `support/variants.ts` exports `wpEvalInWebRequest`.

**Proof the fix tests fail without the fixes:** the three spec files ran against the plugin source of
`5208324`: 7 failed, exactly the fix tests (uninstall leftovers, token validation, error paths, outside
uploads, backup token, schema locks, wp-admin query). The other 28 guard properties that already held.
With the fixes all pass.

Removed: none.

## 4. SQL guard

`plugin/tests/phpstan/InterpolatedSqlRule.php` runs in `plugin-static` through PHPStan. It is loaded by
`includes: tests/phpstan/rules.php` in `phpstan.neon.dist`. It is a PHP config file because PHPStan builds
its container before `bootstrapFiles` run, and composer doesn't autoload the tests, so no CR is needed.

For every `$wpdb->query|get_var|get_col|get_row|get_results|prepare()` call it checks the SQL argument.
A whole-argument `$wpdb->prepare()` passes. Otherwise each interpolated or concatenated part must be one of:

- an integer or constant;
- a `$wpdb` property;
- a variable, method or function named `table` or `*_table`;
- a method (not a function, so `esc_sql()` doesn't pass) named `*_sql`: a condition builder that uses
  `prepare()` itself;
- inside `prepare()`, a variable named `*placeholders`.

Anything else is reported once per call, on the line where the SQL starts (identifier
`wpdb.interpolatedSql`). It was checked against a probe file: interpolated `$name` and `$request['t']`
are reported; an `{$int}` is not.

Allowed false positives, each with an inline `@phpstan-ignore wpdb.interpolatedSql (reason)`:

- `CollectionQuery::rows()` (twice) and `facet_rows()`: the statement is assembled from whitelisted
  fragments; values are integer casts or went through `prepare()`;
- `CollectionQuery::search_conditions()`, `filter_conditions()`: a column expression from `columns()`;
- `Adapter::count_from_relations()` (three queries), `FoldersController::counts()`,
  `TrashController::summary()`: the `Query\Visibility` condition (column names and an integer user id);
- `MediaIndex::write_rows()`: columns from a constant, values prepared one by one.

Known blind spots (naming conventions, documented in the rule): a variable named `table`/`*_table` or a
method named `*_sql` is trusted by name.

Refactors the rule asked for:

- `UsageIndex::indexable_sql()` builds the type and status lists with `%s` placeholders;
- the `[gallery]` parent list uses `%d` placeholders;
- two `$sql = prepare(); get_col($sql)` pairs became direct calls;
- table variables were renamed to `$relation_table` and `$folder_table`.

None of these change the SQL text.

## 5. PHPStan level

| Level | Errors | Where |
|---|---|---|
| 8 (kept) | 0 | — |
| 9 | 206 in 16 files | 75 in `Images/Engine.php`; 79 are "Cannot cast mixed", the rest `mixed` offsets, foreach and arithmetic on WordPress's untyped meta and option arrays |
| max | 625 in 26 files | level 9 plus `mixed` from `$wpdb` results and `get_option()` everywhere |

I stopped at 8. The fixes would be noise: casts and `is_array()` narrowing on metadata the code already
casts defensively. None of the sampled level-9 errors was a bug. Strict-rules is not proposed: nothing
in this review would have been caught by it.

## 6. Server review (read-only) and change requests

| Area | Severity | Finding |
|---|---|---|
| `items/:id/download` | **Medium** | It follows up to 3 redirects to any address and streams the answer to the browser. WordPress's file host (or anything that can make it redirect: a redirect plugin, an administrator, a compromised plugin) can point it at the app's own network (`169.254.169.254`, `localhost`, LAN services) and read the answer. An Author alone can't make a redirect on a stock site. CR-1 |
| `plugin/download` | — | A fixed path in the bundle dir, behind the session; version sanitised in `Content-Disposition` |
| multer | Info | `fileSize` limit and `fields: 10`; `.single('file')` refuses other file parts and multer 2.4 removes partial files on error. Temp files are removed when a job ends or is cancelled. A process crash leaves files in `os.tmpdir()`; consider a dedicated subfolder cleaned at startup (not a security issue) |
| Session cookie | Info | `HttpOnly`, `SameSite=Lax`, `Secure` when `req.secure`, no `Path` (mount-scoped by design), HMAC-SHA256 over version and issue time, key mixed with the app login, `timingSafeEqual`. Stateless: logout can't revoke a copied cookie before its 30 days (default); rotating `SESSION_SECRET` or the password does. Documented trade-off |
| `sameOriginOnly` | Info | Refuses unsafe methods with `Sec-Fetch-Site: cross-site`/`same-site`; requests without the header pass and rely on `SameSite=Lax`. No GET route changes state |
| Login lockout | Info | 10 failures per 5 min per `req.ip`, in memory, swept on every attempt. With `TRUST_PROXY=true` and no real proxy, a client can spoof `X-Forwarded-For` and dodge it; the env docs already warn about this |
| `trust proxy` | — | Strict parsing, default `false`, invalid values abort startup |
| Error mapping | — | A WordPress 401 becomes 502 `wp_auth_failed` before any other row, so no `wpu_*` code (or anything else) reaches the browser as a 401; `itemErrorToLibraryError` has no 401 either |
| `wpAxios` redirects | Info | Library calls set `maxRedirects: 0`. The status check (`users/me`) and the legacy routes use axios' default; follow-redirects drops `Authorization` on a cross-host or https→http redirect, so the Application Password doesn't leak |

### CR-1 (Medium): no file-download redirect into a private network

`server/src/routes/library/download.ts`. WordPress's own file host stays trusted wherever it resolves (it
is often on a Docker network or a LAN, with split DNS). A redirect to another host must resolve to public
addresses only. The check runs inside the DNS lookup of every connection, so the address checked is the
one used. IP-literal redirect targets are checked in `beforeRedirect`, because Node doesn't look them up.
I checked the logic with this repo's axios 1.20 in a scratch script outside the repo:

- a direct file on `127.0.0.1` is fetched;
- a same-host redirect is followed;
- a redirect to `localhost` is refused, and the server never saw the request;
- a redirect to `169.254.169.254` is refused;
- all 16 address-table cases pass.

It is not run inside the server suite, because `server/**` isn't mine this batch.

Caveat: behind an outbound `HTTP(S)_PROXY` on a private address, `lookup` would resolve the proxy and
refuse it. No supported setup uses one today.

```diff
--- a/server/src/routes/library/download.ts
+++ b/server/src/routes/library/download.ts
@@ -1,3 +1,5 @@
+import dns, { type LookupAddress } from 'node:dns'
+import { BlockList, isIP } from 'node:net'
 import { pipeline } from 'node:stream'
 import axios, { type AxiosResponse } from 'axios'
 import { Router } from 'express'
@@ -37,6 +39,75 @@ export const fileAxios = axios.create()
 /** Redirects a file URL may take (a CDN, http → https). */
 export const MAX_FILE_REDIRECTS = 3
 
+/** Loopback, private, link-local, shared, unspecified and multicast ranges. */
+const NON_PUBLIC = new BlockList()
+NON_PUBLIC.addSubnet('0.0.0.0', 8, 'ipv4')
+NON_PUBLIC.addSubnet('10.0.0.0', 8, 'ipv4')
+NON_PUBLIC.addSubnet('100.64.0.0', 10, 'ipv4')
+NON_PUBLIC.addSubnet('127.0.0.0', 8, 'ipv4')
+NON_PUBLIC.addSubnet('169.254.0.0', 16, 'ipv4')
+NON_PUBLIC.addSubnet('172.16.0.0', 12, 'ipv4')
+NON_PUBLIC.addSubnet('192.168.0.0', 16, 'ipv4')
+NON_PUBLIC.addSubnet('224.0.0.0', 3, 'ipv4')
+NON_PUBLIC.addAddress('::', 'ipv6')
+NON_PUBLIC.addAddress('::1', 'ipv6')
+NON_PUBLIC.addSubnet('fc00::', 7, 'ipv6')
+NON_PUBLIC.addSubnet('fe80::', 10, 'ipv6')
+NON_PUBLIC.addSubnet('ff00::', 8, 'ipv6')
+
+/** Whether an IP address is a public one (IPv4-mapped IPv6 included). */
+export function isPublicAddress(address: string): boolean {
+  const family = isIP(address)
+  if (family === 0) return false
+  return !NON_PUBLIC.check(address, family === 6 ? 'ipv6' : 'ipv4')
+}
+
+function bareHost(hostname: string): string {
+  return hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
+}
+
+function privateRedirect(): Error {
+  return new Error('Refusing a redirect to a private network address.')
+}
+
+/**
+ * The host WordPress reported may be anywhere (WordPress often sits on a
+ * private network), but a redirect to another host must reach public
+ * addresses only, so a file URL can't bounce the server into its own
+ * network. Names are checked when they resolve, on every connection, so the
+ * address checked is the address used; IP addresses in redirects are
+ * checked before they are followed.
+ */
+export function fileLookup(reportedHost: string) {
+  const reported = bareHost(reportedHost)
+  return async function lookup(
+    hostname: string,
+    options: { family?: number },
+  ): Promise<LookupAddress> {
+    const addresses = await dns.promises.lookup(hostname, {
+      family: options.family ?? 0,
+      all: true,
+    })
+    const leavesReportedHost = bareHost(hostname) !== reported
+    if (
+      leavesReportedHost &&
+      addresses.some((entry) => !isPublicAddress(entry.address))
+    ) {
+      throw privateRedirect()
+    }
+    const [first] = addresses
+    if (!first) throw new Error(`No address for ${hostname}.`)
+    return first
+  }
+}
+
+/** Refuses a redirect to another host given as a non-public IP address. */
+export function checkRedirectHost(reportedHost: string, hostname: string) {
+  const host = bareHost(hostname)
+  if (host === bareHost(reportedHost) || isIP(host) === 0) return
+  if (!isPublicAddress(host)) throw privateRedirect()
+}
+
 function isHttpUrl(url: string): boolean {
   try {
     const { protocol } = new URL(url)
@@ -110,15 +181,18 @@ downloadRouter.get(
     const controller = new AbortController()
     res.on('close', () => controller.abort())
 
+    const reportedHost = new URL(source.url).hostname
     let upstream: AxiosResponse<NodeJS.ReadableStream>
     try {
       upstream = await fileAxios.get(source.url, {
         responseType: 'stream',
         maxRedirects: MAX_FILE_REDIRECTS,
-        beforeRedirect: (options: { protocol?: string }) => {
+        lookup: fileLookup(reportedHost),
+        beforeRedirect: (options: { protocol?: string; hostname?: string }) => {
           if (options.protocol !== 'http:' && options.protocol !== 'https:') {
             throw new Error('Refusing a redirect away from http(s).')
           }
+          checkRedirectHost(reportedHost, options.hostname ?? '')
         },
         // Idle timeout: big files may take long, but must keep moving.
         timeout: env.wpRequestTimeoutMs,
```

Test to add to `server/src/routes/library/download.spec.ts` (imports: `createServer` from `node:http`,
`type AddressInfo` from `node:net`, and `isPublicAddress` from `./download.ts`). The refusals surface as
502 `wp_unreachable` through the existing `fileFetchError`.

```ts
describe('file targets', () => {
  it.each([
    ['93.184.216.34', true],
    ['2606:4700::1111', true],
    ['127.0.0.1', false],
    ['10.1.2.3', false],
    ['172.20.0.1', false],
    ['192.168.1.10', false],
    ['169.254.169.254', false],
    ['100.64.0.1', false],
    ['0.0.0.0', false],
    ['224.0.0.1', false],
    ['::1', false],
    ['fd00::1', false],
    ['fe80::1', false],
    ['::ffff:127.0.0.1', false],
    ['example.com', false],
  ])('%s is public: %s', (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected)
  })

  it('fetches from WordPress’s own host wherever it is, but follows no redirect into a private network', async () => {
    const hits: string[] = []
    const server = createServer((req, res) => {
      hits.push(req.url ?? '')
      const port = (server.address() as AddressInfo).port
      const redirects: Record<string, string> = {
        '/by-name.jpg': `http://localhost:${port}/secret`,
        '/by-address.jpg': 'http://169.254.169.254/latest/meta-data/',
        '/same-host.jpg': `http://127.0.0.1:${port}/file.jpg`,
      }
      const location = redirects[req.url ?? '']
      if (location) {
        res.writeHead(302, { Location: location })
        res.end()
        return
      }
      res.end(req.url === '/file.jpg' ? 'file' : 'secret')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    let path = ''
    fakeLibrary({
      'GET /wp-json/wp/v2/media': () => [
        { ...wpMediaFor(fixture(1000)), source_url: `http://127.0.0.1:${port}${path}` },
      ],
    })
    const download = async (file: string) => {
      path = file
      return request(libraryApp()).get('/items/1000/download')
    }
    try {
      const direct = await download('/file.jpg')
      expect(direct.status).toBe(200)
      expect(direct.body.toString()).toBe('file')
      expect((await download('/same-host.jpg')).status).toBe(200)
      expect((await download('/by-name.jpg')).status).toBe(502)
      expect((await download('/by-address.jpg')).status).toBe(502)
      expect(hits).not.toContain('/secret')
    } finally {
      server.close()
    }
  })
})
```

### CR-2 (comment): the entry file

`plugin/wp-upload-companion/wp-upload-companion.php` (orchestrator-owned); the callback is no longer
recorded on every wp-admin load:

```diff
-// the activation request includes this file after `plugins_loaded`, so boot()
-// doesn't run there, and a plugin activated and then deleted without a wp-admin
-// or WP-CLI load in between (core's REST API: `/wp/v2/plugins`) would otherwise
-// be deleted without dropping its tables and options (§9.4).
+// the activation request includes this file after `plugins_loaded`, so boot()
+// doesn't run there, and a plugin activated and then deleted without a visit to
+// the Plugins screen or a WP-CLI load in between (core's REST API:
+// `/wp/v2/plugins`) would otherwise be deleted without dropping its tables and
+// options.
```

### CR-3 (docs): the plugin API reference

`docs/media-manager/contracts/plugin-api.md` (moved to `docs/plugin-api.md` after H5). Wording only, no
wire change:

```diff
-| `wpu_image_error` | 500 | `WP_Image_Editor` failed (load, edit, save) | `reason` (WordPress's message) |
+| `wpu_image_error` | 500 | `WP_Image_Editor` failed (load, edit, save) | `reason` (WordPress's message, without server paths) |
```

```diff
-`register_uninstall_hook` (regular plugin only) drops `wpu_media_index`, `wpu_usage` and
-`wpu_usage_sources`, deletes every `wpu_*` option and the `_wpu_edit_backups` meta. Media files, including
-edit backups, are left untouched.
+`register_uninstall_hook` (regular plugin only) drops `wpu_media_index`, `wpu_usage` and
+`wpu_usage_sources`, deletes every `wpu_*` option and the `_wpu_edit_backups` and `_wpu_upload_token`
+meta, and the undo backup files (nothing would delete them once their meta is gone). Media files stay,
+including old sub-sizes an edit kept, which are recorded in `_wp_attachment_backup_sizes` so WordPress
+deletes them with the item.
```

(The second hunk replaces the paragraph's text; keep its line wrapping as the file has it.)

## 7. Gate

Run once at the end, on `mm/h2` @ 866461e (before the review fixes), then the affected suites again on
f4af9c7.

| Step | Result | Wall time |
|---|---|---|
| `npm ci` | ok, lockfile unchanged | 5 s |
| `dev/run test all` | **all passed**: lint, typecheck, unit, plugin-static, plugin-contract (plugin, oldest, mu-plugin), server-live, e2e-mock, e2e-live | 7 min 20 s |
| `npm run budget -w client` | within budget: entry 69.71 kB (budget 74.10), initial media manager 160.82 kB (budget 200). No client change, so before = after | 1 s |
| After the review fixes (f4af9c7): `dev/run test plugin-static` | passed (php -l 7.4/8.1/8.4, PHPStan level 8 with the SQL rule: no errors) | 20 s |
| After the review fixes: `dev/run test plugin-contract` | passed: plugin 259 passed, 2 skipped; oldest 259 passed, 2 skipped; mu-plugin 157 passed, 2 skipped | 3 min 25 s |
| `dev/run test perf` (50k seed) | passed. Budgeted p95 at most 199.4 ms (facets, four filters) of 300; collection (all) 95.5 ms; search + filters 363.8 ms (unbudgeted; 292.5 ms at the last integration, a fresh seed, same SQL) | ~15 min (seeded from scratch) |
| `dev/run test version-bump --base 5208324` | reports the shipped change: "Bump WPU_VERSION and the header Version" (the orchestrator's bump; the default base reports the plugin as added at 1.0.0-dev.7) | 10 s |
| `dev/run down` | done, volumes kept | — |

No flakes: every run above passed the first time. The only failed run during the work was a proof run
against the unfixed plugin (§3.2); its first attempt cascaded because the uninstall test left the plugin
uninstalled, which 866461e fixed.

## 8. Deviations

- Contract §9.4 said undo backups stay on uninstall. They are now deleted (CR-3), because their meta was
  already deleted, which left them orphaned for good. No client sees it.
- Image operations on an item whose file resolves outside the uploads folder now answer 500 `wpu_io_error`
  ("The item’s file is outside the uploads folder."), a new message for an existing code.
- The SQL guard is a PHPStan rule, so `dev/lib/suites.sh` didn't change.
- The perf tier wasn't run as a whole: the client, e2e and upload paths are untouched, and the SQL changes
  are text-equivalent. The plugin's `perf` suite ran instead (§7).
- Commit 60672e0 is typed `test(plugin):` but also carries the usage index's schema-lock fix and SQL
  rewrite; history isn't rewritten on this branch, so the subject stays.

## 9. Final review

`final-reviewer` (high effort) on `git diff feature/media-manager...HEAD` at 866461e, with H2.md and
M5.md as the plan. No process references in added lines, and the commit messages were fine. Fixed in
f4af9c7:

| # | Finding | Done |
|---|---|---|
| 1 | The SQL rule trusted `esc_sql()` (a function ending in `_sql`) and names merely ending in `table` (`$editable`) | `_sql` only for methods; `table` or `*_table` only |
| 2 | `in_uploads()` with realpath refused symlinked year folders and stream-wrapper uploads (and `Files::delete()` then deleted nothing) | Lexical check: normalised path under the base dir, no `..` segment |
| 3 | The Plugins-screen test is wrong under the WP-CLI eval fallback (the plugin records the callback on every CLI load) | Skipped unless the eval route is in use |
| 4 | The uninstall test didn't exercise "old sub-sizes stay" | Crops a 400×300 image; checks the old medium size, its backup-sizes record and the recorded original survive, and the backups don't |
| 5 | No test failed without `Files::delete()`'s own check | The test calls `Files::delete()` on a path outside uploads, both ways |
| 6 | WP-CLI uninstall of an active plugin recreated `wpu_rev` at shutdown | `uninstall()` removes Rev's end-of-request bump first |
| 7 | The uninstall test left its item behind, and its uninstall call sat outside the `try` | Both fixed |
| 8 | A failing outside-uploads test left its item behind | Deleted in the `finally` |
| 9 | `without_paths()` left part of a path with spaces | The site's own roots are removed first |
| 10 | Only anonymous callers were tested | A temporary logged-in Contributor with a nonce is refused on every route |
| 11 | The entry file's comment still says "a wp-admin load" | CR-2 (not my file) |
| 12 | Misaligned assignments after the renames | Fixed |

Not acted on: the review also noted that 60672e0's `test:` subject understates its contents (§8: no
history rewrite).

## 10. For the orchestrator

- **Version:** bump `WPU_VERSION` to `1.0.0-dev.8` (API stays 1.2). `dev/run test version-bump` reports
  the shipped change (§7).
- **`minMinor`:** keep it. No fix closes something an Author can exploit; the most useful ones (P1, P2)
  need an image library error or an administrator-written path.
- **Proposed plugin changelog lines** (under Unreleased):
  - `1.0.0-dev.8: security hardening.`
  - `Image operations refuse an item whose file lies outside the uploads folder, and never delete files outside it.`
  - `Image errors no longer include server file paths.`
  - `Edit backups get longer random names.`
  - `The upload token is validated however it is written.`
  - `wp-admin pages no longer cost the plugin a query.`
  - `Uninstalling also removes upload tokens and the undo backups of edited images.`
- **App changelog** (once CR-1 lands): `Downloads no longer follow a redirect into a private network.`
- **What to check on the iPad:** nothing visible. Quick smoke: edit, undo, restore, replace and download
  one image.
- **Open questions:** P10 (hide the status of others' unreadable posts in `/usage`?) and P9 (worth a
  usage-index change before 1.0?). Neither blocks.

## 11. Branch and commits

`mm/h2`, not pushed:

- `60672e0` test(plugin): fail PHPStan on SQL that interpolates values outside prepare()
- `36a18c4` fix(plugin): harden what direct callers of the routes can reach
- `866461e` test(plugin): reactivate the plugin even when an uninstall check fails
- `f4af9c7` fix(plugin): address the review of the security hardening
- (this handoff) docs: H2 handoff
