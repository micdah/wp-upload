# B1 handoff: image editor (M4, wave B)

Branch `mm/b1`, from `6cf589b` (local `feature/media-manager`). Brief: [B1.md](B1.md), rules: [M4-wave-B.md](M4-wave-B.md).

## 1. What works

All nine deliverables of the brief.

- **Geometry** (`features/editor/session.ts`, pure). It holds the session: rotation, flips, the crop in oriented pixels of the `url` file, the ratio, scale as a factor, "apply to", and undo/redo history.
  - Ratios: Free, Original, 1:1, 4:3, 3:2, 16:9, with the portrait swap.
  - Limits: the crop is at least 50 screen px and stays inside the picture. A corner drag with a ratio follows the side that changed more.
  - `toEditRequest()` reduces any mix of rotations and flips to one `rotate` plus an optional `flipH`, then the `crop`, then the `scale`. Crop edges round one by one; the scale is proportional within 1 px; the prototype's `except-thumbnail` becomes `nothumb`.
- **Canvas** (`Canvas.tsx`). Opens when the Edit tab shows one raster image (`site.imageEditor.mimes`) whose `can('edit-image')` is ok. It calls `openOverlay('editor')` (D36) and goes back to the tab open before (`tabs.ts`).
  - Layout: 48 px padding, L corners and edge bars, a dimmed outside, thirds, the size pill. Hit areas are 32 px, or 44 px with a coarse pointer.
  - Top bar: Cancel, the file name, "W × H → W × H", Undo, Redo, Save.
  - Rotate and flip animate, and are instant under reduced motion.
  - Pointer: drags use refs and rAF, with no React state per move. `touch-action: none` is only on the box and handles.
  - Keys:
    - arrows move the box (Shift ×10); Mod+arrows resize it from the bottom-right;
    - history records once the keys are quiet for 400 ms;
    - Enter saves, Esc cancels (an `editor` key layer, and the box itself);
    - Mod+Z, Mod+Shift+Z and Mod+Y undo and redo locally.
  - A document capture listener (`keys.ts`) claims every key that would act on hidden items. F, ?, Tab, Esc, Mod+K, I and E pass; I and E reach the leave guard.
- **Edit panel** (`Panel.tsx`):
  - for one editable image: the full tool table;
  - the other states: nothing targeted; several items (Edit "…" and Regenerate thumbnails (N)); SVG, other kinds and unsupported image types (Replace only); PDF (plus Regenerate preview); Author (a lock naming the uploader, tools listed as unavailable); Trash (D79: "This item is in the Trash, so editing is unavailable. Restore it to edit it.", no canvas, no File section); and unavailable (offline, needs plugin, still processing), which shows the reason and the File section.
  - `setEditUnsaved(isDirty)`. The File section is disabled with "Save or cancel your edits first." while edits are unsaved.
- **Save as a job** (`actions.ts`, `core/data/editor.ts`):
  - `expectedModified` is the `modifiedAt` the session started from. The session follows the item while it is clean, for example after a regenerate.
  - The "Saving edits…" card shows progress. `jobs?ids=` is polled every 1.5 s, with backoff on failed polls and no client timeout.
  - `beginItemWrite` starts with the request and ends when the job settles, before `applyJobItem` (D64). The image's collections are then invalidated.
  - Success: the canvas closes, and a toast says "Saved — N sizes regenerated" (or "Thumbnail saved") with Undo, which runs `edit/undo` recorded the same way.
  - Failure: "Couldn't save your edits" with Retry and Keep editing.
  - `wpu_stale`: "The image changed elsewhere", with Start over.
  - `details.applied`: closes, refetches and never retries (D48).
  - `not_found`: "Lost track of your save", refetched.
  - `urlChanged`: the toast says the URL changed (D19, D20).
- **File maintenance:**
  - Restore original: a confirm, then progress in place.
  - Regenerate: one item, indeterminate; several, "N / M", 1000 per job (D24), with failures summarised. An SVG's `wpu_unsupported_type` counts as skipped.
  - Replace: a Pragmatic external drop zone (`data-mm-drop-zone`) or "choose a file". The MIME type and the size (`site.upload.maxBytes`) are checked first. The confirm uses the D38/D51 wording and says where the item is used. Upload progress comes from an XHR (`uploadReplacement`); `wpu_mime_mismatch` and `file_too_large` are explained.
