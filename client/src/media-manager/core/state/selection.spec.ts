import { describe, expect, it } from 'vitest'
import {
  clearAll,
  clearSelection,
  EMPTY_SELECTION,
  escapeStep,
  focusOnly,
  followDetailItem,
  hiddenSelectedCount,
  inspectorTargetIds,
  moveFocus,
  pruneSelection,
  rangeTo,
  type SelectionState,
  selectAll,
  selectOnly,
  targetIds,
  toggle,
} from './selection'

const order = [10, 11, 12, 13, 14, 15]

function ids(state: SelectionState): number[] {
  return [...state.selection].sort((a, b) => a - b)
}

describe('selection rules', () => {
  it('selectOnly selects only that item and focuses it', () => {
    const state = selectOnly(toggle(EMPTY_SELECTION, 10), 12)
    expect(ids(state)).toEqual([12])
    expect(state).toMatchObject({ anchor: 12, focus: 12 })
  })

  it('toggle adds and removes, moving anchor and focus', () => {
    let state = toggle(EMPTY_SELECTION, 11)
    state = toggle(state, 13)
    expect(ids(state)).toEqual([11, 13])
    state = toggle(state, 11)
    expect(ids(state)).toEqual([13])
    expect(state).toMatchObject({ anchor: 11, focus: 11 })
  })

  it('shift-range selects from the anchor in collection order, both directions', () => {
    const start = selectOnly(EMPTY_SELECTION, 12)
    expect(ids(rangeTo(start, order, 14))).toEqual([12, 13, 14])
    expect(ids(rangeTo(start, order, 10))).toEqual([10, 11, 12])
    // The anchor stays, so a second shift-click re-ranges from it.
    const ranged = rangeTo(rangeTo(start, order, 14), order, 11)
    expect(ids(ranged)).toEqual([11, 12])
    expect(ranged).toMatchObject({ anchor: 12, focus: 11 })
  })

  it('additive range keeps the existing selection', () => {
    const start = toggle(selectOnly(EMPTY_SELECTION, 10), 13)
    expect(ids(rangeTo(start, order, 15, true))).toEqual([10, 13, 14, 15])
  })

  it('range without an anchor starts at the focused item', () => {
    const state = { ...EMPTY_SELECTION, focus: 11 }
    const ranged = rangeTo(state, order, 13)
    expect(ids(ranged)).toEqual([11, 12, 13])
    expect(ranged).toMatchObject({ anchor: 11, focus: 13 })
  })

  it('range without a usable anchor selects only the target', () => {
    const state = { ...EMPTY_SELECTION, anchor: 99 }
    expect(ids(rangeTo(state, order, 12))).toEqual([12])
  })

  it('select all and clear', () => {
    const all = selectAll(selectOnly(EMPTY_SELECTION, 12), order)
    expect(ids(all)).toEqual(order)
    expect(all.focus).toBe(12)
    const cleared = clearSelection(all)
    expect(cleared.selection.size).toBe(0)
    expect(cleared).toMatchObject({ anchor: null, focus: 12 })
    expect(clearSelection(cleared)).toBe(cleared)
  })

  it('arrow modes: select, focus-only and extend', () => {
    const start = selectOnly(EMPTY_SELECTION, 11)
    expect(ids(moveFocus(start, 12, 'select'))).toEqual([12])
    const moved = moveFocus(start, 12, 'focus-only')
    expect(ids(moved)).toEqual([11])
    expect(moved).toMatchObject({ anchor: null, focus: 12 })
    expect(ids(moveFocus(start, 13, 'extend', order))).toEqual([11, 12, 13])
  })

  it('a plain click moves the focus only, and the next range starts there (D75)', () => {
    const start = toggle(EMPTY_SELECTION, 10)
    const clicked = focusOnly(start, 13)
    expect(ids(clicked)).toEqual([10])
    expect(clicked).toMatchObject({ anchor: null, focus: 13 })
    // Shift+click: from the focused item, replacing the selection…
    expect(ids(rangeTo(clicked, order, 15))).toEqual([13, 14, 15])
    // …and Cmd+Shift+click adds the range.
    expect(ids(rangeTo(clicked, order, 15, true))).toEqual([10, 13, 14, 15])
    // Already there without an anchor: unchanged (no store update).
    expect(focusOnly(clicked, 13)).toBe(clicked)
    // On the item a Shift range ended on, it drops the anchor.
    const ranged = rangeTo(clicked, order, 15)
    expect(focusOnly(ranged, 15)).toMatchObject({ anchor: null, focus: 15 })
  })

  it('Shift+click ranges from the focus before the press, as Shift+arrows do (D75)', () => {
    // Pressing a tile focuses it before the click arrives: the origin is
    // where the focus was.
    const pressed = { ...EMPTY_SELECTION, focus: 14 }
    expect(ids(rangeTo(pressed, order, 14, false, 11))).toEqual([
      11, 12, 13, 14,
    ])
    // Consecutive Shift moves keep the anchor and re-range from it.
    const first = rangeTo({ ...EMPTY_SELECTION, focus: 11 }, order, 13)
    expect(first).toMatchObject({ anchor: 11, focus: 13 })
    expect(ids(rangeTo(first, order, 15, false, 13))).toEqual([
      11, 12, 13, 14, 15,
    ])
    expect(ids(moveFocus(first, 14, 'extend', order))).toEqual([11, 12, 13, 14])
  })

  it('Cmd+click toggles only the clicked item, not the focused one (D75)', () => {
    const focused = focusOnly(EMPTY_SELECTION, 11)
    const toggled = toggle(focused, 13)
    expect(ids(toggled)).toEqual([13])
    expect(toggled).toMatchObject({ anchor: 13, focus: 13 })
  })

  it('targets: selection in collection order, else the focused item', () => {
    const state = toggle(toggle(EMPTY_SELECTION, 14), 10)
    expect(targetIds(state, order)).toEqual([10, 14])
    expect(targetIds({ ...EMPTY_SELECTION, focus: 13 }, order)).toEqual([13])
    expect(targetIds(EMPTY_SELECTION, order)).toEqual([])
  })

  it('hidden selected items stay selected and are counted', () => {
    const state = toggle(toggle(EMPTY_SELECTION, 10), 99)
    expect(hiddenSelectedCount(state, order)).toBe(1)
    expect(targetIds(state, order)).toEqual([10, 99])
  })

  it('prune drops removed ids, and is identity when nothing changes', () => {
    const state = toggle(toggle(EMPTY_SELECTION, 10), 11)
    const pruned = pruneSelection(state, new Set([11]))
    expect(ids(pruned)).toEqual([10])
    expect(pruned).toMatchObject({ anchor: null, focus: null })
    expect(pruneSelection(pruned, new Set([42]))).toBe(pruned)
  })

  it('detail mode moves the focus, never the selection (D68, D75)', () => {
    // Nothing selected (a deep link): only the focus.
    const opened = followDetailItem(EMPTY_SELECTION, 12)
    expect(opened).toEqual({ selection: new Set(), anchor: null, focus: 12 })
    // One selected: it stays; the focus moves.
    const one = followDetailItem(selectOnly(EMPTY_SELECTION, 12), 13)
    expect(one).toEqual({ selection: new Set([12]), anchor: null, focus: 13 })
    // Already there: unchanged (no store update).
    expect(followDetailItem(one, 13)).toBe(one)
    // Two or more: kept; a later Shift range starts at the stage item.
    const several = rangeTo(selectOnly(EMPTY_SELECTION, 10), order, 12)
    const kept = followDetailItem(several, 15)
    expect(ids(kept)).toEqual([10, 11, 12])
    expect(kept).toMatchObject({ anchor: null, focus: 15 })
    // Opened on the item a Shift range ended on (Enter): the anchor goes
    // too, so a filmstrip Shift+click ranges from the stage, not from 10.
    const onRangeEnd = followDetailItem(several, 12)
    expect(onRangeEnd).toMatchObject({ anchor: null, focus: 12 })
    expect(ids(rangeTo(onRangeEnd, order, 14))).toEqual([12, 13, 14])
  })

  it('Esc clears the selection first, then the focus (D68)', () => {
    const several = rangeTo(selectOnly(EMPTY_SELECTION, 10), order, 12)
    const first = escapeStep(several)
    expect(first).toEqual({ selection: new Set(), anchor: null, focus: 12 })
    const second = escapeStep(first)
    expect(second).toEqual({ selection: new Set(), anchor: null, focus: null })
    expect(escapeStep(second)).toBe(second)
    expect(clearAll(several)).toEqual(second)
  })

  it('the inspector shows the item on stage in detail mode, else the targets (D52)', () => {
    const several = rangeTo(selectOnly(EMPTY_SELECTION, 10), order, 12)
    expect(inspectorTargetIds(several, order, null)).toEqual([10, 11, 12])
    expect(inspectorTargetIds(several, order, 14)).toEqual([14])
    expect(inspectorTargetIds(EMPTY_SELECTION, order, 11)).toEqual([11])
    expect(inspectorTargetIds(EMPTY_SELECTION, order, null)).toEqual([])
  })
})
