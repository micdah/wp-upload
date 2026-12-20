# Behaviour

What the media manager's UI does, for someone about to change it. The code and its tests are the detailed
reference; this document records the rules that hold the UI together. The reasons behind them, and the
alternatives that were tried, are in the [decision records](adr/README.md), linked as "ADR 0015". How the
parts are built is in [architecture.md](architecture.md).

## The model: one collection, many views

- **The collection** is the current folder (All files, Uncategorized, a FileBird folder, or the Trash) with
  its search, filters and sort, in the order the plugin returns. The grid, the filmstrip, stepping in detail
  mode, quick peek and Save & next all walk this same list. Detail mode never walks only the selection.
- **Focus** is one item, the keyboard position. **Selection** is a set of items plus an anchor for ranges.
  They are separate (ADR 0015).
- **Targets.** An action applies to the selection, or to the focused item when nothing is selected. The
  inspector shows the same targets, so with nothing selected it follows the focus. The one exception is the
  item menu opened on an item outside the selection: it acts on that item alone, and the selection stays
  (ADR 0015). In detail mode the inspector and every "current item" command (`M`, `Delete`, `A`, `E`, the
  More menu, the item menu) act on the item on stage, never on a selection you can't see; bulk actions stay
  in the grid's selection bar.
- **Bulk actions include hidden items.** Changing filters or sort keeps the selection, and actions apply to
  every selected item, also those the filters now hide; the selection bar and confirms say so ("12 selected
  · 3 hidden by filters"). Changing folder clears selection and focus.
- **URL state.** Everything worth sharing or going Back to is a query parameter: `folder`, `q`, `type`,
  `alt`, `size`, `orient`, `month`, `sort`, `layout`, `density` and `item` (detail mode). Only entering
  detail pushes a history entry; stepping, filtering and changing folder replace it, so Back always returns
  to the grid you came from. `?item=` is a deep link. An item the current view doesn't contain opens with
  "Not in this view" and no stepping; the filters are never changed behind your back (ADR 0013).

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

Clicks and taps focus, and modifiers or the check circle select (ADR 0015). The circle shows on the focused
tile, on every tile while anything is selected, and on hover with a mouse. The filmstrip follows the same
rules, relative to the item on stage.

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
| `N`, `R`, `M` | grid (`M` anywhere) | New folder, rename folder, move to folder |
| `.` | any | The item menu of the focused tile (the stage item in detail); without a focused tile, the folder menu |
| `U` | any | Upload files |
| `Delete` / `Backspace` | any | Move to Trash, after a small confirm |
| `Shift+Delete` / `Shift+Backspace` | any | Delete permanently, after the full confirm |
| `?`, `Ctrl/Cmd+K`, `Ctrl/Cmd+Z` | any | Shortcut sheet, command palette, undo the last change |

Components keep their own keys: the folder tree (arrows, `Home`/`End`, `Enter`/`Space`), the alt field
(`Enter` and `Shift+Enter` for Save & next), the image editor (`Enter`, `Esc`, undo and redo, arrows on the
crop box), menus and the palette.

**The layout rule** (ADR 0018). Shortcuts match `event.key` and use only keys that are typed without
modifiers on both US and Danish keyboards: letters, digits, `, . - + ?`, named keys, and `Ctrl/Cmd` with a
letter or `Enter`. Never `[ ] { } \ | @ $ ~`, F-keys, or Alt/AltGr combinations. The key map asserts this when
bindings are registered, and tests check every binding against a US and a Danish event matrix. `Backspace`
aliases `Delete`.

**Where keys go.** One dispatcher handles global keys, registered with `registerBindings`. It ignores IME
composition, AltGr and Alt, text fields (except `Esc` and `Ctrl/Cmd+Enter`), open modals, menus and
listboxes, and anything under `[data-mm-local-keys]`. On the button of an open menu or popover it ignores
every key but `Esc`: the button keeps focus for a moment while the popup opens. A component that owns a key
either sits under that attribute or claims the key with `preventDefault()`.

**Single-key shortcuts** work page-wide and can't be turned off or remapped, an accepted exception to WCAG
2.1.4 (ADR 0018, ADR 0019).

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
- Open menus and popovers sit above toasts, and toasts above dialogs, so a toast never covers a menu in use.

## Undo

See ADR 0017.

- Every undoable change shows a toast with Undo. The toast's timer pauses while it is hovered or has focus.
- After the toast closes, the newest undoable change stays undoable with `Ctrl/Cmd+Z` and from the palette
  ("Undo: <the toast's message>") until the next undoable change replaces it. Older toasts' Undo goes with
  them. In a text field, `Ctrl/Cmd+Z` is the field's own undo.
- **Undo never writes over a later change.** A kept Undo is retired by any later write to its items or
  folders: the app's own at once, someone else's once a refetch shows different values. And every Undo
  that writes back captured values first reads the current ones and leaves alone what changed since, saying
  so ("Undid 35 of 40 items; 5 were changed since"). Logging out forgets it.

## Delete, Trash and download

See ADR 0016.

- **`Delete`** moves the targets to the Trash after a small confirm, everywhere, inside a folder too. With the
  Trash off (`MEDIA_TRASH` not set in WordPress), or on items already in the Trash, it deletes nothing and
  says why ("Trash is off — use Shift+Delete to delete permanently"); menus and the palette don't offer it.
- **`Shift+Delete`** deletes permanently, with the Trash on or off, after a confirm that shows thumbnails
  and where the items are used, and asks you to type the count for 25 items or more.
- **Remove from folder** has no key. It is in the Delete button's menu inside a folder, in detail's More
  menu, in the item menu and in the palette.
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
  files that have reached the server, and a failed upload is finished rather than duplicated on retry
  (ADR 0006). When a session expires mid-upload, the affected files are re-checked
  after login instead of failing. A finished batch is announced ("Upload done: 12 files uploaded").
- **Leaving the page.** While files are still only in this browser (checking, waiting for you, queued or
  sending), the tray says to keep the page open and the browser asks before the page closes or reloads. Once
  every file is on the server, the tray says the page may close. iPad Safari often skips the browser's
  question, so the tray's line is the reliable signal.
- **Reconnecting** (ADR 0006). The server lists its uploads, running or finished in the last 10 minutes.
  After a reload the tray and the pending tiles come back for them; an upload started in another tab or on
  another device shows up within one rev poll, with the tray collapsed. A batch this page didn't start is
  labelled "Started before this page opened · 14:02" or "Started in another window or device · 14:31", and
  while the tray holds one, this page's batches are labelled too ("Started on this page · 14:35"). A batch
  from another page has pending tiles with the file's name instead of a preview, and failures without Retry
  ("Drop the file again to retry."), because the page doesn't have the file. A finished batch hides after 4 s as usual, in
  this tab only; removing a row, or closing the tray, removes those uploads from every tab. A logout cancels
  only the uploads this page started.

## The inspector and editing

- **Info** for no item (the folder summary, alt-text coverage, "Start alt-text pass"), one item (preview,
  fields, File / Camera / Sizes), or several ("Editing N items" with Mixed values and Replace or Append for
  the description). Above 1,000 items, Mixed values reflect the first 1,000; writes reach every item.
- **Sizes** lists the item's files (the smaller sizes and the full image), one row each. Sizes that came out
  at the same dimensions share a file, so they share a row that names them all.
- **Autosave:** Unsaved → Saving… → Saved, or "Not saved · Retry". `Ctrl/Cmd+Enter` commits. Typed text
  survives re-renders and refetches.
- **Save & next** in the alt field: `Enter` saves and moves to the next item, keeping focus in the field;
  `Shift+Enter` goes back. At the end it steps back to the nearest earlier item still missing alt text. `A`
  is unavailable on items without alt text (PDF, video, audio); with several selected it focuses the batch
  alt field.
- **Usage:** where the item is used, a featured-image warning, and attach or detach through a post picker
  (published posts only). Places in posts you can't read are only counted ("Used in 2 places you can't
  view"), and a parent post you can't read shows as "A post you can't view".
- **The image editor** covers the centre and the filter bar. Crop (ratios, W × H and X, Y fields, handles,
  arrow keys), rotate, flip, scale, "Apply to" (all sizes, thumbnail only, all but the thumbnail), undo and
  redo, then Save in place with Undo; also Restore original, Regenerate thumbnails and Replace file (same id
  and URL; ADR 0007). It asks before discarding unsaved edits when you change folder or use Back or Forward.
  Before the first edit of a GIF it warns that an animated GIF keeps only its first frame.
- Changes elsewhere show a brief "just changed" flash on a tile; your own saves don't.

## The item menu

- **Opening:** a right-click (a two-finger click on the iPad) on a tile, on detail's stage, on a filmstrip
  cell or on a Trash tile opens it at the pointer; `.` opens it under the focused tile, or on the stage in
  detail (also from the filmstrip). `.` on a folder-tree row, or in the grid with no focused tile, opens the
  folder menu instead. There is no long press on touch. A Mac's Ctrl+click stays the app's toggle, not a
  menu.
- **What it acts on:** opened on a selected tile, the selection; on any other tile, that tile alone, which
  takes the focus, and the selection stays (ADR 0015); in detail, the item on stage, or a filmstrip cell's
  own item, selected or not. A filmstrip menu moves nothing: not the selection, the focus or the stage.
- **Rows** run the same commands as their keys and buttons, so they behave alike (the same confirms and
  dialogs). For one item: Open, Quick look, the edit rows (details, alt text, image), Download, Copy URL,
  Open in wp-admin, the folder rows, and the delete rows last. For a selection the labels count the items,
  the rows about one item (Open, Quick look, Copy URL, Open in wp-admin) leave, and Edit image stays, off
  with "One image at a time". Detail and the filmstrip leave out Open and Quick look; the Trash offers
  Restore, Download and Delete permanently.
- **On an item outside the selection** the edit rows open the item in detail, where the inspector shows it,
  and the selection is kept for when you return. The menu hides the keys that act on the selection there
  (`A`, `E`, `M`, `Delete`); `Enter` and `Space` act on the focused tile, which is the menu's.
- **On a filmstrip cell that isn't on stage** the edit rows first step the stage there (as a click on the
  cell does), and the menu hides the keys, which act on the item on stage.
