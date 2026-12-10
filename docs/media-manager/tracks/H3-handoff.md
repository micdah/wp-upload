# H3 handoff: the live e2e matrix and live verification

Track [H3](H3.md) of M5 ([M5.md](M5.md)), on `mm/h3`, branched from `mm/m5-int` at `e71f395` (batch 1,
draft PR #51). Not pushed.

## 1. What works

- **The live matrix** (§2): three new live spec files run the app (production image under `/wp-upload/`,
  logged in) against the test stack's WordPress with FileBird off, in FileBird's per-user mode, and with the
  app user as an Author, each with its own test data and its variant restored after every test.
- **Live verification** (§3): every item of the synthesis's "Needs live verification" list is closed, by a
  named check or as moot with the reason; the synthesis section says which.
- **One server bug fixed** (§5): after the plugin refuses a folder change because FileBird was turned off
  or switched to per-user mode, the server asks the plugin for the rev again instead of answering from its
  2 s poll, so the client's next poll sees the switch.
- **Pruned** (§4): 13 live tests that only exercised the client, and the live Author banner test.

Commands:

```sh
dev/run test e2e-live -- live/without-filebird.spec.ts live/folders-per-user.spec.ts live/author-permissions.spec.ts
dev/run test e2e-live -- live/b2-upload.spec.ts live/b3.spec.ts          # https URLs, the Trash row's count
dev/run test server-live -- src/lib/library/requestUrlLength.live.spec.ts # the 2 kB URL bound
npm run test -w server -- src/routes/library/folders.spec.ts              # the server fix
dev/run variant peruser=on role=author                                    # by hand, on the test stack
```

Reused (D84): the dev mu-plugin's variant route and admin eval route, FileBird's own PHP functions
(`Folder::newFolder`, `setFoldersForPosts`, `deleteFolderAndItsChildren`, with an explicit owner), the
`b3`, `b2-upload` and `b4-system` locators and steps (`tileById`, `ctrlClick`, `openTrash`, `pickFiles`,
`expectDone`, `trayRow`, `banner`, `pollRevNow`), `expectNoAxeViolationsInBothSchemes`, and the server's
`expireRevPoll()`.

## 2. The matrix

The plugin contract already runs every route over the variants and both roles, and the mock scenarios
(`per-user`, `no-filebird`, `author`, `trash`) have browser and mock specs for the UI's wording. The live
cells add what only WordPress shows: a refusal the plugin makes, data only the real FileBird or
`MEDIA_TRASH` produces, a permission WordPress decides. Each cell is one test unless noted; each switches
its variant in `beforeEach` (`useVariant`) and restores the default in `afterEach`, even after a failure.

| Variant | Role | Spec › test | What it covers live | Why it needs WordPress |
|---|---|---|---|---|
| FileBird off | Editor | `without-filebird.spec.ts` › "shows no folders, says why M can't move, and counts what WordPress counts" | No folder column and no Folders button; the breadcrumb is "All files" only; the Type segments' counts (All, Images, Video, Audio, Documents) equal what WordPress lists by MIME type; M on a focused tile explains, no dialog; axe | FileBird hidden from the active plugins: the plugin reports it inactive, answers `/folders` with 409 `wpu_filebird_inactive`, and counts without FileBird's tables |
| FileBird off | Editor | `without-filebird.spec.ts` › "an upload lands in the library, in no folder" | An upload from the picker lands in WordPress and in the grid with `folder: null` | The server ignores filing without active FileBird; no relation row |
| Per-user on | Editor | `folders-per-user.spec.ts` › "shows only the user's own folders, read-only, filters by them, and files no upload into them" | The column lists only the app user's own folder (not the shared tree, not the administrator's own folder), with the notice and its count (2); clicking it filters the grid to its two items (`?folder=`); an upload into the open folder lands unfiled, and the tray row says why; the count stays 2; axe | FileBird's per-user trees (`created_by`), made through FileBird's own functions; the server's per-user filing skip from `/info` |
| Per-user on | Author | `folders-per-user.spec.ts` › "shows only the Author's own folders, counting only what the Author can see" | Same folder, now "1 file": the item attached to another user's draft is neither counted nor shown | The plugin's relation-table count path (per-user mode skips the index) with the Author visibility rule (D41) |
| Per-user switched on while open | Editor | `folders-per-user.spec.ts` › "refuses a new folder, says why, and turns the column read-only" | With the app's rev polls held, New folder reaches the plugin, which answers 409 `wpu_filebird_per_user`; the toast explains; no folder appears; once the app polls, the column shows the notice and the user's own (empty) tree | The plugin's refusal, mapped by the server; the server fix (§5) |
| Trash off | Editor | `b3.spec.ts` (existing) | Delete explains, Shift+Delete asks with where-used and deletes for good | `MEDIA_TRASH` undefined: core answers 501 to a trash |
| Trash on | Editor | `b3.spec.ts` (extended) | As before, plus the Trash row's count goes up by one while the item is in the Trash and back after Restore | WordPress's own trash status and the plugin's trash count |
| default | Author | `author-permissions.spec.ts` › "another user's item is read-only, and a mixed selection edits and deletes only the own items" | The Author banner; another user's item: lock notice, Title read-only, Edit image disabled with "You can only change your own media"; axe; own two + another's one: the partition notice, a batch caption reaches only the own two in WordPress; Shift+Delete asks "Delete 2 items permanently?" with the "1 item … stays" line, and WordPress deletes only the own two | `wpu.perms` from WordPress's `edit_post`/`delete_post` for an Author; WordPress's stored caption and deletion |
| default | Author | `author-permissions.spec.ts` › "leave out what is attached to another user's draft, as the folder's view does" | A shared folder with the Author's own image, another user's image, and another user's image attached to that user's draft: "3 files" for the Editor, "2 files" for the Author, whose folder view shows the same two | The plugin's index count path with the Author visibility rule (D41): core's `read_post` on the parent |
| Trash on | Author | `author-permissions.spec.ts` › "the Author's own upload can be edited, moved to the Trash beside another user's item, and restored" | The Author uploads through the picker, renames it (WordPress stores the title), selects it with another user's item: Delete asks "Move "…" to Trash?" with the stays line; WordPress trashes only the own; the Trash view shows it; Restore puts it back (WordPress status `inherit`) | `delete_post` per item; an Author's Trash lists only their own items |

