# Track B3 (M4) handoff: delete, Trash and download

Branch `mm/b3` (from `6cf589b`), not pushed. Brief: [B3.md](B3.md); rules: [M4-wave-B.md](M4-wave-B.md).

## 1. What works

| Area | Where | Try it |
|---|---|---|
| **`items.delete`** (taken over from A3, CR-6): targets `ids`, else `currentItemTargets()` (the stage item in detail, D73); nothing targeted announces "Select media to delete first". In a real folder without `fromLibrary` it runs A3's `folders.remove-from-folder` (with `ids`, A3's `removeTargetsFromFolder(ids)`). Elsewhere: Trash on → moved at once, toast "Moved N items to Trash" with Undo (8 s, Undo restores and selects them again); Trash off → the rich confirm. In the Trash (or when every target is already trashed) → permanent delete with the confirm | `features/trash/{index.tsx,actions.ts,model.ts}`, `core/data/trash.ts` | `?view=library&mock-scenario=trash`, focus a tile, `Delete` |
| **D33, Author skip, D24:** hidden-by-filters counts in the toast and confirm; an Author's foreign items are left out (`can()` per cached item, the server refuses the rest) and the toast says "· N items skipped: you can only delete your own media"; chunks of 100 with a progress toast above 100 ids; items of later chunks stay out of views that refetch between chunks | `actions.ts`, `core/data/trash.ts` | `mock-scenario=author,trash` |
| **After a removal:** the selection clears and focus moves to the item that took the first removed one's place (also from the bars and the Delete menu); detail steps on by itself from the cache (`trash` patched, or the per-id entry set to null); folder counts follow | `actions.ts` (`settleAfterRemoval`) | |
| **The Delete menu** (`DeleteButton`): inside a folder the selection bar's and the inspector's Delete open "Remove from “X”" (Del / ⌫) and "Move to Trash" or "Delete permanently…" (Shift+Del / ⇧⌫); outside a folder they delete at once. The detail More menu stays library delete (D54) | `features/trash/DeleteButton.tsx`, grants `SelectionActions.tsx`, `ItemActions.tsx` | `?view=library&folder=15`, select 2, Delete |
| **The rich confirm:** up to 5 thumbnails (+N), "Delete N items permanently?" / "Delete “title” permanently?", why it can't be undone ("removed from the server" from the Trash), where-used ("Used in N places… and lose their featured image", 4 posts with type, featured and file, "and N more", or "Not used in any post or page we know of"), notes when the usage index is building or only the first 1,000 items were checked; type-to-confirm at 25+; focus on Cancel (or the count field); Esc cancels; toast "Deleted N items permanently", no Undo | `features/trash/confirm.tsx` | Trash off, `Ctrl/Cmd+A`, Delete |
| **The Trash view** at `folder=trash`: its own bar (Back, "Trash · N items · size", Select all / "N selected · Restore · Delete permanently", Empty trash), the purge notice from `trash.days` (or the Trash-off note), square desaturated virtualised tiles with "N days left" (red at ≤ 3); the grid's selection bar hides there | `features/trash/TrashView.tsx`, grant `SelectionBar.tsx` | `?view=library&folder=trash&mock-scenario=trash` |
| **Trash selection (D80):** a click or tap focuses; `X`, Cmd/Ctrl-click and Shift-click select; Shift+arrows, Mod+A as in the grid; circles on the focused tile and on all while anything is selected (and on mouse hover); `pressTarget`/`pressPointerType`/`usePointerKind`. Arrows, Home/End, PageUp/PageDown are claimed on the document (core's `grid.move-focus` needs the grid's controller). **Enter and Space open nothing in the Trash** (detail and peek are the library's; a trashed item is read-only). Esc clears the selection, then leaves for the folder you came from, else All files (replace, D16); a folder click leaves too. `registerCenter` gives `revealItem`, `tileElement`, `focusTile` | `TrashView.tsx`, `runtime.ts` | |
| **Restore / Empty trash:** `bulkRestore` (via `restoreItems`, recorded with `beginItemWrite`, D64), items back in their folders, toast; Empty trash loops `emptyTrash` with progress and explains `skipped` | `actions.ts`, `core/data/trash.ts` | |
| **Trash row count** from `GET trash` (rev-dependent), through `setTrashRowCount()`, kept by a toolbar item that renders nothing (`TrashRuntime`, lazy); it also binds the QueryClient for the commands | `TrashRuntime.tsx`, `runtime.ts` | |
| **Inspector for trashed items (D79):** Info read-only with "In the Trash · N days left. Restore it to edit it." (batch: "In the Trash. Restore them to edit them."), no preview Open, actions Restore and Delete permanently only | grants `InfoPanel.tsx`, `BatchPanel.tsx`, `ItemActions.tsx` | focus a tile in the Trash |
| **Download:** one item → toast "Downloading “file.jpg” · 2.4 MB" and a hidden same-origin iframe on `api/library/items/<id>/download?variant=original`; several → "ZIP download isn’t available yet. Download the N files one by one? …" with "Download N", one every 0.7 s; D43: a JSON error document in the frame → "Couldn’t download “file”: <server message>" | `actions.ts`, `download.ts` | select several, Download |
| **Keys (D81):** `Backspace` / `Shift+Backspace` registered by copying core's two `Delete` rows (same command, args, label, group) | `index.tsx` | |
| **Commands:** `trash.open` "Go to Trash" (also while the Trash is off but not empty), `trash.restore` "Restore from Trash" (`{ ids? }`), `trash.empty` "Empty trash", all group Files; `items.download` needs a target | `index.tsx` | |
| **Phones:** the Trash bar's actions become icon buttons (labels stay as names), the size total goes, tiles min 104 px | `Trash.module.css` | |

## 2. Tests and gate

Added: `features/trash/{model.spec.ts,delete,trashView,confirm,deleteMenu,download,author,inspector}.browser.spec.tsx`, `core/data/trash.spec.ts`, `e2e/support/b3.ts`, `e2e/mock/b3.spec.ts`, `e2e/mock/b3-touch.webkit.spec.ts`, `e2e/live/b3.spec.ts` (uploads its own PNGs through `wp/v2/media`, switches `trash=on` with the dev variant route, waits for bootstrap's `site.trash.enabled`, deletes its uploads and resets the variant in `afterEach`).

| Step | Result |
|---|---|
| `npm ci`, `npm run check`, `npm run typecheck -w client -w server -w e2e`, `npm run build` | pass |
| `npm run test -w server` | 828 passed |
| `npm run test -w client`, twice | 1419 passed, **3 failed** both runs: the three other-track specs in CR-1 (they assert Delete/Download are "not built yet"). With CR-1 applied they pass (checked) |
| `npm run budget -w client` | within budget: **149.99 kB** (see §3) |
| `npm run build -w plugin`, `dev/run up test`, `dev/run seed small`, `dev/run test plugin-static` | pass |
| `dev/run test e2e-mock` | 121 passed, **1 failed**: A2's "More menu … Esc layering" axe check (CR-2: Mantine's red Delete item fails AA now that Delete is enabled). B3's own: 30/30 (mock + WebKit) |
| `dev/run test e2e-live` | 51 passed, 2 skipped, **1 failed**: the same A2 axe check (CR-2). B3 live: 4/4 |
| `dev/run down` | done, volumes kept |

## 3. Bundle (D82, B3 share 0.20 kB)

| | Initial media-manager chunk (gzip) |
|---|---|
| Before (`6cf589b`) | 148,721 B |
| After (branch) | **149,986 B (+1,265 B)** |
| After, with B3's lazy chunks stubbed out (own eager code only) | 149,154 B (**+433 B**) |
| Rolldown common-chunk splitting caused by the new lazy chunks | +832 B (`renditions`, `notifications.store`, `announce` leave `MediaManagerApp`) |

Own eager code: `features/trash/index.tsx` (commands' thin wrappers, Backspace rows, two lazy wrappers, the toolbar item) plus one line in `SelectionBar.tsx`. Over the share by 0.23 kB. Tried: moving `can()` behind a lazy indirection (no gain: it was in the initial chunk already), registering the commands from a start-up lazy chunk (own code −0.5 kB, but more splitting, and commands not there synchronously; dropped), keeping DeleteButton's and model's imports minimal and completing chunk groups (TrashRuntime imports the registry), which removed `registry`/`toast`/`bindings` splits. The remaining splitting is the orchestrator's (no `vite.config.ts` change here).

Lazy chunks: TrashView 4.17 kB, trash actions (with confirm, download, model) 5.10 kB, TrashRuntime 0.35 kB, DeleteButton and model as small shared chunks; SelectionActions 1.31 kB (+0.06), Panel 23.07 kB.

## 4. Grants used

- `features/folders/index.tsx`: removed A3's `implementCommand('items.delete', …)` only (`7218d10`).
- `features/grid/SelectionBar.tsx`: hidden at `folder=trash`; `SelectionActions.tsx`: Delete through `DeleteButton` (`ed92361`, `83590ea`).
- `features/inspector/info/ItemActions.tsx`: Delete through `DeleteButton`; `TrashActions` (Restore, Delete permanently) for trashed items and batches (`f88c867`, `d828034`).
- `features/inspector/{InfoPanel,BatchPanel}.tsx`: read-only and the notice for trashed items; no preview Open; the batch panel counts the Trash view as trashed before items load (`f88c867`, `0f4a7c5`, `954cc7b`).

## 5. Change requests

**CR-1, three specs that assumed B3 unbuilt** (A1's `grid/toolbar.browser.spec.tsx`, A2's `detail/edges.browser.spec.tsx` and `detail/more-menu.browser.spec.tsx`). Verified: with this diff all three pass.

```diff
--- a/client/src/media-manager/features/detail/edges.browser.spec.tsx
+++ b/client/src/media-manager/features/detail/edges.browser.spec.tsx
@@ -247,11 +247,11 @@ describe('the More menu', () => {
-    // Move to folder is A3's (folders.move-to); deleting outside a folder is
-    // B3's, and the inspector (Edit image) is mocked out in this file.
+    // Move to folder is A3's (folders.move-to), Delete B3's; the inspector
+    // (Edit image) is mocked out in this file.
     expect(disabled(/^Move to folder/)).toBe(false)
     expect(disabled(/^Edit image/)).toBe(true)
-    expect(disabled(/^Delete/)).toBe(true)
+    expect(disabled(/^Delete/)).toBe(false)
--- a/client/src/media-manager/features/detail/more-menu.browser.spec.tsx
+++ b/client/src/media-manager/features/detail/more-menu.browser.spec.tsx
@@ -46,12 +46,16 @@ vi.mock('../inspector', () => ({
-// The folders feature implements folders.move-to and items.delete; the spies
-// below take their place.
+// The folders feature implements folders.move-to, the trash feature
+// items.delete; the spies below take their place.
 vi.mock('../folders', async (importOriginal) => ({
   ...(await importOriginal<typeof import('../folders')>()),
   register: () => {},
 }))
+vi.mock('../trash', async (importOriginal) => ({
+  ...(await importOriginal<typeof import('../trash')>()),
+  register: () => {},
+}))
--- a/client/src/media-manager/features/grid/toolbar.browser.spec.tsx
+++ b/client/src/media-manager/features/grid/toolbar.browser.spec.tsx
@@ -58,17 +58,17 @@ describe('the selection bar', () => {
-    // Move to folder is A3's (folders.move-to). Edit details is the
-    // inspector's, mocked out in this file; B3 downloads and deletes.
+    // Move to folder is A3's (folders.move-to), Download and Delete B3's.
+    // Edit details is the inspector's, mocked out in this file.
+    for (const name of ['Move to folder', 'Download', 'Delete']) {
+      const button = within(bar).getByRole('button', { name })
+      expect(button.getAttribute('aria-disabled')).not.toBe('true')
+    }
     expect(
       within(bar)
-        .getByRole('button', { name: 'Move to folder' })
+        .getByRole('button', { name: 'Edit details' })
         .getAttribute('aria-disabled'),
-    ).not.toBe('true')
-    for (const name of ['Edit details', 'Download', 'Delete']) {
-      const button = within(bar).getByRole('button', { name })
-      expect(button.getAttribute('aria-disabled')).toBe('true')
-    }
+    ).toBe('true')
```

**CR-2, `features/detail/DetailBar.tsx` (A2; B6 holds a CSS grant there): the danger menu item fails AA in light** now that Delete is enabled (Mantine's red label on white, axe `color-contrast` in A2's e2e). Use the theme's danger colour, as B3's own menu does. Verified with e2e-mock (A2 detail specs pass).

```diff
@@ -223,7 +223,12 @@ function CommandItem({
-      color={danger ? 'red' : undefined}
+      // The theme's danger colour: Mantine's red fails AA on light menus.
+      style={
+        danger
+          ? ({ '--menu-item-color': 'var(--danger)' } as React.CSSProperties)
+          : undefined
+      }
```

**CR-3 (optional), wording:** `folders.remove-from-folder` outside a folder still says "Not available yet" (A3's `removeAvailability`, left as is: the grant was removal only). "Only inside a folder" would read better in the palette.

**CR-4 (orchestrator):** the common-chunk splitting in §3 (and B2's same finding) would go with a Rolldown chunking setting at integration.

## 6. Deviations

- `items.delete` stays available with nothing targeted, so the key announces "Select media to delete first" (system.md §7); the palette therefore always offers Delete. `items.download` does need a target, as the brief says.
- `Shift+Delete` / `Shift+Backspace` in the Trash delete permanently, with the confirm (system.md §2 lists "—"); harmless and consistent with the inspector's Delete permanently.
- Enter, Space and double-click open nothing in the Trash (my call, the brief left it open).
- Trash-view Restore doesn't select the restored items (they leave the view); Undo of Move to Trash does select them again.
- `GET trash` runs whenever bootstrap has a site, not only with the Trash on, so "Go to Trash" stays reachable for items trashed before MEDIA_TRASH was turned off.
- Initial-chunk share exceeded (§3).

## 7. final-reviewer

Fixed: (1) focus fell to `<body>` after Restore from the Trash bar and Move to Trash from the Delete menu — both now count as the centre, and a free focus moves to the successor; (2) items of later chunks reappeared mid-run in >100-item runs — `holdRemoved` strips them from refetched collections until their chunk is done (unit test); (3) the confirm's where-used block is left out when nothing was checked (Empty trash from outside the Trash), "index is building" only when it is, "Checked the first 1,000 items" beyond; (4) the Trash grid refocuses the focused tile after a re-layout; (5) one permanent Trash Esc layer (clears, then leaves), so it never jumps above sheets opened later; (6) the batch panel is read-only in the Trash before items load; (7) the "nothing deleted" toast names skipped items; tests added for detail-mode Delete (Trash on and off) and focus after the bar and menu paths. Also from the helpers: the Delete menu didn't open (Tooltip swallowed Menu.Target's click) — the trigger is now the button itself (`trigger.target`). Not acted on: Delete's availability with no target and Shift+Delete in the Trash (recorded in §6).

## 8. Check on the iPad

1. In a folder, select 2 and tap the bar's Delete: the menu opens, both choices work by tap; ⌫ / ⇧⌫ shown as hints; Esc closes only the menu.
2. Magic Keyboard: ⌫ removes from the folder, ⇧⌫ deletes from the library (Trash or confirm); in text fields ⌫ only edits.
3. Trash: first tap focuses only; tap the circle to select; circles show on all while selecting; trackpad click then arrows move the focus; Esc twice leaves.
4. After Restore / Move to Trash the keyboard still works (focus on the next tile).
5. The confirm at 25+: the count field gets the on-screen keyboard and the button enables on the exact count.
6. Download of one and of several from Safari (hidden-iframe downloads; check Safari asks once and saves each).
7. The Trash bar on a phone width: icon buttons only, nothing overflows; desaturated tiles regain colour when selected.

## 9. Changelog lines (proposed)

- Delete media from the library: to the Trash with Undo when the site has one, otherwise after a confirm that shows where the files are used.
- A Trash view with Restore, Delete permanently and Empty trash, and a read-only inspector for trashed media.
- Inside a folder, Delete offers Remove from folder or Delete from library; Backspace works like Delete.
- Download one file, or several one after another.

## 10. Open questions

1. Delete's palette availability with nothing targeted (§6): keep the announcement, or make it need a target like Download?
2. Should Shift+Delete in the Trash do nothing, as the spec's table says?
3. Peek in the Trash (Space) for a closer look at a trashed picture: wanted?

## 11. Commits

7218d10 refactor(folders) · 6f2f2ef feat(trash) · ed92361 feat(grid) · f88c867 feat(inspector) · ef2ddbd fix(trash) · 83590ea fix(grid) · d828034 fix(inspector) · a324691 test(trash) · 8a60fce test(e2e) · d2d6137 fix(trash) · 0f4a7c5 fix(inspector) · 7cc2ba5 fix(trash) · 954cc7b fix(inspector) · this note.
