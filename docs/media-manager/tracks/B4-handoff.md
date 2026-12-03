# Track B4 (M4 wave B): system states — handoff

Branch `mm/b4`, from `6cf589b` (local `feature/media-manager`). Brief: [B4.md](B4.md), rules:
[M4-wave-B.md](M4-wave-B.md).

## 1. What works

| Deliverable | Where | Mock URL |
|---|---|---|
| **Onboarding** (`missing`): plug icon and brand, title "Install the companion plugin to use the media manager" (focused on load), why (plus the plugin's `message`), what it adds (four items), three numbered steps (zip download from `api/library/plugin/download`; wp-admin install, which needs an Administrator, or `wp-content/mu-plugins/`; check again), **Check again** ("Checking…", then "Checked at 14:05 · still not found. Is it in mu-plugins, or activated?", announced). No link to the old page (D1c). Without a bundled zip it says this build has none and how to build one. `data-mm-keymap-suspended` | `features/system/screens/Onboarding.tsx`, `CheckAgain.tsx`, `SystemScreen.tsx` | `?view=library&mock-scenario=no-plugin` |
| **Plugin-state screens**: `outdated` ("Update the companion plugin": required API, installed version, zip, install note, "What's new" from `bundled.changelog`), `too-new` ("Update this app"), `forbidden` ("This app needs a WordPress Editor account"). Each shows the plugin's `message` and has Check again ("still version 1.0.3.", …). A state change on Check again swaps the screen and moves focus to the new title | `screens/PluginStateScreen.tsx` | `plugin-outdated`, `plugin-too-new`, `plugin-forbidden` |
| **Update notice** (`update-available`): the bundled and installed versions, the missing optional features in the user's words (`PLUGIN_FEATURES_MISSING_MESSAGE`; `facets-controls` → "filter counts that follow the other active filters"), the zip, a "What's new" disclosure. Dismissed until the bundled version changes (D83; localStorage `wpu-mm-plugin-update-dismissed` = that version). Versions are compared by semver | `banners/UpdateBanner.tsx`, `banners/dismissal.ts` | `plugin-update-available`, `no-facets-controls` |
| **Offline banner**: amber, the spec's wording, "Retrying in 15 s" counted down to the rev poll's actual next probe, "Still offline · retrying in 30 s" after a failed probe, **Retry now** (refetches the rev query; joins a probe in flight). The mid-session rejected app password has its own wording ("…ask an administrator…", "Still rejected · …"). Announces going offline, a failed Retry now, and coming back. No retry timer of its own (only a 1 s display tick); disabling stays `can()`'s | `banners/OfflineBanner.tsx`, `retryLabel.ts`, `probe.ts` | `offline` (WordPress goes away after 4 s), or `__wpuMock.goOffline()`; mid-session password: `__wpuMockSystem.rejectAppPassword(true)` |
| **Author banner**: neutral, the spec's wording, shown when `site.user.caps.editOthersPosts` is false, dismissed for the browser session (sessionStorage) | `banners/AuthorBanner.tsx` | `author` |
| **Loading hairline**: 2 px accent bar at the top of the banners row while the current view's collection, facets or Trash list loads with nothing cached (`isFirstViewLoad`: observed query, no data). A rev refetch has data, so it never shows. Static under reduced motion; no spinner | `banners/Banners.tsx`, `core/data/system.ts` | `loading` |
| **Stacking**: offline above update above Author, each a named `region` ("Connection problem", "Plugin update", "Your access"). A dismiss hands focus to the next banner's first control, else the grid's tab stop, else (detail mode, editor: the grid is inert) the open layer's first control | `banners/Banner.tsx`, `banners/focus.ts` | `author,plugin-update-available` + `__wpuMock.goOffline()` |
| **Phone (< 600 px)**: banners wrap their actions under the text; the screens' card goes full width, one feature column, the step's action under its text; the screen scrolls inside itself (`overscroll-behavior: contain`) | `Banners.module.css`, `Screens.module.css` | any of the above at 390 px |

`app/boot/Boot.tsx` (grant) renders the system feature's screens directly: `Onboarding` for `missing`,
`PluginStateScreen` for `outdated`, `too-new` and `forbidden`, with a Check again that resolves with the state
bootstrap reports now.

## 2. Tests and gate

**Added:**

- unit: `features/system/system.spec.ts` (countdown labels, times, plugin wording, semver, dismissal keys),
  `features/system/banners/probe.spec.ts` (next probe time, Retry now), `core/data/system.spec.ts` (the hairline
  predicate);
- browser: `features/system/screens.browser.spec.tsx` (8 tests), `features/system/banners.browser.spec.tsx`
  (10 tests);
- e2e mock: `e2e/mock/b4-system.spec.ts` (11 tests × both schemes, axe on each screen and banner state),
  `e2e/mock/b4-touch.webkit.spec.ts` (iPad profile: taps, no `user-select: none`, the screen scrolls, not the page);
- e2e live: `e2e/live/b4-system.spec.ts` (the bundled zip: 200, `application/zip`, its file name, `PK` magic;
  the Author banner with the app user switched to Author through the dev variant route, restored in `afterEach`).

Support: `e2e/support/b4-system.ts`. Mock: `mocks/handlers/system.ts` (the mid-session rejected password switch).

**Gate** (final run on `9d6b374`, the B4-only checks rerun after the review fixes):

| Step | Result |
|---|---|
| `npm ci` | ok |
| `npm run check` | ok |
| `npm run typecheck -w client -w server -w e2e` | ok |
| `npm run build` | ok |
| `npm run test -w server` | 828 passed |
| `npm run test -w client` ×2 | 1346 passed, twice in a row. One earlier run had a flake in A3's `MoveDialog.browser.spec.tsx` ("walks the options with ↑/↓"); it passed 3/3 alone and in the next four full runs |
| `npm run budget -w client` | within budget, 149.07 kB (§3) |
| `npm run build -w plugin` | ok |
| `dev/run up test`, `dev/run seed small` | ok |
| `dev/run test plugin-static` | ok |
| `dev/run test e2e-mock` | 116 passed |
| `dev/run test e2e-live` | 50 passed, 2 skipped (A2's archive card, skipped before B4) |
| `dev/run down` | done, volumes kept |

## 3. Bundle

- **Initial media-manager chunk:** 148,721 B before, **149,069 B after: +348 B, against B4's 0.20 kB share**
  (D82). The set of initial files didn't change (15).
- **Lazy:** `ui` (screens and banners, one chunk) 6.24 kB JS + 1.81 kB CSS gzip. `bootScreens` shrank from
  2.02 to 0.62 kB (PluginBlockedScreen removed).

**What it took to get there**, starting from +3.3 kB:

- **The cause** is Rolldown re-partitioning, not B4's code. A lazy chunk that imports a module living in
  the initial graph splits that module, and the modules grouped with it, into new shared chunks. Measured
  examples:
  - `core/state` from `useUrlState`, and `core/data/api` from `hooks`;
  - `IconLink` from the screens split `useCommand`/`bindings` out of the MediaManagerApp chunk (+364 B);
  - removing `PluginBlockedScreen`'s Mantine `List` from `bootScreens` split Mantine's `FocusTrap` group (+660 B).
- **Ports** (`features/system/ports.ts`): the lazy chunk gets the core store, the connectivity store,
  `announce`, the rev key, the back-off and the download URL as a prop instead of importing them. It also
  gets the three icons that live in the initial chunk: `UsageIcon`, `OfflineIcon` and `CloseIcon`. This took
  +3.3 kB down to +0.52 kB.
- **Changelog uses Mantine `List`.** It is a fitting component there, and it keeps that Mantine group's reach
  as it was (−0.68 kB).
- **One lazy chunk instead of two**, and a single lazy screen component that picks by state. Each dynamic
  import costs the initial chunk its preload list (−0.05 kB).
- **The rev probe helpers moved into the lazy chunk** (−0.1 kB, after the review fixes had added them to
  the initial chunk).
- **What remains** is the selector, the ports object, Boot's Check again and the hairline predicate,
  about 350 B. Without the hairline predicate the selector could be smaller, but the hairline must work
  before the chunk loads.

**Fragility, for integration.** The approach holds only while these imports of the lazy chunk stay out of the
initial graph:

- `PluginIcon`, `LockIcon`, `RetryIcon`, `DownloadIcon`, `FoldersIcon`, `DeleteIcon` (from `core/ui/icons`);
- Mantine `Button`, `ActionIcon`, `List`.

If B6, or anyone else, uses one of these icons statically in the shell, add it to `ports.icons` instead, or
expect the initial chunk to grow again. The budget test catches it.

**Trade-off.** The first view's load always counts as a first load. So the `ui` chunk, about 8 kB including
the screens' code, is fetched at every app start, and on a cold cache the very first hairline can appear
late. This doesn't affect the initial-chunk budget.

## 4. Grants and change requests

**Grants used** (commit `3ee312f`, "(B4 grant)"):

- `app/boot/Boot.tsx`: renders `Onboarding` and `PluginStateScreen` from the system feature with `onCheck`,
  replacing the stub-plus-CSS-fallback wiring. A usable plugin state without `site` now shows
  ServerUnreachable rather than a plugin screen.
- `app/screens/bootScreens.tsx`: `PluginBlockedScreen` removed; the WordPress screens are unchanged.
- `app/boot/Boot.module.css` **deleted**. It only held the fallback wiring the brief said to replace. It isn't
  on the grant list by name, so please confirm.

**Change requests:**

- **CR-1, A3 / `features/folders/Column.tsx` (a11y).** The folder search box `#mm-folder-search` has
  `aria-controls={TREE_ID}` while the tree isn't rendered (loading, or failed offline). Axe flags
  `aria-valid-attr-value` (critical).
  - Where it shows: B4's `loading` axe pass excludes `#mm-folder-search` for this reason, and B4's
    offline tests wait for the tree.
  - Fix: set `aria-controls` only while the tree is rendered.

    ```diff
    -        aria-controls={TREE_ID}
    +        aria-controls={treeRendered ? TREE_ID : undefined}
    ```

    `treeRendered` is whatever condition renders `<Tree>` in the column.
- **CR-2, contract (optional; the forbidden screen naming the user).** See §5.
- **CR-3, core `core/data/connectivity.ts` (optional).**
  - The problem: `reportFailure` for a non-probe failure overwrites `nextRetryAt` with `now + backoff`,
    which can be up to 15 s later than the rev poll's real next probe.
  - What B4 does: its countdown no longer depends on this. It uses the rev query's last fetch time plus
    that fetch's back-off (`banners/probe.ts`).
  - Fix for other readers: keep an earlier pending `nextRetryAt` when the failure isn't a probe.

## 5. Deviations

- **`forbidden` doesn't name the WordPress user.** Bootstrap has no user for `forbidden`: `site` is null, and
  the plugin's 403 `data` carries only `plugin`, `version` and `api`. The screen says "The WordPress user this
  app signs in as…" instead. Naming the user needs a contract change: `/info`'s 403 `data` adds `user`
  (display name), and `PluginStatus` gets `user: string | null`, filled for `forbidden`.
- **The "update available" notice has no Check again.** The app runs; reloading picks up a new plugin.
- **A 1 s display tick** drives the countdown. It only re-renders; the rev poll still owns every retry (brief:
  "don't add a second timer").
- **Mantine `Button` and `ActionIcon` are `user-select: none`** in Mantine's own CSS. B4's banners and screens
  set `user-select: text` on their buttons (iPad lesson). The banners' action row is `data-mm-no-select`. Other
  features' Mantine buttons still have Mantine's default (not B4's to change).

## 6. Final review (`final-reviewer`)

| Finding | Done |
|---|---|
| 1. Over the D82 share; no handoff | This handoff. The probe helpers moved into the lazy chunk (−0.1 kB); §3 lists what was tried |
| 2. The countdown could lag the real probe by up to 15 s | Fixed: counts down to the rev query's last fetch plus that fetch's back-off. CR-3 for core |
| 3. Dismissing in detail mode lost focus (inert grid) | Fixed: skips inert targets, falls back to the open layer; browser test |
| 4. "Still offline" wording for the rejected password | Fixed: "Still rejected · retrying in …", "WordPress still rejects the app password" |
| 5. The chunk loads on every start | Documented in §3 |
| 6. Ports depend on what stays out of the initial graph | Documented in §3 (the import list) |
| 7. `bundleIsNewer` compared with `!==` | Fixed: semver; unit tests |
| 8. `forbidden` can't name the user | Deviation and contract CR (§5) |
| 9. No axe on `no-facets-controls` and `loading` | Added. `loading` excludes A3's search box (CR-1) |

## 7. What to check on the iPad

1. `?view=library&mock-scenario=no-plugin`:
   - the title has focus;
   - tap Check again, and click it with the trackpad: the status line appears;
   - then press Tab with the Magic Keyboard: the keyboard reaches the page;
   - in portrait, the card scrolls inside itself; the page doesn't move.
2. `plugin-outdated`: the change list reads well, and the download button's tap target feels right.
3. `author,plugin-update-available`:
   - open "What's new", then dismiss both banners by tap and by trackpad click;
   - focus goes to the next banner, then to the grid;
   - after a dismiss, arrow keys still move in the grid.
4. `offline` (WordPress goes away after 4 s):
   - the amber banner and the countdown; Retry now; the cached grid, detail and filters keep working;
   - open detail, then dismiss another banner: focus stays usable.
5. `loading`:
   - the hairline at the top while the first view loads, and again on a type filter change; never on a
     background refresh;
   - with Reduce Motion on, it's a static bar.
6. Phone width (narrow window or iPhone): banners wrap their actions; three banners at once take a lot of
   height (is that acceptable?).

## 8. Changelog lines (proposed)

- The media manager shows an onboarding screen when the companion plugin is missing, with the plugin zip,
  install steps and Check again.
- Blocking screens for an outdated plugin (with the zip and its changes), a plugin newer than the app, and
  an account without upload rights.
- A dismissible notice when a newer companion plugin is available or the installed one lacks optional
  features.
- An offline banner with a retry countdown and Retry now; edits and uploads pause until WordPress is back.
- A banner for Author accounts explaining what they can change.
- A thin loading bar while a view loads for the first time.

## 9. Open questions

1. Is +348 B acceptable for B4, given the measured Rolldown re-partitioning (§3)? Or should the hairline
   predicate move out of the initial chunk? It would show late on a cold start.
2. Should a logout clear the Author banner's dismissal? It is per browser session today.
3. CR-2: worth a contract change to name the user on the forbidden screen?

## 10. Commits

```
9d6b374 test(system): leave A3's folder search box out of the loading axe pass
8d787e7 refactor(system): move the rev probe helpers into the lazy chunk
c0002bd fix(system): final review findings
0d3df3d test(system): open the library with its folder tree loaded
cebe795 test(system): e2e for the system screens and banners
dcf3b97 fix(system): keep buttons selectable for the iPad keyboard
3ee312f feat(boot): show the system feature's plugin screens (B4 grant)
260cd2c feat(system): onboarding, plugin-state screens and the banners row
```
