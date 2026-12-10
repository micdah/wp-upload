# M5 batch 1 integration (H1, H2)

Batch 1 of M5 ([M5.md](M5.md)): [H1](H1-handoff.md) removed the old upload page, [H2](H2-handoff.md) reviewed
the plugin's security. This note records the integration on `mm/m5-int`, from `5208324` (the local
`feature/media-manager` with the M5 briefs). Not pushed.

## 1. Merges

| Order | Branch (head) | Conflicts |
|---|---|---|
| 1 | `mm/h1` (93830cc) | none |
| 2 | `mm/h2` (ffb08f0) | none |

The two tracks shared no file (H1: client, server, packages, e2e; H2: plugin), as planned.

## 2. Change requests applied

| CR | Commit | What |
|---|---|---|
| H2 CR-1 (Medium SSRF) | 81498b5 | `server/src/routes/library/download.ts`: the file fetch trusts the host WordPress reported wherever it resolves; a redirect to another host must resolve to public addresses only, checked in the connection's DNS lookup (so the address checked is the one used) and, for IP-literal targets, in `beforeRedirect`. The proxy caveat is a short comment on `fileLookup`. H2's spec is in `download.spec.ts` ("file hosts a download may reach": the 15-row address table and "fetches from WordPress's own host wherever it is, but follows no redirect into a private network", against a real local HTTP server). **Proven to fail without the fix.** Reworked after the independent review (§5): it trusted whatever host an item's URL named |
| H2 CR-2 | 3056cfe | The entry file's comment on the uninstall callback now says "a visit to the Plugins screen or a WP-CLI load" and lost its `§9.4` |
| H2 CR-3 | 3056cfe | `plugin-api.md`: `wpu_image_error`'s reason has no server paths; §9.4 Uninstall lists the token meta and the undo backups, and what stays |
| H1 CR 1 | b3b9200 | The comment-only diff over 10 media-manager files, as given (the touched lines lost their process references) |
| H1 CR 2 | 052585e | `git rm` of `core/{collection,commands,data,ui,uploads,url}/index.ts`. Checked first: every relative specifier in `client`, `e2e`, `server`, `shared`, `dev`, `plugin/tests` and `scripts` resolved against the six files (type-only imports and `vi.mock` strings included) found no importer; no alias exists; client and e2e typecheck after the removal |

Left as the handoffs asked: `CLAUDE.md`'s "optional FileBird API" line (H6), H1's naming notes on
`lib/wpUpload.ts` and `lib/uploadJobs.ts` (H7), and the three test titles that mention "the old page's key"
(H7).

## 3. Owner decisions

Recorded in plan §0 and HANDOFF §4.

### D103: the Usage panel only counts places in posts the user can't read

**Wire (additive).** The plugin's `/usage` no longer lists a post the user can't `read_post`. Each item gets
`unreadable`, the number of such places; `count` still includes them, so an item used only there is not
"unused" (the delete confirm, the replace confirm and the batch summary all read `count`). Nothing else about
those posts is sent: no id, type, status, title, URLs or contexts.

| Layer | Change |
|---|---|
| Plugin | `UsageController::usage()` counts unreadable posts instead of building a "Private post" ref |
| `shared/` | `ItemUsage.unreadable` (server → client, required), `ItemUsageSchema`; `PluginUsageResponse` in `plugin-api.ts` with `unreadable` optional; fixtures carry `unreadable: 0` |
| Server | `lib/library/normalise/usage.ts`: a plugin that doesn't send `unreadable` reads as 0, so the panel shows what that plugin sends (its "Private post" rows) and never breaks |
| Client | One item: "Used in N places you can't view" as a row with a lock icon, after the listed places; "and N more" counts only listed places. Several: "N selected items are used in places you can't view"; the summary says "Used only in places you can't view" when nothing else is listed. The replace confirm no longer prints empty parentheses when no listed title is left |
| Mock fake | Posts the viewer can't read are counted, not listed; since the review (§5) the fake's rule matches core's `read_post` (others' unpublished posts need edit rights) |
| API references | `plugin-api.md` §5.10 and `server-api.md` §7.9 describe `unreadable` (a wire change; outside the CRs) |

**`WPU_API` stays 1.2.** The change only adds a response field and lists fewer refs; no route, param or
feature appears, and the server needs nothing new from the plugin: it reads a missing `unreadable` as 0. An
older app with the new plugin shows the readable places and "and N more" for the rest. No plugin has been
released yet, so 1.0.0 ships API 1.2 with `unreadable` from the start, and the `oldest` contract run (the
current build until `plugin-v1.0.0`) covers it. `minMinor` stays: before this, an Author saw the existence,
type and status of others' unreadable posts, not their content (H2 rated it Info).

**Tests.**

| Layer | Test |
|---|---|
| Contract | `security.spec.ts` "usage as seen by an Author › counts another user's draft without its id, type, status, title or links": the Editor sees the draft in full; the Author gets exactly `{id, count: 1, unreadable: 1, refs: []}` (replaces "shows another user's draft as "Private post" without links"). `usage.spec.ts` "as the Author › only counts another user's private post" (rewritten), and the unknown-id cases now expect `unreadable: 0` |
| Server | `routes/library/usage.spec.ts` "passes on how many places the user can't read, and reads none from a plugin that doesn't count them" |
| Client unit | `usage/model.spec.ts` "counts items used in places the user can't view, without naming them" |
| Client browser | `usage.browser.spec.tsx` "shows only how many places an Author can't view, nothing about those posts" (one item and a batch, over the fake library); `maintenance.browser.spec.tsx` "names no post in the replace confirm when the only uses are in posts the user can't view" |

