// The selection model as pure functions (interaction-spec §1–2, D68, D75):
// an id set plus an anchor for Shift ranges, and a separate focus (the
// keyboard position). Arrows and plain clicks move only the focus;
// Cmd/Ctrl+click and `X` toggle, Shift ranges. Every function takes the
// current value and the collection order and returns the next value, so the
// rules are unit-tested without React.

export interface SelectionState {
  selection: ReadonlySet<number>
  /** Where Shift ranges start. */
  anchor: number | null
  /** The keyboard position; arrows and plain clicks move it without selecting (D68, D75). */
  focus: number | null
}

export const EMPTY_SELECTION: SelectionState = Object.freeze({
  selection: new Set<number>(),
  anchor: null,
  focus: null,
})

/** Select only that item and focus it (Save & next, the batch list). */
export function selectOnly(_state: SelectionState, id: number): SelectionState {
  return { selection: new Set([id]), anchor: id, focus: id }
}

/**
 * A focus-only move (arrows, a plain click or tap, detail stepping; D75).
 * The anchor goes with it, so the next Shift range starts at the new focus.
 */
export function focusOnly(state: SelectionState, id: number): SelectionState {
  if (state.focus === id && state.anchor === null) {
    return state
  }
  return { selection: state.selection, anchor: null, focus: id }
}

/** Ctrl/Cmd+click, the check circle, `X`: toggle one item. */
export function toggle(state: SelectionState, id: number): SelectionState {
  const selection = new Set(state.selection)
  if (selection.has(id)) {
    selection.delete(id)
  } else {
    selection.add(id)
  }
  return { selection, anchor: id, focus: id }
}

/**
 * Shift+click and Shift+arrows: select from the anchor to `id`, inclusive, in
 * collection order. `additive` (Ctrl/Cmd+Shift+click) keeps what was
 * selected. Without an anchor it ranges from `origin` (the focus, unless a
 * press already moved it); without a usable one it selects only `id`.
 */
export function rangeTo(
  state: SelectionState,
  order: readonly number[],
  id: number,
  additive = false,
  origin: number | null = state.focus,
): SelectionState {
  // A focus-only move drops the anchor, so the range starts at the focused
  // item; consecutive Shift moves keep the anchor and re-range from it.
  const anchor = state.anchor ?? origin ?? id
  const from = order.indexOf(anchor)
  const to = order.indexOf(id)
  if (from === -1 || to === -1) {
    return selectOnly(state, id)
  }
  const [start, end] = from < to ? [from, to] : [to, from]
  const selection = additive ? new Set(state.selection) : new Set<number>()
  for (let index = start; index <= end; index += 1) {
    selection.add(order[index] as number)
  }
  return { selection, anchor, focus: id }
}

/** Ctrl/Cmd+A: everything in the collection. Anchor and focus stay. */
export function selectAll(
  state: SelectionState,
  order: readonly number[],
): SelectionState {
  return { ...state, selection: new Set(order) }
}

/** Esc: clear the selection (focus stays, so the keyboard position survives). */
export function clearSelection(state: SelectionState): SelectionState {
  if (state.selection.size === 0 && state.anchor === null) {
    return state
  }
  return { selection: new Set(), anchor: null, focus: state.focus }
}

/**
 * Esc in the grid (D68): the first clears the selection, the next one (or a
 * click on empty grid space, which clears both) also clears the focus.
 */
export function escapeStep(state: SelectionState): SelectionState {
  if (state.selection.size > 0) {
    return clearSelection(state)
  }
  return clearAll(state)
}

/** Nothing selected and nothing focused: the inspector shows the folder. */
export function clearAll(state: SelectionState): SelectionState {
  if (
    state.selection.size === 0 &&
    state.anchor === null &&
    state.focus === null
  ) {
    return state
  }
  return { selection: new Set(), anchor: null, focus: null }
}

/**
 * Keyboard movement (D68, D75): plain arrows, Home/End and PageUp/PageDown
 * only move the focus; Shift extends from the anchor. `select` is kept for
 * callers that move and select in one step.
 */
export function moveFocus(
  state: SelectionState,
  id: number,
  mode: 'select' | 'focus-only' | 'extend',
  order: readonly number[] = [],
): SelectionState {
  if (mode === 'select') {
    return selectOnly(state, id)
  }
  if (mode === 'extend') {
    return rangeTo(state, order, id)
  }
  return focusOnly(state, id)
}

/**
 * Detail mode showing `id` (opened, stepped to, deep-linked; D68, D75): the
 * focus moves to it, never the selection. The anchor goes too, also when
 * the item was already focused (opened with Enter after a Shift range), so
 * a filmstrip Shift+click ranges from the stage. The inspector shows the
 * item on stage regardless (inspectorTargetIds).
 */
export function followDetailItem(
  state: SelectionState,
  id: number,
): SelectionState {
  return focusOnly(state, id)
}

/**
 * What the inspector shows (D52): in detail mode always the item on stage,
 * even with several selected (batch editing is a grid-mode feature);
 * otherwise the same targets as actions (targetIds).
 */
export function inspectorTargetIds(
  state: SelectionState,
  order: readonly number[],
  detailItem: number | null,
): number[] {
  return detailItem === null ? targetIds(state, order) : [detailItem]
}

/** Changing folder clears the selection and focus (interaction-spec §1). */
export function resetForFolderChange(): SelectionState {
  return { selection: new Set(), anchor: null, focus: null }
}

/**
 * Items actions apply to: the selection (in collection order, then any
 * selected ids hidden by filters), or the focused item when nothing is
 * selected.
 */
export function targetIds(
  state: SelectionState,
  order: readonly number[],
): number[] {
  if (state.selection.size === 0) {
    return state.focus === null ? [] : [state.focus]
  }
  const visible = order.filter((id) => state.selection.has(id))
  if (visible.length === state.selection.size) {
    return visible
  }
  const seen = new Set(visible)
  const hidden = [...state.selection].filter((id) => !seen.has(id))
  return [...visible, ...hidden]
}

/** How many selected ids the current collection doesn't show. */
export function hiddenSelectedCount(
  state: SelectionState,
  order: readonly number[],
): number {
  if (state.selection.size === 0) {
    return 0
  }
  let visible = 0
  for (const id of order) {
    if (state.selection.has(id)) {
      visible += 1
    }
  }
  return state.selection.size - visible
}

/** Drops ids that no longer exist (deleted, moved out of a folder view). */
export function pruneSelection(
  state: SelectionState,
  removed: ReadonlySet<number>,
): SelectionState {
  let changed = false
  const selection = new Set<number>()
  for (const id of state.selection) {
    if (removed.has(id)) {
      changed = true
    } else {
      selection.add(id)
    }
  }
  const anchor =
    state.anchor !== null && removed.has(state.anchor) ? null : state.anchor
  const focus =
    state.focus !== null && removed.has(state.focus) ? null : state.focus
  if (!changed && anchor === state.anchor && focus === state.focus) {
    return state
  }
  return { selection, anchor, focus }
}
