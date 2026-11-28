# M3 feel-review fixes: tracks M3F-B (backend) and M3F-C (client)

The owner's iPad feel review of M3 (wave A) and the M3 review answers produced bugs to fix and decisions
D53–D70 (plan §0). Two tracks run in parallel, each in its own worktree. Follow [README.md](README.md) and
[M3-wave-A.md](M3-wave-A.md) (hard rules, iPad lessons, tests and gate) except where this brief says
otherwise.

## Common setup

- **Base:** commit `2343f63` (`mm/m3-review` plus the D67–D70 decisions). Create your branch from it:
  `git switch -c mm/m3f-backend 2343f63` (M3F-B) or `git switch -c mm/m3f-client 2343f63` (M3F-C).
- **Then apply the D67 contract patch** that the orchestrator wrote (shared types, zod schema, contract
  wording): `git apply /tmp/wpu-d67-contract.patch`. Commit it as your branch's first commit,
  `feat: contract for faceted filter counts (D67)`. Both tracks commit the identical patch; it merges
  cleanly. **Don't change `shared/` or the contracts otherwise.** If you need a change there, stop and
  put an exact diff in your handoff.
- **Also read** the uncommitted D68 wording in
  `/home/micdah/git/wp-upload/.claude/worktrees/bridge-cse_01HFdmZz6AuYJ3JkMZGJW4xj/docs/media-manager/implementation-plan.md`
  (§0 row D68). It refines the committed row and is binding.
- **Commits:** commit locally on your own branch with conventional-commit subjects and the trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push, never merge into other branches.
- **Versions:** never bump `WPU_VERSION`/`WPU_API`; the orchestrator does that at merge. Propose
  changelog lines in your handoff.
- **Helpers** run at effort high, in the foreground (`run_in_background: false`), with exclusive files.
  Never hand back while one is running.
- **Docker:** use your own worktree's `dev/run` stack only. Bring it down when you're done
  (`dev/run down test`).
- **Handoff note:** `docs/media-manager/tracks/m3f-<backend|client>-handoff.md` on your branch: what
  changed, tests and gate results, deviations, open questions, commit list.

## M3F-B: backend for faceted counts (D67)

**You own:** `plugin/**` (except the entry file's version constants), `server/src/routes/library/facets.ts`,
`server/src/lib/library/**` where facets pass through, their specs, the live specs, and `dev/**` if a seed
or perf script needs it.

1. **Plugin `/facets` returns `controls`** (shared `FacetControls`): each dimension counted with the folder,
   `q` and every *other* active filter applied, but not its own (types without `type`, `missingAlt`
   without `alt`, months without `month`, sizes `gt1`/`gt5` without `size`, orients without `orient`).
   Reuse `CollectionQuery`'s filter builders so the semantics match `/collection` exactly (visibility for
   Authors, Uncategorized, Trash, search). Advertise the feature `facets-controls` in `/info`.
2. **Performance:** the whole `/facets` response stays within p95 ≤ 300 ms at 50k (plan §9). Prefer
   conditional aggregation in as few queries as possible (e.g. one pass over the filtered base per
   group, `SUM(CASE …)`), and skip work when a dimension's own filter is off (then its controls equal
   `view`'s counts, or the folder months when nothing else is active). Measure with `dev/run test perf`
   and report the numbers.
3. **Contract tests** (`plugin/…/tests/contract`): every dimension against `/collection` totals for the
   matching query, across variants (Author visibility, Uncategorized, `folder=trash`, search, combined
   filters), and the feature flag.
4. **Server:** `facets` passes `controls` through when present (schema-validated, cached by rev like the
   rest). Unit specs plus the live spec. With an older plugin (no feature), `controls` is absent and
   nothing breaks; cover that in a unit spec.
5. **Gate:** `npm run check`, `npm run typecheck -w server`, `npm run test -w server`, then `dev/run test
   plugin-static plugin-contract server-live perf` (perf: report the numbers; flag a breach).

## M3F-C: client fixes

**You own (for this pass):** `client/src/media-manager/**` including `core/`, `app/` and `shell/` (the
freeze is lifted for the listed changes only), the mock fake (`mocks/**`), `e2e/**`, and the design docs
named below (spec wording only).

### Bugs from the iPad feel review

