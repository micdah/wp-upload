# Behaviour

What the media manager's UI does, and why, for someone about to change it. The code and its tests are the
detailed reference; this document records the rules that hold the UI together and the reasons that aren't
obvious from the code. How the parts are built is in [architecture.md](architecture.md).

## The model: one collection, many views

- **The collection** is the current folder (All files, Uncategorized, a FileBird folder, or the Trash) with
  its search, filters and sort, in the order the plugin returns. The grid, the filmstrip, stepping in detail
  mode, quick peek and Save & next all walk this same list. Detail mode never walks only the selection.
- **Focus** is one item, the keyboard position. **Selection** is a set of items plus an anchor for ranges.
  They are separate on purpose: you can look at items one by one without losing a selection.
- **Targets.** An action applies to the selection, or to the focused item when nothing is selected. The
  inspector shows the same targets, so with nothing selected it follows the focus. In detail mode the
  inspector and every "current item" command (`M`, `Delete`, `A`, `E`, the More menu) act on the item on
  stage, never on a selection you can't see; bulk actions stay in the grid's selection bar.
- **Bulk actions include hidden items.** Changing filters or sort keeps the selection, and actions apply to
  every selected item, also those the filters now hide; the selection bar and confirms say so ("12 selected
  · 3 hidden by filters"). Changing folder clears selection and focus.
- **URL state.** Everything worth sharing or going Back to is a query parameter: `folder`, `q`, `type`,
  `alt`, `size`, `orient`, `month`, `sort`, `layout`, `density` and `item` (detail mode). Only entering
  detail pushes a history entry; stepping, filtering and changing folder replace it, so Back always returns
  to the grid you came from. `?item=` is a deep link. An item the current view doesn't contain opens with
  "Not in this view" and no stepping, because the filters are never changed behind your back.

## Selection and focus

| Input | Effect |
|---|---|
| Arrows, `Home`/`End`, `PageUp`/`PageDown`, a plain click or tap | Move the focus only |
| `X`, `Ctrl/Cmd`+click, a click or tap on the check circle | Toggle that item, and focus it |
| `Shift`+arrows, `Shift`+click | Select the range from the anchor; a focus-only move takes the anchor with it |
| `Ctrl/Cmd+A` | Select the whole collection |
| `Enter`, double-click, double tap | Open detail mode |
| First `Esc` | Clear the selection |
| Second `Esc`, or a click on empty grid space | Clear the focus too; the inspector shows the folder summary, and the next arrow resumes from the item that was focused |

Why clicks don't select: pointer and keyboard work alike, so looking at an item never changes the
selection, and on an iPad, where a tap is the only pointer input, the check circle is how you select. The circle shows on the focused tile, on every tile while anything is selected, and on hover with a
mouse. The filmstrip follows the same rules, relative to the item on stage.

Entering, stepping and leaving detail move the focus, never the selection; after leaving, the focused tile
is the last item viewed. While the keyboard is in another region (inspector, folder tree), the focused tile
keeps a quieter ring, so it is clear which item the inspector and "current item" commands use.

## Keyboard

Shortcuts are listed in the app's `?` sheet, which is built from the live key map, and every command is in
the `Ctrl/Cmd+K` palette.

| Keys | Where | Action |
|---|---|---|
| Arrows, `Home`, `End`, `PageUp`, `PageDown` | grid | Move focus (`Shift` extends the selection) |
| `←` / `→` | detail | Previous / next item; stops at both ends with a nudge and an announcement |
| `X`, `Ctrl/Cmd+A`, `Esc` | grid | Toggle, select all, clear (see above) |
| `Enter`, `Space` | grid | Open detail; quick peek |
| `Esc`, `G` | detail | Back to the grid |
| `+` / `-`, `L` | grid | Thumbnail size; justified or square layout |
| `Z`, `+` / `-`, `Space` | detail | Zoom Fit ↔ 100 %; zoom steps; play or pause video and audio |
| `F`, `I` | any | Toggle the folder column; the inspector |
| `E`, `A` | any | Edit image; jump to the alt text |
| `N`, `R`, `M`, `ContextMenu` | grid (`M` anywhere) | New folder, rename folder, move to folder, folder menu |
| `U` | any | Upload files |
| `Delete` / `Backspace` | any | Move to Trash, after a small confirm |
| `Shift+Delete` / `Shift+Backspace` | any | Delete permanently, after the full confirm |
| `?`, `Ctrl/Cmd+K`, `Ctrl/Cmd+Z` | any | Shortcut sheet, command palette, undo the last change |

Components keep their own keys: the folder tree (arrows, `Home`/`End`, `Enter`/`Space`), the alt field
(`Enter` and `Shift+Enter` for Save & next), the image editor (`Enter`, `Esc`, undo and redo, arrows on the
crop box), menus and the palette.

**The layout rule.** Shortcuts match `event.key` and use only keys that are typed without modifiers on both
US and Danish keyboards: letters, digits, `, . - + ?`, named keys, and `Ctrl/Cmd` with a letter or `Enter`.
Never `[ ] { } \ | @ $ ~` (they need AltGr on a Danish keyboard), F-keys, or Alt/AltGr combinations. The
key map asserts this when bindings are registered, and tests check every binding against a US and a Danish
event matrix. `Backspace` aliases `Delete` because the iPad's Magic Keyboard has no forward Delete, and
`Cmd+Backspace` would break the rule (a modifier only with a letter or `Enter`).

**Where keys go.** One dispatcher handles global keys, registered with `registerBindings`. It ignores IME
composition, AltGr and Alt, text fields (except `Esc` and `Ctrl/Cmd+Enter`), open modals, menus and
listboxes, and anything under `[data-mm-local-keys]`. A component that owns a key either sits under that
attribute or claims the key with `preventDefault()`.

**Single-key shortcuts** work page-wide and can't be turned off or remapped. That is a known gap against
WCAG 2.1.4 (speech input can trigger them by accident), accepted for now; a switch to turn them off is the
intended fix.

## Esc and layers

`Esc` closes the innermost layer first: an open field, menu, popover, dialog, peek, the editor, then detail
mode, then the selection, then the focus. Layers register through `useKeyLayer`. Some specifics:

- A hover tooltip is not a layer: the same `Esc` hides it and still does its job.
- `Esc` in the folder tree returns the keyboard to the grid's focused tile; a second `Esc` there clears the
  selection.
- `Esc` in an inspector field first reverts unsaved text and stays; the next `Esc` gives the keyboard back
  to the centre (the focused tile, the stage in detail mode, or the crop box while editing). Inside the
  inspector sheet on small screens the centre is under the scrim, so the field is only left.
- There is one centre overlay at a time (peek, detail, the editor).

## Undo

- Every undoable change shows a toast with Undo. The toast's timer pauses while it is hovered or has focus.
- After the toast closes, the newest undoable change stays undoable with `Ctrl/Cmd+Z` and from the palette
  ("Undo: <the toast's message>") until the next undoable change replaces it. Older toasts' Undo goes with
  them. In a text field, `Ctrl/Cmd+Z` is the field's own undo.
- **Undo never writes over a later change.** A kept Undo is retired by any later write to its items or
  folders: the app's own at once, someone else's once a refetch shows different values. And every Undo
  that writes back captured values first reads the current ones and leaves alone what changed since, saying
  so ("Undid 35 of 40 items; 5 were changed since"). Logging out forgets it.

## Delete, Trash and download

- **`Delete`** moves the targets to the Trash after a small confirm, everywhere, inside a folder too. With the
  Trash off (`MEDIA_TRASH` not set in WordPress), or on items already in the Trash, it deletes nothing and
  says why ("Trash is off — use Shift+Delete to delete permanently"); menus and the palette don't offer it.
- **`Shift+Delete`** deletes permanently, with the Trash on or off, after a confirm that shows thumbnails
  and where the items are used, and asks you to type the count for 25 items or more.
- **Remove from folder** has no key, so `Delete` means the same everywhere. It is in the Delete button's menu inside a folder, in detail's More menu and in the palette.
- **The Trash view** is `folder=trash`. A click focuses and the usual keys select. A trashed item's
  inspector is read-only (Info, Usage), and its actions are Restore and Delete permanently; `Space` peeks at
  it. Empty trash counts what is actually left when you confirm.
- **Download** saves one file per item through the server, under its real name. There is no ZIP.

## Uploads

- **Start** by dropping files anywhere (a full-window overlay names the destination), the Upload button, or
  `U`. Files go into the open folder; in All files, Uncategorized or the Trash they go to Uncategorized.
- **Pending tiles** appear at once at the top of the destination folder's view, sized from the file's real
  dimensions, unless a type filter or search would exclude them. They are visual only (no id exists until
  WordPress has the item), so they can't be focused or selected: **the upload tray is the keyboard
  surface** for cancel and retry. Once WordPress has the item, the tile becomes a normal tile in its sorted
  place.
- **Phases:** waiting, uploading, "Waiting for the server…" (the server's shared limit is full), processing
  (WordPress is making the smaller sizes; after 8 s it says busy sites can take minutes), done or failed.
  Type and size limits from WordPress reject files before upload, without Retry.
- **Duplicates: ask first.** A file the server reports as a likely duplicate pauses in its tray row and asks
  Upload anyway / Skip, with the match's name, thumbnail and a link; several offer "Apply to all remaining
  duplicates". The other files keep uploading.
- **Parallel uploads** is a per-browser setting, bounded by the server's limit. Closing the tab doesn't stop
  files that have reached the server. When a session expires mid-upload, the affected files are re-checked
  after login instead of failing. A finished batch is announced ("Upload done: 12 files uploaded").

## The inspector and editing

- **Info** for no item (the folder summary, alt-text coverage, "Start alt-text pass"), one item (preview,
  fields, File / Camera / Sizes), or several ("Editing N items" with Mixed values and Replace or Append for
  the description). Above 1,000 items, Mixed values reflect the first 1,000; writes reach every item.
- **Autosave:** Unsaved → Saving… → Saved, or "Not saved · Retry". `Ctrl/Cmd+Enter` commits. Typed text
  survives re-renders and refetches.
- **Save & next** in the alt field: `Enter` saves and moves to the next item, keeping focus in the field;
  `Shift+Enter` goes back. At the end it steps back to the nearest earlier item still missing alt text. `A`
  is unavailable on items without alt text (PDF, video, audio).
- **Usage:** where the item is used, a featured-image warning, and attach or detach through a post picker
  (published posts only). Places in posts you can't read are only counted ("Used in 2 places you can't
  view"), and a parent post you can't read shows as "A post you can't view".
- **The image editor** covers the centre and the filter bar. Crop (ratios, W × H and X, Y fields, handles,
  arrow keys), rotate, flip, scale, "Apply to" (all sizes, thumbnail only, all but the thumbnail), undo and
  redo, then Save in place with Undo; also Restore original, Regenerate thumbnails and Replace file (same id
  and URL). It asks before discarding unsaved edits when you change folder or use Back or Forward. Before
  the first edit of a GIF it warns that an animated GIF keeps only its first frame.
- Changes elsewhere show a brief "just changed" flash on a tile; your own saves don't.

## Folders

- The column lists All files, Uncategorized and the FileBird tree, with direct or nested counts, search that
  keeps ancestors visible, and create, rename (duplicate names become "Name (1)", explained in a toast),
  delete (files move to Uncategorized) and a context menu (right-click or the `ContextMenu` key).
- **Moving media:** drag tiles or the selection onto a folder, or `M` for a searchable Move to… dialog. Both
  have Undo.
- **Every drag has a non-drag way:** Move up / Move down in the folder menu reorder a folder among its
  siblings; Folder options sets the column width (narrow, default, wide); the editor's X and Y fields place
  the crop. A menu item that is off stays reachable by the arrow keys and gives its reason as its
  description.
- **FileBird Lite** shows folders in FileBird's manual order (drag to reorder); sorting by name and colours
  are Pro features, offered only when Pro is detected. **Per-user mode** shows your own folders read-only
  with a notice. **Without FileBird** there is no folder UI at all.
- On a desktop the toolbar shows the current folder's path, also while the column is open.

## Permissions and states

- **Before the app:** a login screen; then the plugin check, which may show onboarding (plugin missing), a
  blocking screen (plugin too old or too new, or a WordPress user without `upload_files`), or "WordPress
  unreachable" / "password rejected".
- **Plugin update available:** the app runs; a toolbar icon that can't be dismissed opens the versions,
  what's new, the download and the install steps (the phone's More menu has the same). A dismissible banner
  returns when the bundled plugin version changes.
- **Author:** a banner; other users' media is read-only with a lock notice. A mixed selection acts on the
  user's own items only and says how many stay unchanged. Every mutation goes through `can()` and
  `partition()` first, so a refused action is disabled with its reason rather than failing.
- **Offline** (WordPress unreachable): a banner with retry and back-off, cached browsing, mutations disabled.
  Typed text stays and can be saved once WordPress answers again.

## Responsive layout

| Width | Layout |
|---|---|
| ≥ 1200 px | Folder column, grid and inspector side by side |
| 900–1199 px | The inspector starts collapsed (an iPad in landscape too); opening it is remembered |
| 600–899 px | Folders become a drawer (opening a folder closes it), the inspector an overlay sheet |
| < 600 px | One column: the inspector is a bottom sheet, detail is full screen with swipe, search collapses to an icon, Log out and the plugin update are in the More menu; no palette button on touch |

## Accessibility

The target is WCAG 2.2 AA. Axe runs in both colour schemes at every end-to-end checkpoint; keyboard-only,
focus-order, screen-reader-semantics and display-adaptation specs cover what axe can't. What a change must
keep:

- **Structure:** the grid is an ARIA grid with a roving tabindex and `aria-selected`; the folder tree an
  ARIA tree; the wordmark is the page's `h1` (visually hidden below 1200 px) and the panels have `h2`s; every
  screen has a `main` landmark.
- **Announcements** go through one polite live region (`announce()`): selection counts, mode changes,
  saves, refusals with their reason, finished uploads. A message can append instead of replacing, so a
  failure's reason isn't lost under a summary.
- **Focus** is never lost or hidden: dialogs and menus return it to their opener; after a move the moved
  row takes it; the tray and toasts publish their heights so focused fields scroll clear of them; forced
  colours get an outline wherever a focus ring is a box shadow.
- **No drag-only actions** (above) and nothing time-limited without a way around it (Undo after the toast).
- **Contrast** is AA for text and 3:1 for focus and selection rings in both schemes; colour is never the only
  signal (selection also shrinks the image and shows a check).
- Reduced motion turns the morph into a cross-fade and stops the skeleton shimmer.

The known exception is single-key shortcuts (above).

## iPad

The app is used on an iPad Pro with a Magic Keyboard and trackpad, and iPadOS Safari behaves differently
from desktop browsers in ways that shaped the code:

- **No `user-select: none` on anything clickable or focusable.** A trackpad click arrives as a plain mouse
  event, and the page only becomes the keyboard's first responder through WebKit's text interaction, which
  WebKit refuses over `user-select: none`. With the chrome unselectable, no shortcut reached the page. So
  chrome is marked `data-mm-no-select` (`noSelectProps`), which cancels `selectstart` and drops selections
  that end up there; only decorative icons inside buttons may be unselectable.
- **Taps are reported as mouse clicks,** and WebKit may aim a tap's click at a nearby clickable element. The
  pointer type and the element pressed come from the `pointerdown` (`pressTarget`, `pressPointerType`), and
  double taps use `isDoubleTap`. Never move or remount what the user is pressing.
- **Native pan, and no pinch from the trackpad.** iPadOS sends the page no events for a trackpad pinch (it
  stays Safari's page zoom) and doesn't pass `Cmd` to wheel events. So the stage zooms with a double click or
  double tap (Fit ↔ 100 % around the pointer), `Z` and `+`/`-`; desktop browsers also get `Cmd/Ctrl` with
  the wheel or a pinch. A zoomed picture pans with the browser's own scrolling, which stops at the edges and
  feels native; at Fit a horizontal swipe is left to the browser, so swiping back closes detail.
- **The page never scrolls or overscrolls vertically** (`pageOverscroll`): the shell is fixed height and its
  regions scroll themselves. Without this, a two-finger scroll over the chrome rubber-banded the page and a
  tap during the bounce was lost. Scrollers use `overscroll-behavior: contain` and are
  `position: relative`, so visually hidden text can't escape them.
- `touch-action: manipulation` on controls, `none` only on surfaces the app drags itself.
- No `flushSync` inside React lifecycles.
- To debug on a device, the mock build accepts `?mock-keylog` and `?mock-gesturelog`, which show the key and
  gesture events the page receives.