- **Discard guard:** "Discard your edits?" (Keep editing / Discard edits) through the core store's leave guard (grant): Cancel, Esc, another rail tab, I, E, collapsing. An unchanged session closes silently. Logout drops the session and stops the polling.
- **GIFs (D37, D78):** "Editing a GIF keeps only its first frame if it's animated. Undo and Restore original bring the animation back." It is asked before the first change of each session, for every GIF.
- **Commands** (group Edit, on `currentItemTargets()`): Regenerate thumbnails, Restore original and Replace file (`editor.regenerate`, `editor.restore-original`, `editor.replace-file`).
  - Each is unavailable with a reason; also while edits are unsaved.
  - From the palette, a progress toast stands in for the panel's in-place progress.
  - Replace opens the file picker within the key press that ran it.
- **Mock faults** (`mocks/handlers/editor.ts`): `stale`, `error`, `lost`, `applied`, `slow` and `url-changed`, per route or any.
  - In code: `failNextImageJob()`.
  - In the page: `window.wpuMockEditor.failNext(fault, route)`.
  - For a feel review: `?mock-editor-fault=<fault>`, which sticks for the tab.

Try it: `./?view=library&mock-job-speed=1`, click an image, press `E`. Error states:

- `./?view=library&mock-editor-fault=stale`
- `./?view=library&mock-editor-fault=slow`

`mock-editor-fault` stays on for the tab until a test calls `wpuMockEditor.clear()`.

## 2. Tests and gate

Tests added:

- unit:
  - `session.spec.ts`: a pixel model; every rotate/flip sequence of up to four steps with a crop; ratios; clamping; rounding at the preview's scale; scale; `isDirty`; history;
  - `keys.spec.ts`;
  - `core/data/editor.spec.ts`: polling, the write record, outcomes, regenerate chunks;
  - a store spec case for the guard and the viewport;
- browser: `editor.browser.spec.tsx` (13 tests) and `maintenance.browser.spec.tsx` (9 tests);
- e2e:
  - `e2e/mock/b1.spec.ts`: crop, rotate, flip, scale, save, Undo, Restore, Regenerate (one and several), Replace, the discard guard, stale and failed saves; both schemes, with axe;
  - `e2e/mock/b1-touch.webkit.spec.ts`: iPad profile; box and handle drags, no selection, no scroll;
  - `e2e/live/b1.spec.ts`: edit, Undo, crop, Restore original; it restores in `afterEach`.