Not in the matrix, on purpose: FileBird off with an Author (nothing in the app differs by role without
folders), and Trash off with per-user mode (independent switches, each covered).

**Wall time.** The new specs add 8 tests and about 45 s of test time; the prune (§4) removes 14 tests and
about 55 s. Per-file durations from the gate are in §6 for H5's shard balancing.

## 3. Live verification

The synthesis section ([00-synthesis.md](../research/00-synthesis.md) §"Needs live verification") now holds
this table. For H6's durable docs (what is verified against a real WordPress, and what can't be):

| Item | Status | Check |
|---|---|---|
| `filebird/v1` accepts Application Passwords | Moot (D2) | The app never calls `filebird/v1`; folders go through the plugin, which calls FileBird's PHP functions |
| `POST /wp/v2/media?fbv=<id>` assigns the folder during upload | Moot | Works (spike X6), but FileBird doesn't check the folder exists; the app never sends `fbv` and files uploads through the plugin's `POST /folders/assign` (404 on a missing folder). Live: `e2e/live/b2-upload.spec.ts` "a picked file is uploaded into the open folder" |
| Per-user mode for app-password callers | Verified | Contract `plugin/tests/contract/folders.spec.ts` "serves the user's own tree read-only in per-user mode"; live UI `e2e/live/folders-per-user.spec.ts` (three tests, §2) |
| A large `include=` through a reverse proxy or WAF | Moot as asked (no `_method=GET`); bounded | `server/src/lib/library/requestUrlLength.live.spec.ts`: hydration (`include=`, tile and full fields) and `/usage?ids=` with 100 ten-digit ids stay **under 2 kB** (2048 characters, scheme and host included; about 1.3 kB on the test stack), and WordPress answers both through the TLS proxy. `wordpress.live.spec.ts` hydrates 100 real ids. A real WAF can't be tested (D18); a proxy that caps the request line below 2 kB is unsupported |
| WP 7.1's processing routes and `image_sizes` behind a TLS proxy | Routes moot; https verified | The app never uses `/sideload` or `/finalize` (multipart through the server, D84; sub-sizes finished with `post-process`, D92). `e2e/live/b2-upload.spec.ts` "a picked file in All files goes to Uncategorized, with https file and size URLs behind the TLS proxy": `source_url` and every sub-size URL `https`, the tile's `src`/`srcset` too, no plain-http request and no mixed-content warning |
| FileBird's Uncategorized and count queries, and REST search, at 50k+ | Covered by the perf tier | `dev/run test perf` on the `large` seed; the app never uses core REST search. H5 reruns it |

