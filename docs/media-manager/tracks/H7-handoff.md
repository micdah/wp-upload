# H7 handoff: cohesion cleanup (in progress)

Branch `mm/h7`, from `feature/media-manager` at `a9c8178`. This note is kept current while the track
runs, so H6 can name the new files, scripts and vocabulary.

## Rename map (old → new)

### e2e specs and helpers

| Old | New |
|---|---|
| `e2e/mock/a1.spec.ts` | `e2e/mock/grid.spec.ts` |
| `e2e/mock/a1-flows.ts` | `e2e/support/grid.ts` |
| `e2e/mock/a1-perf.spec.ts` | `e2e/mock/grid.perf.spec.ts` |
| `e2e/mock/a1-touch.webkit.spec.ts` | `e2e/mock/grid-touch.webkit.spec.ts` |
| `e2e/mock/a2-detail.spec.ts` | `e2e/mock/detail.spec.ts` |
| `e2e/mock/a2-pan.spec.ts` | `e2e/mock/detail-pan.spec.ts` |
| `e2e/mock/a2-pinch.spec.ts` | `e2e/mock/detail-pinch.spec.ts` |
| `e2e/mock/a2-pinch.webkit.spec.ts` | `e2e/mock/detail-pinch.webkit.spec.ts` |
| `e2e/mock/a3-folders.spec.ts` | `e2e/mock/folders.spec.ts` |
| `e2e/mock/a4.spec.ts` | `e2e/mock/inspector.spec.ts` |
| `e2e/mock/b1.spec.ts` | `e2e/mock/editor.spec.ts` |
| `e2e/mock/b1-touch.webkit.spec.ts` | `e2e/mock/editor-touch.webkit.spec.ts` |
| `e2e/mock/b2-upload.spec.ts` | `e2e/mock/upload.spec.ts` |
| `e2e/mock/b2-upload-bytes.spec.ts` | `e2e/mock/upload-bytes.spec.ts` |
| `e2e/mock/b2-upload-sw.webkit.spec.ts` | `e2e/mock/upload-service-worker.webkit.spec.ts` |
| `e2e/mock/b2-touch.webkit.spec.ts` | `e2e/mock/upload-touch.webkit.spec.ts` |
| `e2e/mock/b3.spec.ts` | `e2e/mock/trash.spec.ts` |
| `e2e/mock/b3-touch.webkit.spec.ts` | `e2e/mock/trash-touch.webkit.spec.ts` |
| `e2e/mock/b4-system.spec.ts` | `e2e/mock/system.spec.ts` |
| `e2e/mock/b4-touch.webkit.spec.ts` | `e2e/mock/system-touch.webkit.spec.ts` |
| `e2e/mock/b5-touch.webkit.spec.ts` | `e2e/mock/command-ui-touch.webkit.spec.ts` |
| `e2e/mock/b6-responsive.spec.ts` | `e2e/mock/responsive.spec.ts` |
| `e2e/mock/b6-touch.webkit.spec.ts` | `e2e/mock/responsive-touch.webkit.spec.ts` |
| `e2e/mock/d.spec.ts` | `e2e/mock/smoke.spec.ts` |
| `e2e/mock/m4-breadcrumb.spec.ts` | `e2e/mock/breadcrumb.spec.ts` |
| `e2e/mock/m4-editor-guard.spec.ts` | `e2e/mock/editor-unsaved-guard.spec.ts` |
| `e2e/mock/m4-feel-downloads-flows.ts` | `e2e/support/plugin-download.ts` |
| `e2e/mock/m4-feel-downloads.spec.ts` | `e2e/mock/system-plugin-download.spec.ts` |
| `e2e/mock/m4-feel-downloads.webkit.spec.ts` | `e2e/mock/system-plugin-download.webkit.spec.ts` |
| `e2e/mock/m4-feel-edit-upload.spec.ts` | `e2e/mock/editor-uploaded-image.spec.ts` |
| `e2e/mock/m4-feel-update-icon.spec.ts` | `e2e/mock/system-update-icon.spec.ts` |
| `e2e/mock/slice.spec.ts` | `e2e/mock/core-flow.spec.ts` |
| `e2e/live/a1.spec.ts` | `e2e/live/grid.spec.ts` |
| `e2e/live/a2-detail.spec.ts` | `e2e/live/detail.spec.ts` |
| `e2e/live/a3-folders.spec.ts` | `e2e/live/folders.spec.ts` |
| `e2e/live/a4.spec.ts` | `e2e/live/inspector.spec.ts` |
| `e2e/live/b1.spec.ts` | `e2e/live/editor.spec.ts` |
| `e2e/live/b2-upload.spec.ts` | `e2e/live/upload.spec.ts` |
| `e2e/live/b3.spec.ts` | `e2e/live/trash.spec.ts` |
| `e2e/live/b4-system.spec.ts` | `e2e/live/system.spec.ts` |
| `e2e/live/b5.spec.ts` | `e2e/live/command-ui.spec.ts` |
| `e2e/live/d.spec.ts` | `e2e/live/smoke.spec.ts` |
| `e2e/live/m4-breadcrumb.spec.ts` | `e2e/live/breadcrumb.spec.ts` |
| `e2e/live/slice.spec.ts` | `e2e/live/core-flow.spec.ts` |
| `e2e/support/a2-detail.ts` | `e2e/support/detail.ts` |
| `e2e/support/b1.ts` | `e2e/support/editor.ts` |
| `e2e/support/b2-upload.ts` | `e2e/support/upload.ts` |
| `e2e/support/b3.ts` | `e2e/support/trash.ts` |
| `e2e/support/b4-system.ts` | `e2e/support/system.ts` |
| `e2e/support/b5.ts` | `e2e/support/command-ui.ts` |
| `e2e/support/b6-responsive.ts` | `e2e/support/responsive.ts` |
| `e2e/support/m4-breadcrumb.ts` | `e2e/support/breadcrumb.ts` |
| `e2e/support/slice.ts` | `e2e/support/core-flow.ts` |

