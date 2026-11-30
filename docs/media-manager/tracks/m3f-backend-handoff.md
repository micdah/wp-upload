# Track M3F-B: handoff

Branch `mm/m3f-backend`, from `2343f63`. Scope: [M3-feel.md](M3-feel.md) § M3F-B, the backend for D67's
faceted filter counts. Docker was available; every result below comes from this worktree's own stack. The
plugin version was not bumped (still `1.0.0-dev.5`, API `1.0`).

## 1. What changed

| Deliverable | Code | Tests |
|---|---|---|
| The D67 contract patch, committed as given (`FacetControls`, `FacetControlsSchema`, `facets-controls`, contract wording) | `shared/library-api.ts`, `shared/library-api.schema.ts`, `contracts/plugin-api.md` §5.3, `contracts/server-api.md` §7.4 | — |
| **Plugin `/facets` answers `controls`**: each dimension counted with the folder, `q` and every other active filter, but not its own (types without `type`, `missingAlt` without `alt`, months without `month`, `gt1`/`gt5` without `size`, orientations without `orient`). Visibility (Authors), Uncategorized, one folder, per-user trees, search and the posts shape (index stale) all go through the same conditions as `/collection` | `Query/CollectionQuery.php`, `Rest/CollectionController.php` | `plugin/tests/contract/facets.spec.ts` (below) |
| **Feature `facets-controls`** in `/info` (appended to `Plugin::FEATURE_ORDER`, so `plugin.json` and `/info` list it last, in `PLUGIN_FEATURES` order) | `Plugin.php`, `Rest/CollectionController.php` | `facets.spec.ts` › "answers controls exactly when it advertises facets-controls"; `info.spec.ts` (order, known names) |
| **One pass for the whole response.** `/facets` used 2 statements without filters (view, months) and 3 with (view, folder, months). It now runs one: a `GROUP BY` over the folder by every filter dimension (month, kind, missing alt, size bucket, orientation bucket, search match, own item), with `COUNT(*)`, bytes and unused per group. `view`, `folder`, `months` and every `controls` dimension are sums over the groups that pass the right filters, done in PHP (≈1–2k groups at 50k). The buckets are built from the same condition builders as the filters (`size_condition`, `orient_condition`, `alt_condition`, `search_conditions`; kinds map through `MediaKinds::TYPE_FILTER_CODES`, unknown codes count as documents like `type=document`), so the counts can't drift from `/collection`. The per-row work no longer depends on which filters are active | `CollectionQuery::facets()`, `facet_rows()`, `matching()`, `counts_of()`, `months_of()`, `controls()` | the contract tests compare every number with `/collection` |
| **Server `GET facets` passes `controls` through** when it is well-formed, cached by rev with the rest of the answer. A malformed `controls` is dropped (the client then falls back to `folder`/`months`, as with an older plugin), the rest of the answer is kept. Zod is a root devDependency and not installed in the production image, so the check is a small hand-written guard mirroring `FacetControlsSchema` (`isFacetControls`) | `server/src/routes/library/facets.ts` | `server/src/routes/library/facets.spec.ts` (new, 19 tests: pass-through, older plugin without `controls`, malformed dropped, cache hit and rev miss, and 15 accept/reject cases, each checked against both `isFacetControls` and `FacetControlsSchema.safeParse` so the guard cannot drift from the schema); `routes.live.spec.ts` › "facets answers controls that leave out each dimension’s own filter" (skips without the feature) |
| **Perf measures filtered facets** (budgeted): four filters at once, and Uncategorized + type + month. Search + filters is measured too; the plugin's search rows (facets and collection with `q`) are labelled "baseline, unbudgeted (plan §9)" in `perf.md`, as the orchestrator decided | `dev/perf/measure.mjs` | `dev/run test perf` |
| **`facets-controls` is an optional feature** (`PLUGIN_FEATURES_OPTIONAL`, the first one). A plugin without it still works, but bootstrap reports `update-available` with `missingFeatures: ['facets-controls']` rather than silently losing the faceted counts | `server/src/routes/library/bootstrap.ts` | `bootstrap.spec.ts` › "asks for an update when the plugin lacks facets-controls (D67)"; the three specs that expect `ok` now fake a current plugin (the fixtures' plugin plus `facets-controls`, see §4) |

### Contract tests (`plugin/tests/contract/facets.spec.ts`)

`expectedControls(query)` computes each dimension as the `/collection` total of the query with that
dimension's filter swapped for each value (months: each month of the folder's months, kept when > 0).

