# 0016 — Delete means Trash; permanent delete is explicit

## Context

WordPress deletes media permanently unless the site defines `MEDIA_TRASH`, and a deleted image breaks every
post that embeds it. Inside a FileBird folder, users may also want to take an item out of the folder without
deleting it. The iPad's Magic Keyboard has no forward Delete key.

## Decision

- **`Delete` moves the targets to the Trash** after a small confirm, everywhere, inside a folder too. With the
  Trash off, or on items already in the Trash, it deletes nothing and says to use `Shift+Delete`.
- **`Shift+Delete` deletes permanently,** with the Trash on or off, after a confirm that shows thumbnails and
  where the items are used, and asks the user to type the count for large batches.
- `Backspace` and `Shift+Backspace` do the same as `Delete` and `Shift+Delete`.
- **Remove from folder has no key.** It is offered in menus and the palette;
  [behaviour.md](../behaviour.md#delete-trash-and-download) lists where.
- With `MEDIA_TRASH` on, the app has a Trash view (Restore, Delete permanently, Empty Trash); a trashed item's
  inspector is read-only.

## Alternatives considered

- **`Delete` in a folder removes from the folder;** elsewhere it deletes. Tried and reverted: the same key
  meant different things depending on the view, and with the Trash on, `Shift+Backspace` moved items to the
  Trash instead of deleting them.
- **No confirm for moving to the Trash, Undo only.** Rejected for a key that's easy to hit; the confirm is
  small, and Undo still works.
- **`Cmd+Backspace` for delete,** as in some desktop apps. Breaks the keyboard rule (ADR 0018).

## Consequences

- One mental model: `Delete` is recoverable, `Shift` makes it final.
- Sites without `MEDIA_TRASH` get only the permanent path, behind the full confirm.
