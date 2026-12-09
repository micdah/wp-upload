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
- (this update)