## 4. Tests added, changed and removed

**Added**

| File | Tests |
|---|---|
| `e2e/live/without-filebird.spec.ts` | 2 (§2) |
| `e2e/live/folders-per-user.spec.ts` | 3 (§2) |
| `e2e/live/author-permissions.spec.ts` | 3 (§2) |
| `server/src/lib/library/requestUrlLength.live.spec.ts` | "keeps the longest hydration URL under 2 kB, and WordPress answers it"; "keeps the longest usage URL under 2 kB, and the plugin answers it" |
| `server/src/routes/library/folders.spec.ts` | "a folder change refused for how FileBird is set up › makes the next rev read ask the plugin after wpu_filebird_per_user / wpu_filebird_inactive" (failed before the fix), "keeps sharing the 2 s rev poll after any other refusal" |

New support files: `e2e/support/variants.ts` (`useVariant`, `switchVariant`, `setVariant`,
`waitForAppVariant`: switch through the dev route, wait until bootstrap reports it), `e2e/support/wordpress.ts`
(REST as the app user, the separate Author or the administrator; uploads owned by a chosen user; posts;
the eval route; FileBird per-user folders through FileBird's functions; `TestData`, the undo list for test data), `e2e/support/library.ts` (role and
name locators the variant specs share, and `SLOW_MS` for lazy UI and WordPress writes). `e2e/support/env.ts`
gained `adminAppPassword` (`WPU_ADMIN_APP_PASSWORD`, already passed to the runner).

**Changed**

- `e2e/live/b3.spec.ts`: uses `useVariant` and the WordPress steps instead of its own copies; the Trash-on
  test checks the Trash row's count (one more while trashed, back after Restore).
- `e2e/live/b2-upload.spec.ts`: the Uncategorized test uploads an 800×600 PNG and checks the https URLs and
  that nothing loads over plain http.
- `e2e/support/fixtures.ts`: `clientFlow(live)`, a `test` that a shared flow module registers in the mock
  project only. The five shared flow modules take `live?: boolean`, and the live specs pass `live: true`.

**Removed from the live project** (all still run in the mock project, which they were written for)

| Test (live) | Live time | Still covered by |
|---|---|---|
| A1 "selection bar, quick peek and the layout controls" | 9.6 s | mock `a1.spec.ts`, the grid and peek browser specs |
| detail "the filmstrip…", "zoom…", "the More menu…", "touch: a swipe…" | 4.5 + 1.6 + 4.7 + 2.0 s | mock `a2-detail.spec.ts`; `detail` browser specs; the wp-admin URL by server tests |
| slice "opens detail with Enter, steps…", "the inspector follows the item in detail…" | 4.4 + 1.6 s | mock `slice.spec.ts`; `detail`, `inspector/detailMode` browser specs |
| b5 "the ? sheet lists the keymap…", "the palette runs an action after closing" | 4.3 + 4.1 s | `command-ui/commandUi.browser.spec.tsx`; mock `axe-sweep.spec.ts` "the ? sheet and the palette…" (mock b5 was removed earlier) |
| breadcrumb "special folders are one segment", "the toolbar stays one row…", "the tablet keeps…", "a phone has its own breadcrumb…" | 1.8 + 1.9 + 4.0 + 1.0 s | mock `m4-breadcrumb.spec.ts`; `breadcrumb.browser.spec.tsx` |
| b4-system "as an Author › the Author banner shows and stays dismissed for the session" | about 6 s with its role switch | the banner live: `author-permissions.spec.ts` (first test); its dismissal: `system/banners.browser.spec.tsx` "explains the Author's rights and stays dismissed for the session" |