- A row that can't run stays, off with its reason (ADR 0011). Edit details shows no key: `I` toggles the
  inspector rather than opening it.

## Folders

- The column lists All files, Uncategorized and the FileBird tree, with direct or nested counts, search that
  keeps ancestors visible, and create, rename (duplicate names become "Name (1)", explained in a toast),
  delete (files move to Uncategorized) and a context menu (right-click or the `.` key).
- **Moving media:** drag tiles or the selection onto a folder, or `M` for a searchable Move to… dialog. Both
  have Undo.
- **Every drag has a non-drag way:** Move up / Move down in the folder menu reorder a folder among its
  siblings; Folder options sets the column width (narrow, default, wide); the editor's X and Y fields place
  the crop. A menu item that is off stays reachable by the arrow keys and gives its reason as its
  description.
- **FileBird Lite** shows folders in FileBird's manual order (drag to reorder); sorting by name and colours
  are Pro features, offered only when Pro is detected. **Per-user mode** shows your own folders read-only
  with a notice. **Without FileBird** there is no folder UI at all (ADR 0008).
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
  `partition()` first, so a refused action is disabled with its reason rather than failing (ADR 0011).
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

The design goal is WCAG 2.2 AA (ADR 0019); one axe sweep checks the main screens in both colour schemes
(`test/a11y/`). What a change must keep:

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