Both contract tests ran against the plugin install in the targeted run and in the gate (all three installs).

### D104: the `[gallery]` rescan on attach stays for 1.0

Recorded only (H2's P9); no code change.

### D105: "Attached to" follows the same rule

When the user can't read an item's parent post (its `context=view` read answers 403), the full item sends
`attachedTo: null` and a new `attachedToUnreadable: true`, nothing else. Additive: a client that doesn't
know the field shows "Not attached". No plugin change.

| Layer | Change |
|---|---|
| `shared/` | `LibraryItemFull.attachedToUnreadable` (required on the server's wire), schema, fixtures |
| Server | `resolveParents` resolves such a parent to `UNREADABLE_PARENT` instead of a "Private post" `PostRef`; `normaliseFull` maps it to the two fields |
| Client | Info panel: "A post you can't view"; Usage tab: a lock row "Attached to a post you can't view". It counts as attached ("N of M attached", Detach all), Detach works, and its Undo sends the `PATCH` answer's `previous.post` (the client never had that id) and waits for the refetch. Attach and detach patches clear the flag |
| Mock fake | The full item uses the same rule |
| API reference | `server-api.md` §8.1's full-item table and example |

Tests: server `normalise/items.spec.ts` "says no more about a parent the user cannot read than that there is
one" (replaces the "Private post" case); client `usage.browser.spec.tsx` "says only that an item is attached to
a post the Author can't view, and still detaches it with Undo"; live `wordpress.live.spec.ts` "resolves another
user's draft to nothing but "unreadable" for an Author" (creates a draft as the app's Editor, resolves it with
the seeded Author's Application Password, deletes it). The live check ran in the targeted server-live run and
in the gate.

### D106: vulnerable dependencies updated, and a guard

**Update.** All within their declared ranges, so a lockfile update was enough; the direct ranges were raised so
an install can't go back. No `overrides`: every parent's range already admits the fixed version.

| Package | Before | After | Via | Advisory |
|---|---|---|---|---|
| `follow-redirects` | 1.16.0 | 1.16.3 | `axios` | 3 high (credential headers on redirects) |
| `multer` | 2.4.0 | 2.5.0 (range ^2.5.0) | server, direct | high (DoS) |
| `qs` | 6.16.0 | 6.16.2 | `express`, `body-parser`, `superagent` | moderate (DoS) |
| `body-parser` | 1.20.8 | 1.20.9 | `express` | high (DoS) |
| `shell-quote` | 1.9.0 | 1.12.0 | `concurrently` 9.2.4 → 9.2.5 (range ^9.2.5, dev) | critical |

Nothing else moved in the lockfile (npm 12 added `license` to the six changed entries). `npm audit`: 0
vulnerabilities. Behaviour checked: the download specs (the SSRF ones included) and the whole server suite pass;
the upload route has a new spec, "answers 413 over MAX_FILE_SIZE_MB and leaves no temp file behind" (multer
writes into a fresh `TMPDIR`, which is empty after the 413).

**Guard.**
- `scripts/audit-dependencies.mjs`: `npm audit --json` over production and dev dependencies (dev ones build
  the shipped bundle and run in CI and on developers' machines). Fails (exit 1) on any high or critical
  advisory; a registry it can't reach fails with exit 2 and "Dependency audit did not run … This is not a
  pass". Checked: 0 on today's lockfile, the six advisories on the old one, exit 2 against an unreachable
  registry.
- Exceptions: `scripts/audit-exceptions.json` (empty). An entry needs the advisory URL, package, reason,
  review date and expiry, at most 90 days after the review; an expired or invalid one fails the check, an
  unused one is flagged. The script's header documents it, and the failure message points there.
- Run it with `npm run audit:deps` or `dev/run test audit` (not part of `all`, because it needs the
  registry). CI: the Media manager workflow's static job, step "Dependency audit (high and critical
  advisories)". `ci.yml` is unchanged.

## 4. Plugin version and changelog

- `WPU_VERSION` and the header `Version:` are `1.0.0-dev.8` (6e79b73); `WPU_API` stays 1.2 (above).
- `plugin/CHANGELOG.md` "Unreleased" gained H2's seven lines and one for the `/usage` change.
- `dev/run test version-bump`: "Plugin added at version 1.0.0-dev.8." (the default base, against `master`);
  with `--base 5208324`: "WPU_VERSION bumped: 1.0.0-dev.7 -> 1.0.0-dev.8." Both pass.

## 5. Independent review findings, fixed

| # | Finding | Fix |
|---|---|---|
| 1 | The download fix trusted whatever host an item's URL named, so a first hop to a private address went unchecked (an Author registering media by URL, `upload_url_path`, a `wp_get_attachment_url` filter) | Trusted only on WP_URL's own host and port and on `DOWNLOAD_PRIVATE_HOSTS` (new, optional: `host` for ports 80 and 443, or `host:port`; an invalid entry stops startup). Every other hop, the first included, must reach public addresses only: IP addresses checked before the request, names when they resolve |
| 2 | Keep-alive sockets skip the lookup | `fileAxios` has its own `http`/`https` agents without keep-alive; follow-redirects picks `agents[scheme]` per hop, so http → https gets the https agent (read in its source) |
| 3 | `HTTP(S)_PROXY` swapped the checked host for the proxy | `proxy: false`; the comment says downloads ignore the proxy |
| 4 | `lookup` returned only the first address | Returns every checked address |
| 5 | The spec couldn't prove the IP-literal check and would have contacted the metadata address on a regression | The test server listens on `::` (both stacks); the private redirect goes to `127.0.0.2`, which it answers; nothing contacts 169.254.169.254; the spec checks no `/secret` was served |
| 6 | The delete confirm showed an empty list and "and 1 more" when every use was unreadable | `UsageInput.unreadable`; "Used in N places you can't view." with no list, or "and N places you can't view" after listed ones; "and N more" counts only listed places. Also fixed: an untitled single item's title read "Delete 1 items permanently?" |
| 7 | The mock fake hid only others' private posts | As core's `read_post`: published, or the viewer may edit it |
| 8 | Missing blocklist ranges | `::/96` (IPv4-compatible), `64:ff9b::/96`, `2002::/16`, `fec0::/10`, `198.18.0.0/15`, `192.0.0.0/24`, with table rows |

Tests: download specs "fetches nothing from a private address that is neither WordPress's host nor allowed",
"fetches from WordPress's own host and port, but follows no redirect from there into a private network",
"reaches the private hosts DOWNLOAD_PRIVATE_HOSTS allows, on their ports", "opens a new connection for every hop
and ignores HTTP(S)_PROXY", 24 address rows; env specs for `DOWNLOAD_PRIVATE_HOSTS`; trash `model.spec.ts`
"counts places the user can't view apart from the listed ones and "more"" and `confirm.browser.spec.tsx` "says
where it is used only as places the user can't view, with no empty list"; the usage panel spec now covers
another user's draft. Mutation checks: dropping the first-hop check, the redirect check or the lookup check
each fails two download specs.

**One behaviour noted, not changed:** through axios, a name that resolves to `::1` and `127.0.0.1` connected
only to `::1` in a probe, even with every address returned (plain `http.get` fell back to IPv4). The specs
listen on both stacks; the fallback isn't relied on.

**For the upgrade notes:** `DOWNLOAD_PRIVATE_HOSTS` is new. A site whose file URLs are on a private address
under another host or port than `WP_URL` (split DNS, a LAN file server, an internal offload host) must list it,
or downloads answer 502. Downloads no longer use `HTTP(S)_PROXY`.

## 6. Flakes found and fixed

The first targeted client run, and one of three reproduction runs of the same suite, each failed one browser
test that passed on its own. Both are load-sensitive tests, unrelated to batch 1's changes; fixed in 93a4093.

| Test | Cause | Fix |
|---|---|---|
| `detail.browser.spec.tsx` "stops at both ends with a nudge and an announcement" (`expected undefined to be '-1'`) | The stage clears `data-nudge` when its 260 ms animation ends. The test read it only after waiting for the announcement, which under load took longer | Wait for the nudge right after the key, before anything else (`waitFor`'s mutation observer sees the attribute as it is set) |
| `deleteMenu.browser.spec.tsx` "Trash off: Delete permanently… (Shift+Del) …", the file's first test | The selection bar's actions are a lazy chunk (`SelectionActions`), which Vitest transforms on first use; `barDelete()` waited for it with `findBy`'s default 1 s. The failed run took 1858 ms: render plus that second | The same 5 s wait and comment as `detail.browser.spec.tsx`'s `stage()`, also for the lazy inspector in `inspectorDelete()` |

Checked under CPU load (16–24 busy loops): `detail.browser.spec.tsx` 3 of 3 and `deleteMenu.browser.spec.tsx`
2 of 2 file runs passed after the fix (the first failure's log wasn't kept, so the delete-menu cause rests on
its timing and the code path). Other specs wait for the lazy selection bar with the default timeout
(`grid/toolbar`, `inspector/editDetails`, `core/keymap/tooltips`); they are the carried-over "lazy-chunk
waits" item, which H5 owns.

## 7. Gate

### Final gate

Run once at the end, at 34f3063, over everything (merges, CRs, D103–D106, the review fixes).

| Step | Result | Wall |
|---|---|---|
| `npm ci` | ok; "found 0 vulnerabilities" | 5 s |
| `dev/run test all` | all 9 suites passed: lint 2 s, typecheck 3 s, unit 74 s (server 793, client 1823 tests), plugin-static 18 s, plugin-contract 308 s (plugin 261, oldest 261, mu-plugin 159 tests, no failures), server-live 30 s (56 tests, the new live parent check included), e2e-mock 133 s (135 passed), e2e-live 233 s (42 passed, 1 skipped as before) | 423 s |
| `npm run budget -w client` | within budget (§8) | < 1 s |
| ci.yml host steps: `npm run check`, `typecheck -w client`, `build`, `typecheck -w server`, `test -w server` | all ok; server 793 tests | 7 s |
| ci.yml Docker steps: `docker build` of the worktree, run with ci.yml's env | `/healthz` 200, `/` 200, `/api/status` 401 without `WWW-Authenticate`, login 200, then `/api/status` 200 | 7 s |
| `dev/run test audit` | 0 advisories; passes | 3 s |
| `dev/run test version-bump --base 5208324` | passes (1.0.0-dev.7 → 1.0.0-dev.8; no plugin change since) | 2 s |
| `dev/run down` | done, volumes kept | — |

No perf tier: nothing performance-relevant changed since the first gate's run (the mock's readability rule,
the inspector and delete-confirm rendering, the download route).

Targeted runs while working: server unit and the download, upload, env and normaliser specs; client usage,
inspector and trash browser specs and the whole client suite; `server-live` `wordpress.live.spec.ts`; mutation
checks of the three download checks; the audit script against today's lockfile, the old one, an exceptions
file and an unreachable registry.

### First gate

Run at 93a4093, before D105, D106 and the review fixes.

| Step | Result | Wall |
|---|---|---|
| `npm ci` | ok, lockfile unchanged | 4 s |
| `dev/run test all` | all 9 suites passed: lint 1 s, typecheck 4 s, unit 73 s (server 778, client 1820 tests), plugin-static 18 s, plugin-contract 328 s (plugin 261, oldest 261, mu-plugin 159 tests, no failures), server-live 31 s (55 tests), e2e-mock 138 s (135 passed), e2e-live 258 s (42 passed, 1 skipped as before) | 442 s |
| `npm run budget -w client` | within budget (below) | < 1 s |
| ci.yml host steps: `npm run check`, `typecheck -w client`, `build`, `typecheck -w server`, `test -w server` | all ok; server 36 files, 778 tests | 7 s |
| ci.yml Docker steps: `docker build` of the worktree, run with ci.yml's env | `/healthz` 200, `/` 200, `/api/status` 401 without `WWW-Authenticate`, login 200, then `/api/status` 200 | 3 s (cached layers) |
| `dev/run test version-bump` | passes (§4) | 3 s |
| `dev/run test perf-tier` | passed with budgets enforced: client timing; a1-perf (select all then M: 0 tasks over 50 ms in 5 of 5; app switches at most 1 over 50 ms, max 65 ms); heavy upload; perf at 50k (facets four filters p95 167.3 ms of 300, collection one folder p95 36.6 ms; unbudgeted search + filters p95 305.4 ms) | 405 s |
| `dev/run down` | done, volumes kept | — |

Targeted runs while working: server unit, client `--changed`, `plugin-static`, and the `usage` and `security`
contract files on the plugin install (40 passed, 3 min including the stack).

## 8. Bundle

| | `5208324` | H1 alone | `mm/m5-int` |
|---|---|---|---|
| Entry chunk (gzip) | 69.71 kB | 69.83 kB | 69.83 kB (budget 74.10) |
| Initial media manager (gzip) | 160.82 kB, 29 files | 167.41 kB, 47 files | 167.38 kB, 47 files (45 JS, 2 CSS; budget 200) |

The growth is H1's: with the old page gone, Rollup splits the Mantine modules both views shared by which
media-manager chunks use them, so 18 more small files gzip less well (H1 handoff, "Bundle"). Left for H5,
which measures first tiles and the request count.

## 9. Open items

For the owner:

1. **The featured-image warning counts only readable posts.** An item that is the featured image of a post
   the user can't read gets no "Featured image of N posts" line for it; the row "Used in N places you can't
   view" still says it is used.
2. **Plugin builds before 1.0.0-dev.8** keep showing "Private post" usage rows (the server reads their missing
   `unreadable` as 0). Only dev installs have them.
3. **Undo of a detach from an unreadable post** sends that post's id back (from the `PATCH` answer), as Undo
   must; the id never reaches the UI.
4. **The audit needs the npm registry** in the static job: an outage fails the job with "did not run" until it
   passes on a rerun.

Carried forward: H1's notes for H6 (`CLAUDE.md`, upgrade notes, now with `DOWNLOAD_PRIVATE_HOSTS` and the
ignored proxy) and H7 (names), H2's P8, the lazy-chunk waits for H5.

## 10. What to check on the iPad

- H1's list (root opens the library, `?view=library` bookmark, login/logout/upload, fonts).
- H2: nothing visible; a quick smoke of edit, undo, restore, replace and download of one image.
- D103: as an Author, an item used in another user's draft or private post shows "Used in 1 place you can't
  view" with a lock icon in the Usage tab, and nothing about that post.
- D105: an Author's own item attached to another user's draft says "A post you can't view" in Info and
  "Attached to a post you can't view" in Usage; Detach, then Undo, puts it back.
- Review fix 6: Delete permanently on that item says "Used in N places you can't view." with no empty list.
- Download one image from the real site (the download checks changed).

## 11. Commits on `mm/m5-int`

- 0a9d141 chore: merge mm/h1 (remove the old upload page)
- 7ebba53 chore: merge mm/h2 (plugin security review)
- 81498b5 fix(server): follow no file-download redirect into a private network
- 3056cfe docs: uninstall and image-error wording after the plugin hardening
- b3b9200 chore: drop comments about the removed upload page
- 052585e refactor: remove unused barrel files in the client core
- 4c464e7 feat: show only a count of the places in posts the user can't read
- 6e79b73 chore(plugin): 1.0.0-dev.8
- b9f494f docs: record D103 and D104 (M5 integration)
- 93a4093 test: check the end nudge before it fades, and wait for lazy chunks in the Delete menu spec
- ff90a2c docs: M5 batch 1 integration note
- 78527e3 feat: say only that an item is attached to a post the user can't read
- 16f360d fix(deps): update follow-redirects, multer, qs, body-parser and shell-quote past their advisories
- 0a5b09c ci: fail on high or critical npm advisories, with reviewed time-limited exceptions
- d248f24 fix(server): let downloads reach private addresses only on trusted hosts, without keep-alive or proxy
- 5a3d060 fix: the delete confirm names places the user can't view instead of an empty list
- 5453d65 test: the mock library hides others' unpublished posts as core's read_post does
- 34f3063 docs: record D105 and D106 (M5 integration)
- e71f395 docs: M5 integration note for D105, D106 and the review fixes

# M5 batch 2 integration (H4, H3)

Batch 2 of M5: [H4](H4-handoff.md) made the accessibility pass, [H3](H3-handoff.md) ran the live matrix and closed
the live-verification list. Integrated on `mm/m5-int2`, branched from `mm/m5-int` at `e71f395` (batch 1, draft
PR #51). Not pushed.

## B1. Merges

| Order | Branch (head) | Conflicts |
|---|---|---|
| 1 | `mm/h4` (d011334) | none |
| 2 | `mm/h3` (85a82bb) | none |

**Accessible names.** H4's changes (the wordmark is the `h1` "Media", the folder column's title the `h2` "Folders",
the login and connection screens inside `main`) and H3's dependencies (H3 handoff §9) agree: H3's support files use
roles and names (`complementary "Folders"`, `tree "Folders"`, `grid "Media"`, dialog headings), none of the text or
`span` selectors H4 replaced. `b4-system.ts`'s `screenTitle()` (the page's one `h1`) is only used on system screens,
where the library isn't rendered. H4's edit to `e2e/support/b6-responsive.ts` (read the wordmark as the heading,
its 1 px box below 1200 px) is used only by the mock responsive spec. H3's six live files ran against the merged
markup first: 12 of 13 passed; the 13th was the per-user switch test, already edited for the CR below.