- `controls` equal that for: no filter, `type`, `alt`, `size`, `orient`, `month`, Uncategorized + type + missing
  alt, search + size, search + type, month + orientation + type, every filter at once, and one folder.
- As an Author (D26): three queries, counted with the Author's visibility.
- Without filters, `controls.types`/`missingAlt`/`months` equal `view.types`/`view.missingAlt`/`months`.
- The Trash: types and missing alt equal the view's, sizes and orientations computed from the Trash rows and
  hydrated items, `months: []`. With MEDIA_TRASH on: trashing two landscape images moves them out of the live
  controls and into the Trash's.
- Sizes with real numbers: the small seed has no file above 1 MB, so one test sets three images' metadata
  `filesize` (2 MB, 2 MB, 6 MB) through the eval route, checks `{gt1: 3, gt5: 1}` and four size queries
  against `/collection`, and restores the metadata.
- `editable` and `unused` with filters: as an Author, `view.editable` and `folder.editable` equal the items
  the Author owns among the hydrated view and folder rows, for three filtered queries: All files,
  Uncategorized, and one folder. `view.unused` and `folder.unused` equal the ids `POST /usage` reports with
  `count: 0`, for three filtered queries as the Editor and one as the Author. Sanity checks make sure the
  Author owns some but not all items, some items are used, and the filters narrow the view. A mutant that
  copies the folder's `editable`/`unused` into the view fails all three tests.
- With the index stale (posts shape), four queries answer the same `view`, `folder`, `months` and `controls`
  as from the index.
- The D67 blocks skip when the plugin doesn't advertise `facets-controls`; the feature test then checks that
  `controls` is absent. Verified with `WPU_PLUGIN_OLDEST_REF=2343f63 dev/run test plugin-contract --
  tests/contract/facets.spec.ts`: the `oldest` install (the pre-D67 plugin) passes 17 and skips 18.

### Commands

```sh
dev/run up test && dev/run seed small
dev/run test plugin-static plugin-contract server-live
dev/run test perf                        # restores the large seed; run on a quiet machine
npm run test -w server                   # after npm run build
```

## 2. Gate

| Step | Result |
|---|---|
| `npm run check` | clean (543 files) |
| `npm run typecheck -w server` (and `-w client`, `-w plugin`) | pass |
| `npm run test -w server` | 40 files, 826 tests pass |
| `dev/run test plugin-static` | pass (php -l on 7.4/8.1/8.4, PHPStan clean) |
| `dev/run test plugin-contract` | 15 files, 231 passed and 1 skipped (a pre-existing skip in `media.spec.ts`), in each of the plugin, oldest (= current build) and mu-plugin installs |
| `dev/run test server-live` | 4 files, 50 tests pass |
| `dev/run test perf` | within budget; numbers below |

### Perf (large seed: 50k attachments, 300 folders; p95 over 20 runs, ms)

Final run, on a quiet machine (load ≈ 2.5). Every budgeted request is within p95 ≤ 300 ms.

| Request | p50 | p95 | Budget |
|---|---|---|---|
| facets, All files | 161.2 | 177.5 | ok |
| facets, Uncategorized | 76.8 | 84.2 | ok |
| facets, four filters (`type=image&alt=missing&size=gt1&orient=landscape`), new | 160.3 | 172.3 | ok |
| facets, Uncategorized + `type=image` + month, new | 77.0 | 84.5 | ok |
| facets, search + filters (`q=harbour&type=image&size=gt1`), new | 288.5 | **303.2** | unbudgeted (plan §9) |
| collection, All files | 78.0 | 89.6 | ok |
| collection, Uncategorized | 45.2 | 56.0 | ok |
| collection, search (`q=harbour`) | 171.2 | 185.3 | unbudgeted (plan §9) |
| core media, page of 100 (baseline) | 208.5 | 220.5 | — |

For comparison, M2-followups reported p95 159.3 ms for facets (All files) and 85.3 ms for Uncategorized
with the old statements, so the unfiltered cases cost about the same as before. Filtered facets used to add
a third statement; they now cost the same as unfiltered ones. An earlier run with other stacks loading the
machine (load ≈ 16; core media p95 709 ms instead of 220) had facets for All files at p95 299 ms. Treat
numbers from a busy machine as noise.

