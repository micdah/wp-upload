// The open item menu. Opening it (index.tsx, in the initial chunk) writes
// here; the lazily loaded menu renders it.

import { createStore } from 'zustand/vanilla'
import type { MenuOrigin } from './model'

/** Where it opens: at the pointer, under its tile or cell, or on the stage. */
export type ItemMenuAnchor = { x: number; y: number } | 'tile' | 'stage'

export interface ItemMenu {
  /** What it acts on, in collection order. */
  ids: number[]
  origin: MenuOrigin
  anchor: ItemMenuAnchor
  /** The tile, cell or stage item it was opened on. */
  focusId: number
  /**
   * Where focus goes back to; null for the tile (or detail) it was opened
   * on. A filmstrip cell takes focus when pressed, but focus was elsewhere.
   */
  returnTo: HTMLElement | null
  /**
   * It acts on an item the keys don't target: outside the selection (ADR
   * 0015's menu exception), or a filmstrip cell not on stage.
   */
  offTarget: boolean
  /**
   * It acts on the selection, which is what commands act on without ids:
   * they get none, as a long `ids` would be costly to compare on every
   * store change.
   */
  ofSelection: boolean
}

export const itemMenuStore = createStore<{ menu: ItemMenu | null }>(() => ({
  menu: null,
}))

export function closeItemMenu(): void {
  if (itemMenuStore.getState().menu !== null) {
    itemMenuStore.setState({ menu: null })
  }
}