## B2. Change requests

| CR | Commit | What |
|---|---|---|
| H3 CR-1 | d091f75 | `toastFolderError` refetches the active rev query (`cancelRefetch: false`) after a `wpu_filebird_per_user` or `wpu_filebird_inactive` refusal, H3's exact diff. **Test:** `failures.browser.spec.tsx` "a create refused for per-user mode turns the column read-only at once, without waiting for the next poll" (the fake switches to per-user and moves its rev on; the notice must show without a focus or 15 s poll). **Proven to fail without the fix.** |
| H3 CR-1, live | d091f75 | `folders-per-user.spec.ts` "refuses a new folder…" no longer calls `pollRevNow`: H3's handoff says it was there only for this. It now asserts the refusal made the app poll (a held `/rev` request exists) and releases it; the notice must follow within 5 s. **Without the client fix it fails** (no held poll). The release order changed too: the held routes are continued first, then unrouted. `page.unroute` already lets a pending held route through, so continuing it afterwards threw "Route is already handled!" — H3's old order only worked because nothing was held then. 4 of 4 with `--repeat-each=4` |
| H4 CR-1 | dcee326 | `emptyTrashNow()` reads the summary with `fetchQuery` (H4's diff). **Test:** `trashView.browser.spec.tsx` "Empty trash right after a permanent delete counts only what is left": the summary's refetch after the delete is held (an MSW handler awaiting a promise), Empty trash is chosen, then the refetch is released; the confirm must say "Delete the 1 item in the Trash permanently?". **Proven to fail without the fix** (it said "all 2"). Without holding the refetch the test passed either way, which is why the bug needed the keyboard-only e2e's timing to show |

## B3. Owner decisions (M5 accessibility)

Recorded in plan §0 and HANDOFF §4 (9bc68e1); H4's conformance table (H4 handoff §10) updated: 2.1.1, 2.2.1, 2.5.7
and 2.5.8 now Pass, 2.1.4 an accepted exception, 2.4.3 notes D110; §11 records which question each decision answers.

### D107: single-key shortcuts stay for 1.0

No code change. WCAG 2.1.4 is an accepted exception in the conformance table.

### D108: drag-free alternatives (0a9affd)

| Action | Change | Tests |
|---|---|---|
| Folder order | "Move up" and "Move down" in the folder menu (right-click and the ContextMenu key open the same menu), after Move to…. `siblingStep()` in `folders/model.ts` gives the `{ parent, position }` one place up or down; `moveFolderStep()` runs it through `moveFolderTo`, the drag's path, so the toast and Undo are the drag's ("Moved "…" up"). Off, with the reason under the label (the detail More menu's pattern), at either end ("Already at the top", "Already at the bottom") and while Pro sorts by name ("Folders are sorted by name") | unit `model.spec.ts` "siblingStep…"; browser `operations.browser.spec.tsx` "moves a folder one place among its siblings, with Undo, keeping focus on it", "is off at either end, saying why, and while folders are sorted by name", "works from the keyboard: the ContextMenu key, arrows and Enter"; keyboard-only e2e folders flow (Move up on Brand's last child, `aria-posinset` 3 → 2) |
| Column width | "Column width: narrow / default / wide" (220, 280, 400 px) as radio items in Folder options, through `setFolderWidth`, so they persist exactly like a dragged width; the matching one is checked, none after a drag to another width. Hidden below 900 px, where the column is a drawer. The resizer is unchanged | browser `column.browser.spec.tsx` "sets its width from Folder options, remembered like a dragged width"; keyboard-only e2e "the folder column's width from Folder options" |
| Crop position | X and Y fields ("Crop left edge in pixels", "Crop top edge in pixels") in a row under W × H, aligned with them. `setCropPosition()` keeps the size and clamps the box inside the picture, recorded for Undo. The shared `NumberField` gained `min` (0 here, 1 for sizes) and ignores an emptied field (before, an empty W read as 0 and was dropped by the ≥ 1 check; with `min` 0 it would have applied) | unit `session.spec.ts` "moves the crop to a typed position…"; browser `editor.browser.spec.tsx` "moves the crop to a typed X and Y, inside the picture, and Esc drops the draft"; keyboard-only e2e editor flow (X by keys, Esc back to the crop box) |

### D109: Undo outlives its toast (1922674)

- **Registry** (`core/ui/undoRegistry.ts`): `close(key)` keeps the entry if it is the newest, else drops it; `push`
  drops a kept (closed) entry first, so the next undoable change replaces it. Each entry carries its `done`
  message (the separate map in `toast.tsx` is gone). `clear()` runs on logout (`onSessionReset`) and, in the
  browser test setup, after every test: the kept entry would otherwise reach the next test.
- **Timer:** Mantine 9 pauses a toast on hover but on focus only in its stacked layout. The toast backend passes
  `onFocusCapture` / `onBlurCapture` to the notification and switches its `autoClose` off while focus is inside,
  back on when focus leaves the toast.
- **Palette:** `undo.last` is listed as "Undo: <the toast's message>" (`lastUndoLabel()`), "Undo the last change"
  when the message wasn't text. The `?` sheet keeps the generic label.
- **Keys:** unchanged binding (Ctrl/Cmd+Z, `event.key` `z`); the US/DK matrix gained Cmd+Z, and a text-field case
  confirms Ctrl+Z is left to the field.
- **Tests:** `undo.spec.ts` (registry "keeps the newest entry after its toast closes, until the next one";
  toast "the newest change stays undoable after its toast closes, until the next undoable change", replacing "a
  toast that closed can no longer be undone"), `toast.browser.spec.tsx` "pauses while it has focus…" and "pauses
  while it is hovered" (the real mouse is moved off the toast first: one that appears under the resting pointer
  counts as hovered, which made the first version pass or fail by position; mutation-checked: without the focus
  handler the focus test fails), `commandUi.browser.spec.tsx` "Undo after its toast has closed" › "Ctrl+Z still
  reverts the last change" and "the palette names it and reverts it" (a real move, its toast dismissed),
  `runtime.browser.spec.tsx` (availability after close), `sources.spec.ts`, `keymap.spec.ts`.

### D110: Esc out of an inspector field (febe0d1)

- `returnFocusToCenter()` moved from the folder feature to `core/ui/focusCenter.ts` and gained the editor case:
  the crop box while the editor is open, else the detail stage, else the grid's focused tile, else the grid.
- The keymap's Esc-blur returns focus there when the field was inside the inspector (`data-mm-inspector` on the
  aside); `MetaField` and the batch panel, which handle Esc themselves, call it after leaving. The first Esc on
  unsaved text still reverts and stays (read "after any revert it already does" as keeping that step); the
  `detailMode` prop that only served the old Esc went.