Shared flows that run in both the mock and live projects live in `e2e/support/<area>.ts`; each
project's spec file only passes its options. Specs are named `<area>[-<what>][.webkit|.perf].spec.ts`.
`dev/run test changed` maps source areas to these names (`dev/lib/changed.sh`).

### Other files

| Old | New |
|---|---|
| `plugin/tests/contract/support/p2.ts` | `plugin/tests/contract/support/rest.ts` |
| `docs/media-manager/design/prototype/data/{folders,media}.json` | `client/src/media-manager/mocks/fake/data/{folders,media}.json` |
| `client/src/media-manager/mocks/spikes/c5-collection-payload.ts` | deleted (the perf tier measures the payload) |
| `docs/media-manager/contracts/{server,plugin}-api.md` | `docs/{server,plugin}-api.md` |

## The guard

- Command: `node scripts/check-process-references.mjs [<path>...]` (tests:
  `node --test 'scripts/*.test.mjs'`).
- Without paths it checks every tracked file plus untracked files git doesn't ignore; with paths, those
  files and the files under those directories. Each finding prints as `path:line: pattern: text`; exit
  code 1 when there are any.
- It flags decision ids (`D12`, `D1c`), `§`, `CR-<n>`, the words wave, milestone, spike and handoff
  (lower case or capitalised), milestone ids (`M0`–`M5`), track ids (`A1`, `B3`, `C2`, `H4`, `P2`, `S1`,
  `F2` and lower-case names such as `a1-perf`, `p2-replace`, `b3.spec.ts`) and process-named paths.
  ADR references ("ADR 0007", "ADRs 0003 and 0010", `docs/adr/0014-some-slug.md`) pass.
- Skipped: lockfiles, binaries, and `docs/media-manager/` through one marked line in `SKIPPED_PATHS`,
  which H6 removes when it deletes the folder.

Allowlist, with reasons:

| Entry | Reason |
|---|---|
| `scripts/check-process-references.mjs` and its test | They spell out the patterns they look for |
| `.svg`, `.ts`, `.tsx` lines with `d=` or `<path` (milestone and track ids only) | SVG path data: `M` is "move to", `A` an arc |
| `'F5'`-style quoted key names in `client/src/` (track ids only) | F-keys, named in the list of keys a shortcut may never use |
| `.claude/skills/issue/SKILL.md`, `--json` lines (process words only) | A GitHub CLI field name |

## Vocabulary

To be filled in.

## Counts

To be filled in.
