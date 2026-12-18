// Whether files are dragged over the window (outside local drop zones): the
// entry's window listener (index.tsx) sets it, the drop overlay shows it.

import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'

const fileDragStore = createStore<{ active: boolean }>(() => ({
  active: false,
}))

export function setFileDrag(active: boolean): void {
  if (fileDragStore.getState().active !== active) {
    fileDragStore.setState({ active })
  }
}

export function useFileDrag(): boolean {
  return useStore(fileDragStore, (state) => state.active)
}