- Under the inspector sheet below 900 px the centre is under the scrim (inert), so the field is only left.
- **Tests:** new `features/inspector/fieldEscape.browser.spec.tsx` (grid tile after a revert, the batch panel,
  detail stage); the editor X/Y spec and the keyboard-only editor step check the crop box. Mutation-checked:
  with the helper a no-op all four fail.

## B4. Gate

Run once at the end, at 5678d9e, after a first full run found the stale menu count below.

| Step | Result | Wall |
|---|---|---|
| `npm ci` | ok, 0 vulnerabilities | 5 s |
| `dev/run test all` | all 9 suites passed: lint 1 s, typecheck 3 s, plugin-static 17 s, unit 83 s (server 796, client 1847 tests), plugin-contract 318 s (plugin 240 s, oldest 275 s, mu-plugin 168 s, all passed), server-live 30 s (58 tests), e2e-mock 178 s (178 passed), e2e-live 223 s (36 passed, 1 skipped as before; shards 135, 140 and 122 s) | 442 s |
| `npm run budget -w client` | within budget (B5) | < 1 s |
| ci.yml host steps: `npm run check`, `typecheck -w client`, `build`, `typecheck -w server`, `test -w server` | all ok; server 796 tests | 7 s |
| ci.yml Docker steps: `docker build` of the worktree, run with ci.yml's env | `/healthz` 200, `/` 200, `/api/status` 401 without `WWW-Authenticate`, login 200, then `/api/status` 200 | 7 s |
| `dev/run down` | done, volumes kept | — |