The iPad with a Magic Keyboard and trackpad is a first-class target, and iPadOS Safari's differences shaped
the code (ADR 0022):

- **No `user-select: none` on anything clickable or focusable,** or keyboard shortcuts stop reaching the page.
  Chrome is marked `data-mm-no-select` (`noSelectProps`), which cancels `selectstart` and drops selections
  that end up there; only decorative icons inside buttons may be unselectable.
- **Taps are reported as mouse clicks,** and WebKit may aim a tap's click at a nearby clickable element. The
  pointer type and the element pressed come from the `pointerdown` (`pressTarget`, `pressPointerType`), and
  double taps use `isDoubleTap`. Never move or remount what the user is pressing.
- **Nothing decorative over a text field takes pointer events.** A light trackpad tap (no click) that lands
  on an overlay, such as a field's search icon, focuses the field without starting its text session, so
  typing goes nowhere until a second tap. The theme sets this for every `TextInput`'s left section.
- **Zoom and pan:** a trackpad pinch stays Safari's page zoom, so the stage zooms with a double click or
  double tap (Fit ↔ 100 % around the pointer), `Z` and `+`/`-`; desktop browsers also get `Cmd/Ctrl` with
  the wheel or a pinch. A zoomed picture pans with the browser's own scrolling; at Fit a horizontal swipe is
  left to the browser, so swiping back closes detail.
- **The page never scrolls or overscrolls vertically** (`pageOverscroll`): the shell is fixed height and its
  regions scroll themselves. Scrollers use `overscroll-behavior: contain` and are `position: relative`, so
  visually hidden text can't escape them.
- `touch-action: manipulation` on controls, `none` only on surfaces the app drags itself.
- No `flushSync` inside React lifecycles.
- To debug on a device, the mock build accepts `?mock-keylog` and `?mock-gesturelog`, which show the key and
  gesture events the page receives.