That is test-speed §8's live list, except slice "stops at the last item too", which §0 kept live
(`lastItemStop`). The 13 live tests took 49.5 s together in one measured run (the same five files: 1.7 min
with them, 53.5 s without).

**Stress:** the three new spec files plus `b3` and `b2-upload`, `--repeat-each=2` on one stack under 8 extra
busy loops (load 12–20): 24 of 24 passed.

## 5. Bugs found and fixed

1. **Server: a refusal for FileBird's setup kept the old rev for up to 2 s, so the client stayed stale
   for another poll** (5572405, grant). FileBird turned off or switched to per-user mode moves the library rev
   on (the plugin's option hooks), but the server answered `/rev` from its shared 2 s poll. A client that
   checked right after the plugin refused a folder change (409 `wpu_filebird_per_user` or
   `wpu_filebird_inactive`) still saw the old rev, kept the editable column, and waited for its next 15 s
   poll. Fix: the folders router's error middleware calls `expireRevPoll()` for those two codes. Unit tests
   in `folders.spec.ts` failed before the fix; they prove the fix. The live per-user switch test shows the whole path
   (refusal, message, the column turning read-only once the app polls); before the fix it failed there,
   but whether it does depends on the server's last poll being under 2 s old, so it is not the proof.

No plugin bug found: per-user and index count paths both follow the Author visibility rule, and every
refusal the matrix provokes is the documented one.

**Client, observed (change request CR-1 below):** after such a refusal the client doesn't poll the rev
itself; the column turns read-only at the next 15 s poll or when the tab regains focus. The live test
simulates the latter (`pollRevNow`).

## 6. Gate

Run once at bc17d10 (before the review fixes), `npm ci` first.

| Step | Result | Wall |
|---|---|---|
| `npm ci` | ok, 0 vulnerabilities | 4 s |
| `dev/run test all` | all 9 suites passed: lint 2 s, typecheck 3 s, unit 89 s (server 796 tests), plugin-static 29 s, plugin-contract 333 s, server-live 30 s, e2e-mock 142 s, e2e-live 240 s (36 passed, 1 skipped as before) | 460 s |
| `npm run budget -w client` | within budget (§7) | < 1 s |

No perf tier: nothing performance-relevant changed. No plugin change, so no `version-bump`.

**e2e-live:** 240 s wall on 3 stacks (shards 117, 104 and 97 s, each with its stack restore), against 233 s
at batch 1's gate with 42 tests. Per-file test time in the gate, for H5's balancing:

| File | Tests | Time |
|---|---|---|
| `live/a3-folders.spec.ts` | 4 | 33.0 s |
| `live/author-permissions.spec.ts` | 3 | 18.5 s |
| `live/b3.spec.ts` | 2 | 17.7 s |
| `live/slice.spec.ts` | 4 | 17.2 s |
| `live/a4.spec.ts` | 4 | 16.2 s |
| `live/a1.spec.ts` | 1 | 14.9 s |
| `live/folders-per-user.spec.ts` | 3 | 14.7 s |
| `live/b1.spec.ts` | 1 | 14.6 s |
| `live/without-filebird.spec.ts` | 2 | 14.5 s |
| `live/a2-detail.spec.ts` | 4 (1 skipped) | 12.4 s |
| `live/m4-breadcrumb.spec.ts` | 2 | 9.6 s |
| `live/b5.spec.ts` | 2 | 5.9 s |
| `live/b2-upload.spec.ts` | 2 | 5.3 s |
| `live/d.spec.ts` | 2 | 2.7 s |
| `live/b4-system.spec.ts` | 1 | 0.1 s |

**After the review fixes** (§11), targeted: the three new spec files and `b3` (10 of 10, 1.1 min on one
stack; the added axe checkpoints put about 4 s on `author-permissions`), the server folders spec (39 of 39),
and `requestUrlLength.live.spec.ts` (2 of 2).

**While working:** targeted runs of each new and changed spec; the five pruned files with and without the
prune; one stress run (§4).

## 7. Bundle

No client code changed: entry chunk 69.83 kB (budget 74.10), initial media manager 167.38 kB (budget
200), the same as `mm/m5-int`.

## 8. Grants used and change requests

**Grants used**

| File | Change | Commit |
|---|---|---|
| `server/src/routes/library/folders.ts` (+ its spec) | The error middleware of §5 | 5572405 |
| `docs/media-manager/research/00-synthesis.md` | The "Needs live verification" section only (§3) | bc17d10 |

Not used: `dev/wordpress/mu-plugins/wpu-dev.php` (the variant and eval routes were enough), the plugin's
`src/**` (no plugin bug; no `WPU_VERSION` bump needed).

**Outside my listed paths:** the five shared flow modules (`e2e/mock/a1-flows.ts`, `e2e/support/{a2-detail,
slice,b5,m4-breadcrumb}.ts`) got the `live` option and `clientTest` for the prune deliverable; the diff is
small with `git diff -w` (Biome re-indents the wrapped tests). Nobody owns them in batch 2.

**CR-1 (client, to H4 or the orchestrator):** poll the rev at once after the plugin refuses a folder change
for FileBird's setup, so the column turns read-only right after the toast. Failing check: in
`e2e/live/folders-per-user.spec.ts` "refuses a new folder…", remove `await pollRevNow(page)`: the notice then
takes up to the app's next 15 s poll and the 5 s wait fails. With this diff (and the server fix) it
shows at once.

```diff
--- a/client/src/media-manager/features/folders/actions.tsx
+++ b/client/src/media-manager/features/folders/actions.tsx
@@ import { errorKind, isLibraryError } from '../../core/data/errors'
+import { libraryKeys } from '../../core/data/keys'
@@
 /** Toasts a failed request in the folder feature's words. */
 export function toastFolderError(error: unknown, what: string): void {
   toast(folderErrorMessage(error, what))
+  // FileBird was turned off or switched to per-user mode since the tree was
+  // read: poll the rev now, so the column shows the change at once.
+  const setupChanged =
+    isLibraryError(error) &&
+    (error.code === 'wpu_filebird_per_user' ||
+      error.code === 'wpu_filebird_inactive')
+  if (setupChanged) {
+    void folderQueryClient()?.refetchQueries(
+      { queryKey: libraryKeys.rev(), type: 'active' },
+      { cancelRefetch: false },
+    )
+  }
 }
```

The live test keeps `pollRevNow` until then; with CR-1 in, it can be dropped.

**For H5 (no CR):** shard balancing: §6's per-file durations. `dev/lib/changed.sh` needs nothing: a spec
maps to itself, and `e2e/support/fixtures.ts` (now imported by the shared flow modules too) already maps to
every spec.

## 9. Accessible names the live specs depend on (for H4)

All through `e2e/support/library.ts`, `b3.ts`, `b2-upload.ts` and `b4-system.ts`:

- complementary "Folders" with tree "Folders"; tree items named `<name> , N files` / `, 1 file`, "All
  files", "Uncategorized", "Trash"; note "Per-user folders aren't supported"; button "New folder", textbox
  "New folder name"; banner button "Folders"; navigation "Folder path" with its list items;
- group "Filters" › radiogroup "Type" › radios named `<label> <count>` (All, Images, Video, Audio, Documents);
- complementary "Inspector" › region "Info" with textbox "Title", the "Caption" label, button "Edit image";
- grid "Media" / grid "Trash" (gridcells, `data-mm-tile`), region "Trash" with button "Restore";
- dialog headings "Delete 2 items permanently?" and `Move "…" to Trash?`, buttons "Delete permanently" and
  "Move to Trash"; region "Your access"; region "Uploads" (the tray);
- texts: "You can view but not edit media uploaded by others (Author role).", "You can only change your own
  media", "Changes apply to the 2 items you uploaded. 1 uploaded by others stay as they are.", "Folders need
  the FileBird plugin on your WordPress site.", "Folder changes are off: FileBird's per-user folders aren't
  supported.", the tray's "not filed in "…": FileBird is in per-user mode, where the app can't file uploads
  into folders.", and the toasts "Updated caption on 2 items", "Deleted 2 items permanently · 1 item skipped:
  you can only delete your own media", `Moved "…" to Trash · 1 item skipped: …`, `Restored "…"`.

## 10. Deviations

- The matrix's "Author, default variant" row asked for the Author's own upload to be moved to the Trash and
  restored; that needs `MEDIA_TRASH`, so it runs in the "Author, Trash on" cell together with "Move to Trash
  on own items, refused on others'". The default-variant Author test covers the permanent delete instead.
- "Author, per-user on" checks the Author's own folders and, beyond the brief, that the per-user count
  follows the Author's visibility (a different count path in the plugin).
- The per-user refusal is provoked with the app's rev polls held (D95's "held request"), since the client
  refuses folder changes itself once it knows the mode.