No perf tier: nothing in the grid, the collection, the Move dialog or the upload pipeline changed. No plugin
change, so no `WPU_VERSION` bump or `version-bump` run (still `1.0.0-dev.8`).

**The first full run** (at 9bc68e1, 471 s) failed one test twice, in e2e-mock and e2e-live: `e2e/support/folders.ts`
counted 4 items in the folder menu, which now has 6. Fixed in 5678d9e; `a3-folders` passed in both projects
before the final run. Everything else passed.

**Targeted runs while working:** H3's six live files after the merges; the per-user live file with `--repeat-each`
(3 runs failing as above, then 4 of 4); the per-user switch without the client fix (fails); the whole client suite
twice; H4's five mock files with the new keyboard steps (43 passed); `a3-folders` mock and live.

**Test-runner note, not a test failure:** in about 30 targeted `vitest --project browser` runs today, 7 failed to
start a spec file ("The iframe … did not become ready within 60000ms"), then the same files ran fine. It hit
`trashView`, `operations`, `commandUi` and `toast` specs, alone and in pairs, with and without dev stacks running;
the network-namespace isolation was active (its probe passes here), and Vite's dependency log showed no
re-optimisation in the runs I traced. I couldn't reproduce it on demand, so its cause is open. H4 saw the same
("failed to import test/setup/browser.ts right after a file edit"). The full client runs (the gate's included)
never hit it. For H5 (test infrastructure).

## B5. Bundle

| | `mm/m5-int` | `mm/h4` | `mm/m5-int2` |
|---|---|---|---|
| Entry chunk (gzip) | 69.83 kB | 69.83 kB | 69.85 kB (budget 74.10) |
| Initial media manager (gzip) | 167.38 kB | 167.53 kB | 167.85 kB (budget 200) |

The +0.32 kB over H4 is the toast, undo and Esc changes in core (initial); the folder and editor changes are
lazy.

## B6. For the owner

1. **Undo after the toast** reverts the newest change only. Two quick changes, then both toasts close: Ctrl+Z
   undoes the second; the first's Undo went with its toast. A logout forgets it.
2. **"Undo: …" in the palette** repeats the toast's message ("Undo: Moved 1 item to "Press kit""), which reads
   a little odd in the past tense but says exactly which change.
3. **The width presets** are 220, 280 and 400 px; the maximum drag width stays 480.
4. **Move up / Move down are disabled, not hidden,** while Pro sorts folders by name, with the reason under the
   label (H4 suggested hiding them).
5. **Esc in an inspector field** keeps its two steps when there is unsaved text: revert, then leave.
6. Carried forward: the browser runner's start-up failures (B4) for H5; H3's per-file live durations for H5's
   shard balancing (H3 handoff §6); H4's open question 6 needs nothing.

## B7. What to check on the iPad

- **VoiceOver script:** H4's handoff §9, `docs/media-manager/tracks/H4-handoff.md` (33 steps, iPad Pro with the
  Magic Keyboard and touch). The folder menu in steps 19–20 now also lists Move up and Move down; Move to… is still the third item.