Search + filters is 3 ms over 300 ms at p95. Search requests are unbudgeted until a search index exists
(plan §9, the orchestrator's decision).

## 3. Deviations

- **The facets SQL was rewritten, not extended.** The brief suggested one conditional-aggregation pass per
  group. Measured in-process at 50k, `SUM(CASE …)` columns per dimension added to the existing statements
  cost more than they saved once filters were active (≈300 ms for one pass with four filters), so the
  response now comes from one `GROUP BY` over the filter dimensions instead (≈115–130 ms in-process
  whatever the filters, ≈240 ms with a search). The "skip a dimension whose filter is off" optimisation
  isn't needed: every dimension is a sum over the same groups.
- **The server checks `controls` by hand**, not with zod (not available at runtime); see §1.

## 4. Change request (contract wording)

The D67 patch moved the Trash sentence of `contracts/plugin-api.md` §5.3 into the new `controls` bullet,
where it now reads as part of `controls`. Proposed fix:

```diff
 - `view` = exactly the `/collection` rows for this query. `folder` and `months` = the same `folder`, no
-  other filter.
+  other filter. With `folder=trash`: `view` and `folder` both describe the Trash; `months` is `[]`.
 - `controls` (feature `facets-controls`, D67): faceted counts, each dimension with every other filter
-  applied but not its own (server-api.md §7.4). The p95 ≤ 300 ms budget at 50k covers the whole response. With `folder=trash`: `view` and `folder` both describe the Trash; `months` is `[]`.
+  applied but not its own (server-api.md §7.4). With `folder=trash` it describes the Trash, and its
+  `months` is `[]`. The p95 ≤ 300 ms budget at 50k covers the whole response.
```

The orchestrator is writing this wording and the §2.2 `facets-controls` row.

**Fixtures (`shared/`, not changed here):** the `pluginInfo` and `bootstrap*` fixtures describe a plugin
without `facets-controls`. With the new optional feature, the server would report them as
`update-available`, so `bootstrap.spec.ts` adds the feature locally (`currentInfo`, `withFacetsControls`).
To have the fixtures describe a current plugin, append `'facets-controls'` to the `features` list in
`shared/fixtures/bootstrap.ts` (after `'usage-visual-portfolio'`, line 27) and in `shared/fixtures/plugin.ts`
(after line 39). The bootstrap spec's local helpers can then go. Check the client mocks that read these
fixtures first.

## 5. Open questions

1. **`controls.months` in the Trash.** server-api.md says "with `folder=trash`, `controls` describes the
   Trash". The plugin returns the Trash's types, missing alt, sizes and orientations, and `months: []`,
   matching the top-level `months` (the Trash ignores the month filter, so the "+ Filter → Uploaded" menu has
   nothing to offer there). M3F-C's mock fake should do the same; the wording in §4 makes it explicit.
2. ~~Search + filters is at the budget line (p95 303 ms).~~ Decided by the orchestrator: `/facets` and
   `/collection` with `q` stay measured but unbudgeted until a search index exists (plan §9).

## 6. Proposed changelog lines

`plugin/CHANGELOG.md`, Unreleased (with the version bump the orchestrator makes; API minor bump per D67):

- `/facets` answers `controls`: counts for the filter controls, each dimension with every other active
  filter applied but not its own (feature `facets-controls`, D67).
- `/facets` computes all its counts in one pass over the folder, so filtered counts cost no more than
  unfiltered ones.

## 7. Commits

- `fdd25a6` feat: contract for faceted filter counts (D67)
- `d13a9b1` feat: faceted filter counts in the plugin's /facets (D67)
- `b1d0d7b` feat: pass the facets controls through the server (D67)
- `b93f9d9` test: skip the D67 contract tests on plugins without facets-controls
- `9485011` docs: add the M3F-B handoff

After the review:

- `2478a88` test: check the facets' editable and unused sums against hydrated items and /usage
- `5a2eee1` test: check the controls guard against FacetControlsSchema
- `06759c2` feat: report a plugin without facets-controls as update-available
- `f323dd3` chore: label the plugin's search perf rows as unbudgeted (plan §9)
- this update of the handoff (`docs: update the M3F-B handoff after the review`)