## 11. Final review

`final-reviewer` (Opus, high effort) over `git diff mm/m5-int...HEAD` at bc17d10, with the brief and M5's
rules as the plan. Its checks: Biome, both typechecks and the server folders spec clean; no added process
references apart from finding 10.

| # | Finding | Done |
|---|---|---|
| 1 | The live switch test waited 15 s for the notice, as long as the app's own poll, so it no longer showed the fix; the handoff's claims overstated it | The notice must come within 5 s of `pollRevNow`; §5 now says the unit tests prove the fix and the live test shows the path |
| 2 | The new spec files ran under Playwright's default 30 s, below their own waits; a slow restore could skip the cleanup | `test.describe.configure({ timeout: 120_000 })` in the three files, as `b3` has |
| 3 | A failure while building the per-user fixture leaked what was made so far; cleanup stopped at its first failure | `TestData` (in `e2e/support/wordpress.ts`): each piece is registered as it is made, removed newest first, every step runs; both new variant specs use it |
| 4 | The folder router's middleware ran `toLibraryError` again, which has side effects (a 401 invalidates the connection and logs twice) | Reads the plugin's code straight from the axios error (2a81fc4) |
| 5 | The switch test's cleanup always ran despite its comment, and bumped no rev | `deleteFoldersNamed` (bumps the rev when it deleted anything), comment fixed |
| 6 | The Trash count watch was a floating promise; duplicated `expectTrashCount` | Awaited with the flow in `Promise.all`; `expectTrashCount` for the final check (the watch keeps its own 60 s regex, since the shared helper takes no timeout) |
| 7 | Per-user upload checks could pass vacuously | Response status and one item asserted; the two vacuous checks removed |
| 8 | New screen states without axe | Added: the partition notice, the "stays" delete confirm, the Author's Move-to-Trash confirm, the Author's Trash view, the tray's "not filed" row, the column after the live switch |
| 9 | The measured URL left out a non-default port | Taken from the Host header |
| 10 | `uniqueName('bthree')` in rewritten lines | `trashtest` |
| 11 | `openLibraryAt` duplicated `openLibrary` | Calls it |