- H4's list (§8): Tab rings everywhere and nothing hidden under the tray or toasts, focus after each dialog,
  Tab out of the upload tray, a field scrolling above a toast.
- **Move up / Move down:** right-click (two-finger click on the trackpad) a folder; Move up reorders it with an
  Undo toast; on the first and last folder the item is dimmed with "Already at the top/bottom" under it.
- **Column width:** Folder options (⋯) › Column width: narrow / default / wide; reload, the width stays; dragging
  the resizer still works.
- **Crop X and Y:** Edit image, type X and Y under W × H; the box moves and stays inside the picture; Esc in a
  field drops the typing and puts the keyboard on the crop box.
- **Undo:** move an item, let the toast close (or dismiss it), then Cmd+Z, or Cmd+K and type "undo"; Tab onto a
  toast's Undo button and wait: the toast stays.
- **Esc in a field:** Tab into Title, Esc: the ring is back on the tile. In detail: on the stage.
- H3: nothing visible; optionally the variants on the local test stack (H3 handoff §12).

## B8. Commits on `mm/m5-int2`

- f5670ff chore: merge mm/h4 (accessibility pass)
- 16ec7b8 chore: merge mm/h3 (live matrix and live verification)
- d091f75 fix(folders): poll the rev at once after a refusal for FileBird's setup
- dcee326 fix(trash): Empty trash counts what is left after a delete or restore
- febe0d1 feat(inspector): Esc out of a field gives the keyboard back to the grid's tile or the stage
- 1922674 feat: the last change stays undoable after its toast closes, and a focused toast waits
- 0a9affd feat: reorder folders, set the column width and place the crop without dragging
- 9bc68e1 docs: record D107-D110 (M5 accessibility) and update the WCAG conformance table
- 5678d9e test: the folder menu flow counts Move up and Move down
- 16f1188 docs: M5 batch 2 integration note