| Step | Result |
|---|---|
| `npm ci` | ok |
| `npm run check` | ok (590 files) |
| `npm run typecheck -w client -w server -w e2e` | ok |
| `npm run build` | ok |
| `npm run test -w server` | 828 passed |
| `npm run test -w client` (three runs) | 1371 passed; 1371 passed except one failure in A3's `MoveDialog.browser.spec.tsx` ("ignores a click on Current…") in run 2 (unrelated; 3 isolated reruns of that spec and a third full run were green) |
| `npm run budget -w client` | 149.11 kB of 150 kB, within budget |
| `npm run build -w plugin` | ok |
| `dev/run up test`, `dev/run seed small` | ok |
| `dev/run test plugin-static` | ok |
| `dev/run test e2e-mock` | 112 passed |
| `dev/run test e2e-live` | 50 passed, 2 skipped (A2's More-menu tests, already skipped) |
| `dev/run down` | done (volumes kept) |

## 3. Bundle

| | Initial media-manager chunk (gzip) |
|---|---|
| Before (`6cf589b`) | 148.72 kB |
| After | **149.11 kB (+0.39 kB; share 0.15 kB)** |

The +0.39 kB, measured by stubbing parts out:

- 0.08 kB: the core store grant (the leave guard).
- 0.17 kB: A4's `registerEditPanel`, which was tree-shaken until it had a caller.
- About 0.14 kB: my wiring (`index.tsx`: one `lazy()` import, its preload list, `EditorOverlay`).

Lazy: one chunk, `lazy-*.js`, 18.17 kB gzip (canvas, panel, actions, session, data layer, runtime), plus `lazy-*.css`, 3.1 kB.

What I tried. Rolldown gives every module shared by the initial chunk and a lazy chunk its own chunk per set of importers.

- My first layout had three lazy entries (Panel, Canvas, runtime). They imported the inspector index, `core/keymap/dispatch` and `core/ui/noSelect`, and split 11 small chunks off the initial one: 151.60 kB, +2.9 kB.
- Fixes:
  - one lazy entry;
  - `setEditUnsaved` and `registerEditPanel` from `features/inspector/bridge`;
  - a slim copy of the focus-context read in `keys.ts`;
  - the `data-mm-no-select` attribute spelled out.
- Result: the initial chunk keeps its old layout. No kit or props injection was needed.

The lazy chunk loads when the shell mounts `EditorOverlay`, not on the first edit, because the commands live in it.

## 4. Grants used

`core/state/store.ts`, `store.spec.ts`, in separate commits:

- `fdb50ab`: `editLeaveGuard` and `setEditLeaveGuard()`. `selectInspectorTab`, `setInspectorOpen(false)` and `toggleInspector` consult it before leaving the open Edit tab; the guard may run `proceed` later.
- `b4e3d02`: `setViewport` keeps the Edit tab open across the wide ↔ compact switch while a guard is set. Wide and compact keep separate open flags, so rotating an iPad below 900 px silently dropped unsaved edits.

## 5. Change requests

**CR-1, `core/ui/icons.ts`: the editor's icons.** `features/editor/icons.ts` imports these from the package until then.

```diff
+  IconDimensions as DimensionsIcon,
+  IconFlipHorizontal as FlipHIcon,
+  IconFlipVertical as FlipVIcon,
+  IconReplace as ReplaceIcon,
+  IconRotate as RotateLeftIcon,
+  IconRotateClockwise as RotateRightIcon,
```

**CR-2, `core/perms/can.ts`: Regenerate for PDFs.** The plugin regenerates PDF previews (plugin-api §5.14), but `can('regenerate', pdf)` says `unsupported-type`. Until then `actions.ts` asks `can()` without the PDF's type (`regenerateSubject`).

```diff
   if (IMAGE_ACTIONS.has(action)) {
-    const editable =
+    const pdfPreview = action === 'regenerate' && item.mime === 'application/pdf'
+    const editable =
+      pdfPreview ||
       (item.kind === undefined || item.kind === 'image') &&
       (item.mime === undefined ||
         (site?.imageEditor.mimes.includes(item.mime) ?? false))
```

**CR-3, `mocks/fake/library.ts` `startRegenerate`: PDFs regenerate in the fake too.** Today they report `wpu_unsupported_type`.

```diff
-            if (item.kind !== 'image') {
+            if (item.kind !== 'image' && item.mime !== 'application/pdf') {
```

**CR-4, `mocks/fake/library.ts` `startEdit`: `applyTo: 'thumbnail'` keeps the main file's size** (plugin-api §5.11). Today the fake resizes the item.

```diff
-          this.finishImageChange(checked, dims.width, dims.height)
+          if (request.applyTo === 'thumbnail') {
+            this.finishImageChange(checked, checked.width, checked.height)
+          } else {
+            this.finishImageChange(checked, dims.width, dims.height)
+          }
```

**Integration notes for B6 (no diff from me):**

- While `overlay === 'editor'`, B6's `data-overlay` fades the toolbar, folder column, filter bar and detail layer and makes them inert.
  - In the design the canvas covers the filter bar's row. The shell's editor layer sits under the filter bar, so with B6's fade the canvas's top bar sits below a faded filter bar.
  - Raising the layer over the filter bar would match the screenshot.
- Below 900 px, the canvas already makes room for the sheet: 360 px on the right on a tablet, the bottom 72 dvh on a phone. It reads `[data-mm-app][data-viewport][data-inspector="open"]`.
  - Before B6, the sheet's scrim covers the canvas.

## 6. Deviations

- **The crop box claims its keys with `preventDefault()`** (arrows, Enter, Esc) instead of `[data-mm-local-keys]`, as A3's tree does. Under `data-mm-local-keys`, I and E did nothing from the focused box, so the brief's "I and E go through the discard guard" didn't work, and A4's `E` test failed.
- **One lazy chunk, loaded at shell mount** (§3), rather than separate panel and canvas chunks loaded on first use.
- **My own `runRegenerate` in `core/data/editor.ts`.** Core's `bulkRegenerate` only starts the jobs; mine also polls them and records the writes.
- **The GIF warning on a drag or nudge:** the first press only asks, and the user drags again after confirming.
- **A lost job** (`not_found`) offers Start over rather than guessing whether the edit happened.
- **An applied-but-unread save** closes without Undo, because no new `modifiedAt` is known.
- **Several selected:** Regenerate (N) counts the cached tiles of kind image among the targets.
- **Mantine's Button and ActionIcon are `user-select: none` app-wide.** I override it locally to `auto` in the canvas bar and the panel; the theme-wide fix is the orchestrator's.

## 7. Final review (`final-reviewer`, Opus, high)

Fixed:

1. A viewport change dropped unsaved edits (grant, `b4e3d02`).
2. A ratio crop couldn't shrink from a corner along one axis.
3. Undo and redo worked while saving.
4. A pending key nudge landed on a session the panel had changed (the store now flushes it first).
5. Esc in a size field applied the draft.
6. A 1 px scale-down of a wide crop was ignored.
7. The panel and the action asked different Regenerate checks for PDFs.
8. Save's permission didn't follow connectivity and skipped the item's own checks.
9. Focus was lost after Start over.
10. Esc closed the canvas while saving although Cancel was disabled.
11. The mock's sticky fault wasn't cleared.
12. The runtime comment was stale.

Not fixed:

- **A folder change or Back/Forward closes the overlay and discards edits without asking** (`Panel.tsx`, overlay-closed path). B6 makes the columns inert, but browser history isn't covered. A guard on URL changes needs core URL work: a CR for M5 if the owner wants it.

## 8. To check on the iPad

1. `E`, or the rail's Edit image, opens the canvas; the crop box has focus.
2. Arrows nudge, Cmd+arrows resize, Enter saves, Esc cancels.
3. With edits, `I` or `E` asks "Discard your edits?".
4. Drag the box and each handle with a finger. There is no text selection, the page doesn't scroll, and a pinch over the canvas stays page zoom.
5. Drag with the trackpad. After a trackpad click on the canvas's buttons, the keyboard still works (Mantine `user-select` override).
6. Rotate and flip animate smoothly. The thirds show while dragging, and the size pill shows while dragging or focused.
7. Save shows the card, then a toast with Undo; Cmd+Z after it undoes the save.
8. Turn the iPad to portrait (under 900 px) while editing. The session stays, and the sheet leaves the canvas visible (after B6).
9. Restore, Regenerate and Replace: "choose a file" opens the Files picker, and dropping from Files works.
10. Check the error states with `?mock-editor-fault=stale|error|slow`.

## 9. Changelog lines

- Crop, rotate, flip and scale an image in place from the inspector's Edit tab, with undo and redo while editing, and Undo after saving.
- Restore the original image, regenerate thumbnails (one or many) and replace a file while keeping its ID and URL.
- Palette commands: Regenerate thumbnails, Restore original, Replace file.

## 10. Open questions

1. Should a folder change or Back/Forward ask before discarding edits (§7)?
2. Should the canvas cover the filter bar, as in the design (§5)?
3. "Lost track of your save" could compare `modifiedAt` after the refetch to tell whether the edit happened. Is that worth it, or is Start over enough?

## 11. Commits

```
f16d7a8 fix(editor): no import cycle through the inspector index; I and E work from the crop box
b4e3d02 fix(state): keep the Edit tab open across a viewport change (B1 grant)
3bbd429 fix(editor): final-review findings
7c656a6 fix(editor): selectable Mantine buttons and room for the compact inspector sheet
c625062 test(editor): mock, WebKit touch and live e2e; flip names and help contrast for axe
2ed85c2 test(editor): data layer, file maintenance, commands and pointer specs
8d75fca perf(editor): one lazy chunk, and no static imports that split the initial chunk
0c1c082 feat(editor): crop canvas, Edit panel, image jobs and file maintenance
14730de feat(editor): edit session geometry and history
fdb50ab feat(state): Edit tab leave guard (B1 grant)
```

The handoff commit follows them.