Also removed the stray empty `server/undefined/` directory it noticed (untracked; from an earlier run).

## 12. What to check on the iPad

Nothing visible changed in the app. Optionally, against the local test stack (`dev/run variant ...`):
`peruser=on` (the notice, only your own folders), `role=author` (another user's item read-only, the Author
banner), `filebird=off` (no folder column). The server fix: with the app open, `dev/run variant peruser=on`,
then New folder: the toast explains, and the column turns read-only within 15 s.

## 13. Changelog lines, open questions, branch

- **App changelog:** "After FileBird is turned off or switched to per-user mode, the folder column picks up
  the change sooner once a folder change has been refused."
- **Plugin changelog:** none (no plugin change).
- **Open questions:** none for the owner. CR-1 is small; without it the behaviour is correct, only up to
  15 s late.

Branch `mm/h3`:

- 5572405 fix(server): ask the plugin for the rev again after a refusal for FileBird's setup (H3 grant)
- f01d886 test: live specs over FileBird off, per-user folders and the Author role
- 71ea5b6 test: check the Trash row's count, https URLs behind the TLS proxy, and move the live Author banner check
- 2d4d697 test(server): keep the longest id-list URL to WordPress under 2 kB, live
- bdddb3e test: run the flows that exercise only the client in the mock project only
- b9aae2e test: check the plugin's own refusal in the per-user switch spec, and wait longer for lazy UI and WordPress writes
- bc17d10 docs: close the synthesis's live verification list with the checks that cover each item (H3 grant)
- 2a81fc4 fix(server): read the refusal's code without mapping the error twice (H3 grant)
- 6defc32 test: leak no live test data on a failure, give the variant specs time, and check axe at more states
- (this handoff) docs: H3 handoff