## B9. Independent review fixes

An independent review of the batch 2 commits (merges excluded) found seven issues; all are fixed on
`mm/m5-int2`. Plan §0's D108 and D109 rows now describe the result.

| # | Finding | Fix | Tests |
|---|---|---|---|
| 1 | **The kept Undo could write over later edits**: a batch edit's toast closes, the user refines a few of those items in single-item fields (not undoable, so the kept Undo stays), Ctrl+Z puts the batch's old values back over the refinements. The batch, attach/detach, folder rename and item-move undos wrote captured values without looking | a7e7a0a. **(a) Retire:** every undoable toast names its targets (`undo.targets`: item ids, folder ids). `applyRev` now tells listeners about each change (`subscribeLibraryChanges`); a kept (closed-toast) Undo is retired by any of our own writes that touch its targets (`changeTouches`: item meta and attach, folder assign, delete, restore, image; a folder-tree write by folder id, which `folder-tree` changes now carry; a folder delete or empty Trash conservatively), and by someone else's change once the refetch it triggered shows different values for its targets (`targetsFingerprint` before and after). Undos whose toast is still on screen behave as before. **(b) Compare and skip:** before writing, the batch meta, single and batch attach, item-move, folder rename and folder move undos read the current values past the cache (`readCurrentItems`, `readCurrentFolderTree`) and leave alone what no longer holds what the change left; a partial undo says "Undid 2 of 3 items; 1 was changed since", one that can do nothing says "Couldn't undo: it was changed since" (or "… “People” was changed since"). The batch undo records each item's after-values from the batch response. An undo may resolve with a report the toast shows instead of its `done` message. The editor's undo already checks `modifiedAt`; restoring from the Trash writes nothing captured | `batch.browser.spec.tsx` "a later save to one of the items retires the Undo kept after its toast closed" (the review's scenario) and "Undo leaves an item changed since alone, and counts it"; `usage.browser.spec.tsx` "leaves an item attached elsewhere since alone, and says so"; `failures.browser.spec.tsx` "leaves a folder renamed since as it is, and says so", and "leaves an item moved again since where it is, and says so" (replaces "puts items back in the folder they had before that move", which asserted the overwrite); `commandUi.browser.spec.tsx` "is retired when someone else moves that item, once the app sees it"; unit `undoTargets.spec.ts`. Mutation-checked: with the retire or the compare switched off, each of these fails |
| 2 | The live per-user switch test passed whenever any `/rev` request was held, the regular 15 s poll included | 42ded64. Until the user acts, the held route answers polls with the rev from before the switch, so none is left waiting; from Enter on they are held, and one must arrive within 1 s of the refusal. **Fails with the client fix reverted** (3 of 3); 5 of 5 with it. A regular poll landing in that second could still pass it; the browser spec in `failures.browser.spec.tsx` is the deterministic proof |
| 3 | Disabled Move up/down items were skipped by the arrow keys, so their reasons were never heard | 3ec45f8. `core/ui/ReasonMenuItem.tsx`: an item that is off keeps its place in the arrow-key order (no Mantine `disabled`), has `aria-disabled`, does nothing on click or Enter and keeps the menu open, and its reason is its description (`aria-describedby` to the visible text, which is `aria-hidden` so the name stays "Move up"). Used by the folder menu and the detail More menu's items with a reason (a not-built command stays plainly disabled) | `operations.browser.spec.tsx` "reaches an item that is off with the arrow keys, which says why" and "is off at either end and while folders are sorted by name, saying why, and a click does nothing" |
| 4 | Typed crop X/Y did nothing while the crop spanned that axis (the editor's initial state) | 5aa73ff. X is off while the crop is the picture's full width, Y while it is the full height, each with "Full width" / "Full height" as its description | `editor.browser.spec.tsx` crop X/Y test, extended; keyboard-only editor step (Y off after a width-only resize) |
| 5 | WCAG 2.5.3: the visible W, H, X and Y were not in the fields' names | 5aa73ff. All six editor number fields are named after their visible letter first ("W, crop width in pixels", "X, crop left edge in pixels", "W, output width in pixels"…); specs and e2e updated. H4's conformance row for 2.5.3 now says axe only checks text inside a control and records this fix | as above |
| 6 | Move up/down while the folder search filters the tree could pass a hidden sibling | Checked first: opening the folder menu already clears the folder search (`openContextMenu` → `revealRow`), so the whole tree is in view whenever the items can run. No refusal added (it could never show); the reason is a comment on `folderStepRefusal` | `operations.browser.spec.tsx` "never moves past a folder the search hid: the menu shows the whole tree" (search "blog" hides Brand; the menu clears it; Move up passes Brand in view) |
| 7 | An ArrowDown loop in a spec could hang | 3ec45f8. `arrowTo()` presses at most once per item, then fails with "the arrow keys never reached …" | — |

**Flakes found and fixed while doing this.**

- `batch.browser.spec.tsx` "a later save … retires the Undo" failed once in a full client run: it checked
  `canUndo()` once the fake server held the new caption, before the app had the PATCH's answer and ran
  `applyRev`. It now waits for `canUndo()` to turn false (77be43a). Then 3 loaded runs (12 busy loops, load
  12–16) of the six undo and menu spec files, 290 tests, passed.
- `keyboard-only.spec.ts` upload flow failed once in the first gate run: focus was on a tile instead of the
  body after Tab left the page. Cause: the retried upload joined the grid after the "uploaded" announcement,
  and a new grid layout gives focus that is on the body back to the focused tile (`GridView`'s
  `restoreFocusRef`). The test now waits for the upload's tile before leaving the page (a96a49e); 6 of 6, then 8
  of 8 under load (load 10–12).

**The browser runner's start-up failures (B4)** happened 5 more times in about 25 targeted runs, including a
file run twice in a row unchanged (fine, failed, fine), so it isn't tied to editing a file; the output has
nothing beyond the 60 s timeout. Still open, for H5.

### Final gate (at a96a49e)

| Step | Result | Wall |
|---|---|---|
| `npm ci` | ok, 0 vulnerabilities | 5 s |
| `dev/run test all` | all 9 suites passed: lint 2 s, typecheck 5 s, plugin-static 27 s, unit 124 s (server 796, client 1857 tests), plugin-contract 328 s, server-live 30 s (58), e2e-mock 186 s (178 passed), e2e-live 224 s (36 passed, 1 skipped as before) | 495 s |
| `npm run budget -w client` | entry 69.91 kB (74.10), initial media manager 169.56 kB (200) | < 1 s |
| ci.yml host steps | ok; server 796 tests | 7 s |
| ci.yml Docker steps | `/healthz` 200, `/` 200, `/api/status` 401 without `WWW-Authenticate`, login 200, `/api/status` 200 | 16 s |
| `dev/run down` | done, volumes kept | — |

The first gate run of this round (at 77be43a, 451 s) failed only the keyboard-only upload flow above. No perf
tier: no grid, collection, Move dialog or upload change.

**Bundle:** initial media manager 167.85 → 169.56 kB. The Undo guard and the current-value reads live in core
(the toast and its registry are initial); within budget.

**For the owner, new:** an Undo now reads the current values first, so it costs one request more and can say
it did only part (or none) of its work; a kept Undo also disappears silently when its items change (the palette
then no longer offers it). Undoing an item move whose item was moved again since now leaves it where it is
(before, it was moved back regardless).

**Commits:**

- a7e7a0a fix: Undo never writes over a later change: a kept Undo retires on any write to its targets, and every Undo skips what changed since
- 42ded64 test: the per-user switch spec counts only rev polls made after the refusal
- 3ec45f8 fix: menu items that are off stay in the arrow-key order and give their reason as a description
- 5aa73ff fix(editor): field names start with their visible W, H, X or Y, and X and Y are off while the crop spans that way
- 77be43a test: wait for the app, not the server, before checking the kept Undo is retired
- a96a49e test: let the upload reach the grid before Tab leaves the page
- (this note, with the D108 and D109 rows)
