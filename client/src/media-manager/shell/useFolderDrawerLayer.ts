// The compact folder drawer and inspector sheet (< 900 px) as Esc layers
// that take focus in when opening left it nowhere (the opener went inert
// under the scrim), and give it back to whatever opened them (a toolbar button, the
// detail bar's Info button, or the grid tile that had focus when F or I was
// pressed). Closing makes the panel inert or hides it, which drops focus to
// the page body; without this, keyboard users would start over from the top
// of the page.

import { type RefObject, useEffect, useRef } from 'react'
import { centerApi } from '../core/collection/centerApi'
import { useKeyLayer } from '../core/keymap/layers'
import {
  type CoreState,
  coreStore,
  isCompactViewport,
  isFoldersOpen,
  isInspectorOpen,
} from '../core/state'

/**
 * A tile opener gets the grid's focused item back instead: arrows may have
 * moved the focus while the panel was open, and the tile may have been
 * re-created since.
 */
function returnFocus(target: Element | null): void {
  const focus = coreStore.getState().focus
  const tile = target instanceof HTMLElement && target.dataset.mmTile
  if (!tile && target instanceof HTMLElement && target.isConnected) {
    target.focus()
  } else if (focus !== null) {
    // Also when the opener is gone (a menu item: More's Show info).
    centerApi.focusTile(focus)
  }
}

/** Opening made the opener inert (the centre under the scrim): focus moves in. */
function lostFocus(): boolean {
  const focused = document.activeElement
  return (
    focused === null ||
    focused === document.body ||
    focused.closest('[inert]') !== null
  )
}

export function usePanelLayer(
  name: string,
  active: boolean,
  panel: RefObject<HTMLElement | null>,
  isOpen: (state: CoreState) => boolean,
  close: () => void,
  /** Where focus goes when opening took it away from the opener. */
  entry: string,
): void {
  const opener = useRef<Element | null>(null)

  // The store changes before React renders the open panel, so what has
  // focus at that moment is the opener, not something inside the panel.
  useEffect(
    () =>
      coreStore.subscribe((state, previous) => {
        const open = isOpen(state)
        if (
          open === isOpen(previous) ||
          state.viewport !== previous.viewport ||
          !isCompactViewport(state.viewport)
        ) {
          return
        }
        if (open) {
          opener.current = document.activeElement
          requestAnimationFrame(() => {
            if (lostFocus()) {
              panel.current?.querySelector<HTMLElement>(entry)?.focus()
            }
          })
        } else {
          // However it closed (Esc, the scrim, a toggle, a drag), after it
          // has rendered closed, unless focus went elsewhere on purpose.
          const target = opener.current
          requestAnimationFrame(() => {
            const focused = document.activeElement
            if (focused === document.body || panel.current?.contains(focused)) {
              returnFocus(target)
            }
          })
        }
      }),
    [isOpen, panel, entry],
  )

  useKeyLayer(name, close, active)
}

const closeFolders = () => coreStore.getState().setFoldersOpen(false)
const closeInspector = () => coreStore.getState().setInspectorOpen(false)

export function useFolderDrawerLayer(
  active: boolean,
  drawer: RefObject<HTMLElement | null>,
): void {
  usePanelLayer(
    'folder-drawer',
    active,
    drawer,
    isFoldersOpen,
    closeFolders,
    '[role="treeitem"][tabindex="0"]',
  )
}

export function useInspectorSheetLayer(
  active: boolean,
  sheet: RefObject<HTMLElement | null>,
): void {
  usePanelLayer(
    'inspector-sheet',
    active,
    sheet,
    isInspectorOpen,
    closeInspector,
    '[data-tab][aria-pressed="true"]',
  )
}
