# 0015 — Focus and selection are separate; clicks focus, modifiers select

## Context

The app is used with a keyboard, a mouse, a trackpad and touch, on desktops and an iPad. Users look through
items one by one (the inspector follows), and build selections for bulk actions. When looking at an item
changes the selection, a careful selection is lost by one stray click or arrow press, and on touch there is
no modifier key at all.

## Decision

- **Focus** (one item, the keyboard position) and **selection** (a set plus an anchor) are separate.
- **Arrows and plain clicks or taps move the focus only.** `X`, `Ctrl/Cmd`+click and the tile's check circle
  toggle; `Shift`+arrows and `Shift`+click select a range from the anchor. The check circle shows on the focused
  tile, on every tile while anything is selected, and on hover with a mouse, so touch users can select.
- **Targets:** actions apply to the selection, or to the focused item when nothing is selected; the inspector
  shows the same.
- **A context menu opened on an item outside the selection acts on that item alone,** which takes the focus;
  the selection stays. Its edit actions open the item in detail, where the inspector shows it. Opened on a
  selected item, the menu acts on the selection.
- **Detail mode targets the item on stage.** Its "current item" commands never act on a selection the user
  can't see; bulk actions stay in the grid. Entering, stepping through and leaving detail move the focus,
  never the selection.
- **Bulk actions include selected items hidden by filters,** and say so.
- `Esc` clears the selection first, then the focus; the next arrow resumes from the item last focused.

## Alternatives considered

- **Arrows select** (moving the selection with the focus). Tried and reverted after use on an iPad: stepping
  through items destroyed the selection being built.
- **A plain click selects only that item.** Tried and reverted after use on an iPad: a tap to look at an item
  replaced the selection, and touch had no way to add to it.
- **A right-click replaces the selection with the item clicked,** as in Finder. Rejected for the same reason as
  plain clicks: acting on one item would throw away the selection being built.
- **Detail mode acting on the selection.** Rejected: commands would act on items the user can't see.
- **Leaving detail selects the item viewed.** Tried and reverted with the click change: leaving detail must not
  change the selection.
- **Bulk actions only on visible items.** Rejected: changing a filter would silently change what an action
  touches.

## Consequences

- Two visible states on tiles (focus ring and selection), plus a quieter ring when the keyboard is elsewhere.
- The same rules apply in the grid, the filmstrip and the Trash view, and every new view must follow them.
