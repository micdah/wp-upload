// Where keyboard focus goes when Esc leaves a side panel (the folder tree, an
// inspector field): back to the centre and nothing else changes, so the next
// Esc reaches the grid or detail.

import { centerApi } from '../collection/centerApi'
import { coreStore } from '../state'
import { urlStore } from '../url/useUrlState'

function focusFirst(selector: string): void {
  document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
}

/**
 * The image editor's crop box while it is open, else the detail stage,
 * else the grid's focused tile, else the grid scroller (so no tile is).
 */
export function returnFocusToCenter(): void {
  if (coreStore.getState().overlay === 'editor') {
    focusFirst('[data-mm-crop]')
    return
  }
  if (urlStore().get().item !== null) {
    focusFirst('[data-mm-detail]')
    return
  }
  const focus = coreStore.getState().focus
  if (focus !== null) {
    centerApi.focusTile(focus)
    return
  }
  focusFirst('[data-mm-grid-scroll]')
}
