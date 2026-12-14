# H6 handoff, phase 1: durable docs drafted

Track [H6](H6.md) of M5 ([M5.md](M5.md)), on `mm/h6`, branched from `16d1c90` (`feature/media-manager` with
batches 1 and 2). Not pushed. Phase 1 (drafting, beside H5) is done; phase 2 (after H7) is listed at the end.

## 1. The durable doc set

| File | What it covers |
|---|---|
| `README.md` | For operators: what the app is, requirements (WP 7.0 / PHP 8.1, the plugin, Editor or Author with an Application Password, FileBird Lite 6.5.9 optional with Pro detection-only, Visual Portfolio 3.11.0 optional), Docker and compose, the companion plugin (install from onboarding or as one file in `mu-plugins/`, how updates show, uninstall), the env table as `env.ts` reads it, downloads and `DOWNLOAD_PRIVATE_HOSTS`, exposing it publicly, sub-path deployment, scripted access, **upgrading from v1**, compatibility and limits, a pointer to the docs |
| `docs/architecture.md` | For maintainers: the three parts and the data flow; why the plugin exists (one ordered query, indexes, in-place edits, FileBird only through its functions); the library revision and caching; the collection and hydration; client-chunked bulk ops; jobs; the upload pipeline and why the upload token exists and never guesses; bundle and lazy loading with the 200 kB rule and its reason; client, server and plugin structure; the error mapping; the download-host rule; privacy of unreadable posts; plugin versioning and the update policy; the security model; a key trade-offs table. The vocabulary section waits for H7 |
| `docs/behaviour.md` | For maintainers of the UI: the collection, targets and URL state; selection and focus (and why clicks don't select); the keyboard map and the US + Danish layout rule (and the `Backspace` alias's reason); the dispatcher; Esc layering; Undo (outlives its toast, never writes over later changes); Delete, Trash and download; uploads, pending tiles and duplicates; the inspector and editor; folders and the drag-free alternatives; permissions and states; breakpoints; accessibility (from H4's conformance table, with the 2.1.4 exception); iPad specifics (no `user-select: none` and why, taps as mouse clicks, native pan and no trackpad pinch, the page never scrolls, debugging params) |
| `docs/development.md` | For contributors: running against the dev stack or a real site; the mock build and its URL params; the LAN HTTPS mock; `dev/run` (modes, isolation, seeds and the seed cache, variants and dev hooks, pinning, output); test layers; what is verified live and what can't be; tiers (`changed`, `all`, `perf-tier`); the performance budgets; timing-budget enforcement and why; test principles; `ci.yml` and `media-manager.yml` jobs; reproducing CI locally; the guards in `npm run check` and the dependency audit; releasing the app and the plugin |
| `docs/server-api.md`, `docs/plugin-api.md` | The two API references, cleaned (section 4 below) |
| `plugin/CHANGELOG.md` | A user-facing `## 1.0.0 (draft: the date is set at release)` section above "Unreleased". The build skips it (no date): `changelog.json` is `[]` as before. The preamble now points to `docs/architecture.md`; the "Unreleased" `-dev` history lost its process names (kept until phase 2 decides) |
| `CLAUDE.md` | Layout (server routes, client `media-manager/` areas, `shared/`, `plugin/`, `dev/`, `e2e/`, `scripts/`), the `ci.yml` commands and the test tiers, conventions (client tests, flakes, keyboard, iPad, plugin rules in a few lines each, pointing to `docs/behaviour.md`), the **no process references** rule (worded so the guard's own patterns don't match it), and the two existing sections unchanged. The stale "optional FileBird API" line is gone |
| `docs/screenshot.png` | The library from the mock build (Chromium, 1440 × 860 at deviceScaleFactor 2, light scheme): Blog and Events expanded in the folder tree, two tiles selected, the selection bar, the inspector editing both with Mixed values. Generated placeholder images only. Quantised to 256 colours with libimagequant (Pillow): 513 kB (the old one was 335 kB at 1×; unquantised it was 1.59 MB). The README's alt text describes it |

## 2. Upgrade notes (README, "Upgrading from v1")

1. The companion plugin is now required: setup screen until it is installed; uploads need it.
2. WordPress 7.0 and PHP 8.1 minimum; older sites stay on the last v1 image: pin the newest `v1.*` tag on
   the package page instead of `latest` (today `v1.0.32` among the local tags; the text names no number so
   it can't go stale).
3. A leftover `FILEBIRD_API_KEY` only logs one warning; remove it and the FileBird API key when convenient.
4. New `DOWNLOAD_PRIVATE_HOSTS` for files on a private address under another host or port than `WP_URL`
   (else 502); downloads ignore `HTTP(S)_PROXY`.
5. Reload tabs of the old page.
6. Old `?view=library` bookmarks open the library and the parameter is dropped.
7. Removed routes (from H1's handoff): `GET /api/media/check`, `POST /api/media`, `GET /api/media/jobs`,
   `DELETE /api/media/jobs/:id`, `GET /api/folders`, `POST /api/folders`, `GET /api/server-load` (404 now);
   `/api/status` keeps only `connected`, `user`, `reason`; `/healthz` and `/session` unchanged; the
   server-load display is gone. Removed env var: `FILEBIRD_API_KEY` only.

## 3. Markers for phase 2

| Marker | Where | Resolve with |
|---|---|---|
| `TODO(H7)` | `CLAUDE.md` "No process references" | The guard's script name and allowlist file |
| `TODO(H7)` | `docs/development.md` "Guards in `npm run check`" | The guard's path and how to run it alone |
| `TODO(H7)` | `docs/development.md` "Layers" | The renamed e2e spec files, by area |
| `TODO(H7)` | `docs/development.md` "Performance" | The 50k flow's new spec file, tag and env var (today `e2e/mock/a1-perf.spec.ts`, `@perf`, `WPU_PERF`) |
| `TODO(H7)` | `docs/architecture.md` "Server structure" | New names of `lib/wpUpload.ts` and `lib/uploadJobs.ts` (H1's naming note), and the structure block |
| `TODO(H7)` | `docs/architecture.md` "Vocabulary" | H7's vocabulary table |
| `TODO(release)` | `docs/development.md` "Releasing" | Confirm `#major` with the pinned `anothrNick/github-tag-action` 1.75.0 |

Also for phase 2 beyond the markers: `dev/run test changed` defaults to `--base feature/media-manager`
(development.md says `[--base <ref>]` only); the CLAUDE.md layout's `scripts/` line names the guard before it
exists; check every file path the docs name against H7's renames (`git grep` the docs for each old path in
H7's rename map).

## 4. The API references and the contracts

`docs/server-api.md` and `docs/plugin-api.md` are new files (commit `177fd31`), cleaned copies of
`docs/media-manager/contracts/*.md` at `16d1c90`; the contracts are untouched. Cleaning: no decision ids,
`§`, track, spike or plan references; headings without numbers; every cross-reference a link by heading;
code links from `docs/`; ownership columns replaced by the real classes (`CoreProvider`,
`EditStateProvider`, `UsageCountProvider`, the option owners); reasons in prose where an id carried one
(upload token, per-user refusals, Pro detection); stale text fixed against the code (no `?fbv=`, no `view`,
the plugin's own image pipeline, no `-dev.N` versions, no legacy routes, `links.view`,
`WPU_PLUGIN_BUNDLE_DIR`, the oldest-plugin rule, scaffold-era text).

**How to combine with the planned move.** The orchestrator's `git mv contracts/* docs/` would collide with
these files when `feature/media-manager` is merged into `mm/h6` (add/add). Either:

- **(recommended)** at the move, take the cleaned text: `git mv` the two contracts to `docs/`, then
  `git checkout mm/h6 -- docs/server-api.md docs/plugin-api.md` and port any contract change made since
  `16d1c90` (`git diff 16d1c90 -- docs/media-manager/contracts/`). H7 then points comments at the final
  headings, and history follows the rename; or
- move as planned, and I resolve the add/add in phase 2 by taking mine and porting the same diff.

**Old section → new heading**, for H7's comment rewrites (`server-api.md §7.15` → `docs/server-api.md`,
"Upload"):

| server-api.md | Heading | | plugin-api.md | Heading |
|---|---|---|---|---|
| §1 | Conventions | | §1, §1.1–§1.8 | General rules; Namespace and transport; Conventions; Capabilities; The plugin never answers 401; Per-item results; Time budgets; Read the revision first; FileBird |
| §2, §2.1–§2.3 | Errors; Envelope; Codes the server produces; Mapping upstream errors (`toLibraryError()`) | | §2, §2.1–§2.4 | Versioning; Two numbers; `features[]`; Additive-only policy; Compatibility checks and tests |
| §3, §3.1–§3.4 | Revision, caching and compression; The library revision; Server cache (LRU); HTTP caching (ETag/304); Compression | | §3, §3.1–§3.3 | `GET /info`; The identity (read first); Response 200 (`PluginInfo`); Response 403 (identifiable) |
| §4, §4.1, §4.2 | Limits and timeouts; Limits; Timeouts of the server's own WordPress calls | | §4 | Errors |
| §5 | Media kinds | | §5 | Routes |
| §6 | The collection query | | §5.1–§5.3 | `GET /rev`; `GET /collection`; `GET /facets` |
| §7 | Routes | | §5.4–§5.6 | `POST /media/batch`; `POST /media/trash`; `POST /media/delete` |
| §7.1–§7.4 | GET `bootstrap`; GET `rev`; GET `collection`; GET `facets` | | §5.7–§5.9 | `GET /trash`; `POST /trash/restore`; `POST /trash/empty` |
| §7.5–§7.8 | GET `items`; PATCH `items/:id`; POST `items/batch`; POST `items/delete` | | §5.10 | `GET /usage` and `POST /usage` |
| §7.9, §7.10 | GET `usage`; GET `posts` | | §5.11–§5.15 | `POST /media/{id}/edit`; `…/edit/undo`; `…/restore`; `…/regenerate`; `…/replace` |
| §7.11 | Folders (subsections GET/POST `folders`, PATCH/DELETE `folders/:id`, POST `folders/assign`) | | §5.16–§5.20 | `GET /folders`; `POST /folders`; `PATCH /folders/{id}`; `DELETE /folders/{id}`; `POST /folders/assign` |
| §7.12, §7.13 | Image operations; GET `jobs` | | §5.21, §5.22 | `POST /maintenance/step`; `GET /media/by-upload-token/{token}` |
| §7.14 | Trash (GET `trash`, POST `trash/restore`, POST `trash/empty`) | | §6 | The library revision (`wpu_rev`) |
| §7.15 | Upload (POST `upload`, GET `upload/jobs`, DELETE `upload/jobs/:id`, GET `upload/check`) | | §7, §7.1, §7.2 | The `wpu` field on `/wp/v2/media`; Shape (`WpuField`); The provider model |
| §7.16, §7.17 | GET `items/:id/download`; GET `plugin/download` | | §8, §8.1–§8.4 | Tables and options; `wpu_media_index` (`MediaIndex`); `wpu_usage` and `wpu_usage_sources` (`UsageIndex`); Edit backups; Options |
| §8, §8.1–§8.4 | DTO reference; `LibraryItem` (tile and full); `TrashItem`; `PostRef` and `UsageRef`; `FolderTree`, `Facets`, `Bootstrap`, `Job` | | §9, §9.1–§9.5 | Install modes, schema and deactivation; One file, two modes; Schema creation and upgrades; Deactivation and reactivation; Uninstall; Multisite |
| §9, §9.1–§9.4 | What the server does behind the routes; Module layout; Maintenance loop; Plugin version check; Guards | | §10, §10.1–§10.4 | FileBird integration; Rules; Detection (`/info.filebird`); Which FileBird code each mutation uses; Uploads into a folder |
| §10 | Route summary | | §11, §12 | Security; Route summary |

**Found while cleaning, not changed (for the owner or H7):**

- **Replace keeps the URL, `-scaled` images included.** The plan's "replacing a `-scaled` image that can't
  keep its URL: warn, then proceed" doesn't match the code: `Engine::replace_image` always keeps the file
  name and every replace returns `urlChanged: false` (`plugin/wp-upload-companion/src/Images/Engine.php`
  around lines 743–858); only restoring a wp-admin-edited image returns `urlChanged: true` (around 377–389).
  The reference now describes the code. **Settled by spike X3:** it superseded the plan's D20 row; the URL
  can always be kept, and `urlChanged` stays in the contract only as an escape hatch.
- The server's `POST usage` with `{ids}` (`server/src/routes/library/usage.ts:44`) isn't in server-api.md.
- plugin-api's provider-model signatures (`prime`, `value`) differ from `src/Field/Provider.php` (`keys()`,
  `value(): array`).
- `plugin-static` also lints the shipped files on PHP 7.4 (so the minimum check can explain itself on old
  sites); plugin-api says 8.1 and 8.4 (development.md has all three).

## 5. What to recheck after H5 merges

`docs/development.md` keeps CI and test details in few places; after H5, check:

- **"CI" job table:** the e2e-mock job's shards (matrix and names), the live job's shard count, any new job
  or step; `ci.md` and `test-speed.md` from H5 for the final commands and job names.
- **"Reproducing CI locally":** the shard env (`WPU_LIVE_SHARDS=2` today), any e2e-mock shard variable, the
  new memory cap on extra stacks and its override.
- **"Tiers":** the memory sentence (extra stacks 1.5 GB each) against H5's cap and its message;
  `WPU_LIVE_SHARDS` / `WPU_CONTRACT_PARALLEL`.
- **"Performance":** the budget table (first tiles is now measured; how and where), the "select all then M"
  line, and whether the perf tier's contents changed; H5's §9 numbers could go in as "last measured" only if
  they help a contributor (I'd leave numbers out: they go stale).
- **`docs/architecture.md` "Bundle and lazy loading"** (`TODO(H5)`): the budget definition if H5 makes a
  static import with one combined budget; the entry limit (74.10 kB today).
- **"Principles":** H5's readiness waits (the lazy-chunk item) match "wait for signals, not time".
- **CLAUDE.md "Commands":** unchanged unless H5 renames a `dev/run` suite.

## 6. Gate (phase 1)

Docs only; no code, test or package changed.

| Check | Result |
|---|---|
| `npm run check` | passes (Biome doesn't format Markdown here) |
| `node plugin/scripts/build.mjs` | `changelog.json` stays `[]`: the draft 1.0.0 section has no date, so the build skips it |
| Link check over README, CLAUDE.md, the changelog and `docs/*.md` (a throwaway script with GitHub anchor rules, outside the repo) | 198 links and anchors, 0 broken |
| Process-reference grep over the same files (ids, `§`, `CR-`, `M0`–`M5`, track ids, plan/track paths, wave/milestone/spike/handoff/orchestrator/checkpoint/feel review) | no hits except the `TODO(H7)` markers and "checkpoint" in "axe at each checkpoint" (ordinary English, not in H7's patterns) |
| Host, IP and mount-path grep | only `example.com`, the public package and plugin hosts, `0.0.0.0` and `127.0.0.1` as bind addresses, `/wp-upload/`, and API paths |

Not run: `dev/run test all` (nothing it covers changed). No `final-reviewer` yet: it runs on the whole branch
at the end of phase 2, after the deletion.

**Bundle:** unchanged (no client change). **Grants used:** none yet (all three are phase 2).

## 7. What to check on the iPad

Nothing visible changed in the app. Optionally read the README and `docs/behaviour.md` on GitHub once pushed,
and look at the screenshot.

## 8. Open questions

1. **The `-dev` history in `plugin/CHANGELOG.md`:** I'd drop it at the 1.0.0 cut (git keeps it; the build
   skips it anyway, and nobody outside installed a `-dev` build). Phase 2 does that unless the owner wants it
   kept under "Unreleased".
2. **Screenshot size:** 513 kB at 2× after quantising. A 1× copy would be about 150 kB but look soft on
   high-density screens; I kept 2× as briefed.
3. ~~The replace / `-scaled` mismatch~~: settled by spike X3 (section 4).
4. **README's FileBird link** now points to wordpress.org (the plugin's page) instead of FileBird's GitBook.

## 9. Phase 2 (after H7 merges)

`git merge feature/media-manager`; resolve the API references (section 4); resolve every marker (section 3)
and H7's renames across the docs; the 1.0.0 cut under the grants (`Version:`/`WPU_VERSION`, dated changelog
section, `-dev` history decision, `npm run build -w plugin`, `dev/run test version-bump`, the contract on all
three installs); confirm `#major` with the pinned tag action and write the v2.0.0 release notes here; delete
`docs/media-manager/`, the guard's skip line and the Biome exclusion; then the full gate, the link check, the
host grep and `final-reviewer`.

## 10. ADRs (D111)

Added after the first hand-back, at the owner's request: `docs/adr/` with a README (the docs say what and
link to ADRs for why; the coherence rule; numbering; an index) and 22 ADRs in yt-dl's format with an explicit
`## Alternatives considered`, each with `Status: Accepted`, as a snapshot at 1.0. D111 is recorded in plan §0
and HANDOFF §4.

| # | Title |
|---|---|
| 0001 | A required companion plugin does all SQL |
| 0002 | A thin, stateless server without a database |
| 0003 | One library revision for caching and change detection |
| 0004 | The client holds the whole ordered collection and hydrates what's visible |
| 0005 | Long operations are server jobs; bulk operations are chunked by the client |
| 0006 | Uploads go through the server and are recovered exactly, never guessed |
| 0007 | Image edits happen in place and keep the id and URL |
| 0008 | FileBird is optional and never modified |
| 0009 | Where-used index scope and conservative counting |
| 0010 | Plugin packaging, versioning and compatibility |
| 0011 | WordPress decides permissions; unreadable posts are only counted |
| 0012 | Server security posture |
| 0013 | Client architecture and state ownership |
| 0014 | Initial bundle budget and lazy loading |
| 0015 | Focus and selection are separate; clicks focus, modifiers select |
| 0016 | Delete means Trash; permanent delete is explicit |
| 0017 | Undo outlives its toast and never overwrites later changes |
| 0018 | Keyboard shortcuts work on US and Danish layouts |
| 0019 | Accessibility target: WCAG 2.2 AA |
| 0020 | Testing strategy; local Docker equals CI |
| 0021 | CI and releases |
| 0022 | Target devices |

**Where an ADR differs from the brief's list:**

- **0006:** "guessing by name and date" is a *rejected* alternative, not "tried and replaced": nothing in the
  history or the notes shows the app ever guessed. What was tried and replaced is failing the upload (the
  retry then uploaded a duplicate). Also rejected: direct browser → WordPress uploads, WordPress's newer
  client-side processing routes, deleting the token after the upload.
- **0007:** Replace keeps the URL for `-scaled` images too (the code, section 4); `urlChanged` is described
  as reported only when an operation can't keep it (restoring a wp-admin-edited image).
- **0011** includes "listing unreadable posts as 'Private post'" as tried and replaced; **0012** includes
  HTTP Basic Auth and "trusting whatever host the item's URL names" as tried and replaced; **0017** blind
  write-back; **0019** the widened 24 px resizer; **0020** timing budgets enforced everywhere and the
  per-scheme e2e copies; **0022** `user-select: none` and the `File` re-wrapping for the iPad. All from the
  integration notes and handoffs.
- **0018** carries the `Backspace` alias; **0016** refers to it.
- **0021** names `#minor` as well as `#major` (the tag action's convention); phase 2 confirms both.

**Doc edits:** `CLAUDE.md` has a "Decisions" section (read the ADR first, follow the coherence rule, don't
work around one, reversing or narrowing needs the owner and an amended or new ADR in the same change; the
guides say what and link to ADRs) and its rule allows ADR numbers as the only decision reference;
`development.md`'s guard paragraph says the same and links ADR 0010, 0020 and 0021; `architecture.md` lost its
"why" paragraphs and the trade-offs table in favour of "(ADR 00NN)" links and a pointer to the index;
`behaviour.md` likewise (selection, layout rule, single-key exception, Undo, Delete, uploads, FileBird,
permissions, accessibility, iPad); the README links the ADRs.

**For phase 2:**

- update any file names the ADRs mention after H7's renames (they name few: `dev/run`, `plugin/CHANGELOG.md`,
  `ci.yml`, `core/`);
- run the coherence pass over all 22 ADRs against the docs, README, `shared/` and the code, after H5 and H7
  (ADR 0014 if H5 changes the budget definition; ADR 0021 after the `#major` check);
- include `docs/adr/` in the link check (done here: 234 links over the doc set, 0 broken);
- make sure the guard checks `docs/adr/` strictly (no allowlist entries there); the orchestrator asks H7 for
  guard cases where `ADR 0007` and `docs/adr/0001-….md` pass and `D12` fails.

## 11. Phase 2a (after H5, beside H7)

Merged `feature/media-manager` at `a9c8178` (`37cfc9f`; the only conflicts were the D111 and D112–D116 rows
in plan §0 and HANDOFF §4, both kept in order).

**Docs against H5 (D112–D116).** The coordinator's summary attached first tiles to D112, a 404 for missing
assets to D113, and so on. The plan's own rows say otherwise: D112 is the accepted scroll frame, D113 is
"the chunking stays, recommend HTTP/2", D114 is immutable hashed assets with a 404 for a missing one, D115
is shards by count, and D116 is plugin downloads that survive an outage. The docs follow the plan's rows.
First tiles (the render after the chunk loads) is H5's fix, not a decision.

- `docs/development.md`:
  - verified third-party plugins, with the outage behaviour and its trade-off;
  - `dev/run test changed` as it is today (a table in `dev/lib/changed.sh`, `--dry-run`), with no
    permanence claimed;
  - the memory cap on extra stacks;
  - sharding by count (ADR 0020);
  - the client runner's network namespace and why it exists;
  - the budgets table: the best of three scroll passes, and first tiles cold and warm;
  - the perf tier's five steps, plus `dev/run test first-tiles`;
  - the accepted occasional frame, and why the README recommends HTTP/2;
  - the CI job table: `static`, `unit`, e2e-mock on three runners, `live`, `contract`, `perf`;
  - caches, including the verified downloads;
  - reproducing CI with `WPU_CPUSET=github` and `WPU_E2E_MOCK_SHARD`, and stressing races on the
    runner's CPU count;
  - the suite-wide UI wait;
  - report-only output.

  What I distilled from `ci.md` and `test-speed.md` is now all in `development.md`. Their history (root-cause
  tables, measurements, prune lists) isn't durable and goes with the folder.
- `README.md`: immutable hashed assets, a revalidated page and a 404 for a missing asset (under "About the
  image"); HTTP/2 at the proxy, with the reason.
- `docs/architecture.md`:
  - the entry now holds React plus the loader in `main.tsx`; `App.tsx` is gone;
  - the static client's caching;
  - the `TODO(H5)` marker is resolved: the budget definition didn't change;
  - the duplicated tuning values (cache TTL and size, poll intervals, chunk sizes, upload defaults, the
    recovery budget, route paths) are removed in favour of links to the API references, following the
    owner's "one home per fact" rule.

**ADR coherence pass** (all 22 re-read against the merged code and D112–D116):

- **0014:** now records that the chunking stays and HTTP/2 is the fix (D113), with the vendor-chunk
  alternative and its measurement. It also records immutable built files with a 404 for a missing one
  (D114), and the entry's real contents.
- **0013:** the entry only loads the media manager, which runs from the login screen on.
- **0020:** shards split by count, never by recorded durations (D115), with that alternative "tried and
  replaced". It also covers verified third-party plugins and outage handling (D116), with the zip-hash
  alternative "tried and replaced".
- **0021:** checked; nothing changed. The `#major` check is still open for the release.
- **No other ADR is affected.** H5 changed no plugin, API or behaviour rules. D112 (the occasional scroll
  frame) is a budget nuance, recorded in `development.md`, not a new concept. No new ADR.

**API references:**
- `POST usage` is documented: a paragraph under "GET `usage`" and a row in the route summary. The heading is
  unchanged, so the anchors and H7's heading references still hold.
- The provider interface matches `Field\Provider` (`keys`, `prime`, `value(): array`).
- PHP 7.4 lint of the shipped files.
- H5 changed no route or field.

**Screenshot:** `docs/screenshot.webp`, 183 kB, replaces the 513 kB PNG. It is lossy WebP at quality 90 from
the same 2× capture, with no visible artifacts on the UI text. GitHub renders WebP in Markdown images, but
that can only be confirmed after a push. If it doesn't render, restore `docs/screenshot.png` from `9f2bc73^`.

**Plugin changelog:** only the user-facing `1.0.0` draft section remains; the `-dev` history is gone (git
keeps it). The build still produces `changelog.json` as `[]` until the section gets its date at the cut.

**Guard** (`73926d5`'s script, run from `/tmp` over README, CLAUDE.md, `docs/adr`, the other `docs/*.md` and
the changelog): the only findings are the 6 `TODO(H7)` markers, which phase 2 resolves. A probe file
confirmed that `docs/adr/` is scanned: "D12" fails and "ADR 0007" passes.

**Governing-docs coherence check: outcome.**
- The ADRs agree with each other and with the README, architecture, behaviour, development, the API
  references and CLAUDE.md after the edits above.
- Against the code: no discrepancy (the replace / `-scaled` question is settled by spike X3, section 4).
- Links: 234 relative links and anchors over the doc set, 0 broken.

**Owner answers (2026-12-14):**

1. **ADR authoring rules: added** to `docs/adr/README.md` (`51c1709`): edit an ADR only when a decision or
   one of its rules changes; add one only for a new concept; prefer a few concept-level ADRs and merge ones
   that describe one concept; never write a rule that forces ADR edits on routine changes. "Refine in place
   when details sharpen" is gone; "edit in place, git keeps the history" goes with the first rule.
2. **Replace and `-scaled`:** settled by spike X3 (section 4); no change.
3. **WebP:** kept; the orchestrator checks that it renders once the PR is up.

**Re-read of the 22 ADRs against the authoring rules.** No ADR contains a rule that forces ADR edits on
routine changes; the "every new hook / binding / feature / view / piece of state" lines in 0003, 0013, 0015,
0018 and 0019 are rules for the code, not for the ADRs. No two ADRs describe one concept (0016 and 0018 share
the `Backspace` alias by cross-reference; 0017 and 0019 share Undo's timing the same way). Flagged, not
rewritten — enumerations that a routine change could make stale, so that keeping the ADR accurate would mean
editing it although no decision changed:

- **0014:** the list of lazy features (a new lazy feature would leave it incomplete); the rule itself is
  "what the first grid doesn't need is lazy".
- **0009:** the list of detected usage sources (blocks, shortcodes, site logo and icon); adding a parser for
  another core block is arguably a scope decision, but the list reads as exhaustive.
- **0019:** the list of drag alternatives (Move to…, Move up / Move down, width presets, X and Y fields); the
  rule is "every drag has a single-pointer and keyboard alternative".
- **0021:** the `ci.yml` step list in its Decision; a routine CI step change would leave it stale.

Each could be turned into its rule plus "for example" wording, or the list moved to the doc that owns it.

## 12. Commits on `mm/h6`

- `177fd31` docs: durable server and plugin API references, cleaned of process references
- `be17986` docs: architecture, behaviour and development guides
- `3f6d24e` docs: rewrite the README for the media manager, with upgrade notes from v1 and a current screenshot
- `45bdc7c` docs: draft the companion plugin's 1.0.0 notes
- `afacdc8` docs: update CLAUDE.md for the media manager's layout, commands and the no-process-references rule
- `e6ee32d` docs: H6 phase 1 handoff; mark the bundle-budget note for the performance work
- `d5d3ca4` docs: record D111 (ADRs in docs/adr/) in the plan and HANDOFF
- `18ffa2c` docs: add architecture decision records for the decisions accepted at 1.0
- `5dddbf3` docs: CLAUDE.md points to the ADRs and allows ADR numbers as the only decision reference
- `6e36cd7` docs: link the guides to the ADRs for reasons instead of repeating them
- `1734c84` docs: H6 handoff covers the ADRs
- `37cfc9f` chore: merge feature/media-manager (performance and test health)
- `3a1cb2f` docs: API references document POST usage, the provider interface and the PHP 7.4 lint
- `879e219` docs: bring testing, CI and deployment docs in line with the performance and test-health work
- `d26493e` docs: ADRs cover chunking and asset caching, shard splitting and verified plugin downloads
- `a544bea` docs: the README screenshot as WebP (183 kB instead of 513 kB)
- `9f2bc73` docs: the plugin changelog keeps only the 1.0.0 notes
- `1c88403` docs: architecture.md links to the API references for limits and tuning values instead of repeating them
- `7e02377` docs: H6 handoff covers the docs work after the performance merge
- `51c1709` docs: ADR authoring rules in the ADR index
- (this handoff update)