1. **Filter bar:**
   - a **Clear all filters** control, shown when any filter or search is active (keeps the folder and
     sort);
   - the **type filter as one segmented control** (All | Images | Video | Audio | Documents) so it reads
     as exclusive, while Missing alt and the "+ Filter" chips look like additive toggles;
   - a **clear (✕) button inside the search field**, plus a short hint (placeholder or tooltip/aria
     description) explaining the semantics: every word must match, each in any of title, caption,
     description, alt, file name, path or EXIF title/caption/keywords;
   - **D67 counts:** chips, Missing alt and the "+ Filter" menu (months, sizes, orientations) read
     `facets.controls`, falling back to `folder`/`months` when it's absent. Implement `controls` in the
     mock fake (`mocks/fake/library.ts`) with the same semantics, and extend the fake's contract checks.
     Revisit A1's deviations "the Missing alt chip stays at 0" and "every month in + Filter" against the
     new counts (a selected value must stay visible even if its count is 0).
2. **Pinch zooms the whole page on iPad instead of the stage image.** The stage is `touch-action: none`,
   but iPad Safari still runs page zoom. Claim the gesture: `preventDefault()` on WebKit's
   `gesturestart`/`gesturechange`/`gestureend` on the stage (non-passive), and make sure the pinch drives
   the stage zoom (continuous while pinching is fine; settling on levels is A2's deviation, keep or
   improve). Don't disable page zoom globally (accessibility). Add a WebKit e2e or a unit test where
   possible, and describe what you couldn't test without the device.
3. **The folder context menu opens at the top left and can't be dismissed** (right-click or ContextMenu
   key on a folder row). It must open at the pointer (or at the row for the keyboard), close on
   outside click, Esc, scroll and item choice, and return focus to the row. Find the root cause (likely
   the anchor or the Mantine Menu's target and position) and cover it in a browser spec.

### Decisions to implement

- **D68 (supersedes D53, amends D52), the selection model:**
  - arrows, Home/End and PageUp/PageDown move **focus only**; plain click selects only that item;
    Cmd/Ctrl-click and `X` toggle the focused item; Shift+click and Shift+arrows extend from the anchor;
    Ctrl/Cmd+A selects all;
  - with nothing selected, the inspector shows the focused item, and "current item" commands act on it
    (check every command that reads targets: `useTargets()` and friends);
  - Esc clears the selection first; a second Esc, or a click on empty grid space, also clears the focused
    item, and the inspector shows the folder summary;
  - in detail mode the inspector always shows the item on stage; stepping moves focus, never the
    selection;
  - peek (`Space`) keeps following focus.
  - Update `interaction-spec.md` §1–§2 and `specs/inspector.md` §1 to match, and fix every test that
    assumed select-on-move.
- **D69, filmstrip clicks match the grid:** plain click jumps there and selects only that item;
  Cmd/Ctrl-click toggles; Shift-click selects the range from the anchor (in collection order).
- **D54:** the detail More menu's Move / Edit image / Delete act on the item on stage only (pass `ids`).
- **D56:** at the end of an alt-text pass, Enter steps back to the nearest earlier item still missing alt
  text; the completion toast still fires once when none remain.
- **D57:** `A` stays unavailable on items without an alt field; amend `specs/inspector.md` §4 (drop the
  Title fallback).
- **D59:** in the Move to… dialog, the root option is hidden while searching.
- **D60:** the Move dialog's keyboard hint line gets `aria-hidden`.
- **D62:** Esc in the folder tree moves focus back to the grid's focused tile; a second Esc there clears
  the selection (D68's Esc order then applies).
- **D64:** the "just changed" flash doesn't play for the user's own saves (check A1's flash triggers;
  it's for uploads finishing and changes from elsewhere).
- D55, D58, D61, D65 and D66 match today's behaviour: check them, change nothing unless broken.

### Gate

As M3-wave-A.md: `npm run check`, `npm run typecheck -w client -w e2e`, `npm run test -w client`, the
bundle budget (≤ 150 kB; it's at about 146 kB, so keep new UI lazy or tiny), then `dev/run up test`,
`dev/run seed small`, `dev/run test e2e-mock e2e-live` (including the WebKit spec). Axe clean in both
themes.
