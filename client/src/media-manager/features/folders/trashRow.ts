// The Trash row's count: the column shows a Trash row under Uncategorized
// whenever the bootstrap says the Trash is on, and opens `?folder=trash`.
// The trash feature (TrashRuntime) reports the count from `GET trash`; null
// shows none.

import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'

export const trashRowStore = createStore<{ count: number | null }>(() => ({
  count: null,
}))

/** The number of items in the Trash (null: unknown). */
export function setTrashRowCount(count: number | null): void {
  trashRowStore.setState({ count })
}

export function useTrashRowCount(): number | null {
  return useStore(trashRowStore, (state) => state.count)
}
