// The `item-menu` feature: the context menu of media items, on grid tiles,
// on detail's stage and on Trash tiles. A right-click opens it at the
// pointer; `.` (`items.context-menu`) opens it under the focused tile, on
// the stage in detail, and otherwise falls back to the open folder's menu.
//
// This entry is in the initial chunk, so it stays thin: openItemMenu(), the
// command, and a layer that lazily loads the menu (ItemContextMenu.tsx).

import { lazy, type MouseEvent, Suspense, useEffect } from 'react'
import { useStore } from 'zustand'
import { centerApi } from '../../core/collection/centerApi'
import {
  currentItemTargets,
  getCurrentCollection,
} from '../../core/collection/hooks'
import {
  type Availability,
  commandAvailability,
  implementCommand,
  runCommand,
} from '../../core/commands/registry'
import { coreStore, onSessionReset } from '../../core/state'
import type { Point } from '../../core/ui/contextMenu'
import { pressPointerType, pressTarget } from '../../core/ui/pressTarget'
import { urlStore } from '../../core/url/useUrlState'
import type { MenuOrigin } from './model'
import { closeItemMenu, type ItemMenuAnchor, itemMenuStore } from './store'

const loadMenu = () => import('./ItemContextMenu')
const LazyMenu = lazy(loadMenu)

/** Renders the open item menu; the shell renders it once. */
export function ItemMenuLayer() {
  const open = useStore(itemMenuStore, (state) => state.menu !== null)
  // Loaded when idle, so the first right-click opens it at once. A menu
  // doesn't outlive the shell (a logout).
  useEffect(() => {
    ;(window.requestIdleCallback ?? setTimeout)(loadMenu)
    return closeItemMenu
  }, [])
  return (
    open && (
      <Suspense fallback={null}>
        <LazyMenu />
      </Suspense>
    )
  )
}

/**
 * What a contextmenu event opens a menu for: the element its press began on
 * (pressTarget; WebKit may aim it elsewhere), and the pointer, or null for
 * one the keyboard sent (no coordinates), which opens at the element. Null
 * for a finger's long press: touch has no item menu.
 */
export function contextMenuPress(event: {
  target: EventTarget | null
  timeStamp: number
  clientX: number
  clientY: number
}): { pressed: Element | null; point: Point | null } | null {
  const fromKeyboard = event.clientX === 0 && event.clientY === 0
  const click = {
    target: event.target,
    timeStamp: event.timeStamp,
    detail: fromKeyboard ? 0 : 1,
  }
  if (pressPointerType(click) === 'touch') {
    return null
  }
  return {
    pressed: pressTarget(click),
    point: fromKeyboard ? null : { x: event.clientX, y: event.clientY },
  }
}

/**
 * A Ctrl+click toggled through its contextmenu event (Mac), and no press
 * has begun since: a click the browser may still send for it mustn't toggle
 * back.
 */
let ctrlClickToggledPress = false

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    () => {
      ctrlClickToggledPress = false
    },
    { capture: true, passive: true },
  )
}

/** Whether this Ctrl+click's press already toggled (openTileMenu). */
export function ctrlClickToggled(event: { ctrlKey: boolean }): boolean {
  return event.ctrlKey && ctrlClickToggledPress
}

/**
 * A contextmenu event on a grid tile, a Trash tile or a filmstrip cell: the
 * menu of the one it was pressed on, at the pointer, or at it from the
 * keyboard. A Mac sends Ctrl+click as a contextmenu event with the main
 * button; that stays the app's Ctrl+click, which toggles (ADR 0015):
 * `onCtrlClick` runs instead.
 */
export function openTileMenu(
  event: MouseEvent & { currentTarget: Element },
  origin: 'grid' | 'trash' | 'filmstrip',
  onCtrlClick: (id: number, event: MouseEvent) => void,
  returnTo: HTMLElement | null = null,
): void {
  const press = contextMenuPress(event)
  const cell = press?.pressed?.closest<HTMLElement>(
    origin === 'filmstrip' ? '[data-mm-film]' : '[data-mm-tile]',
  )
  if (!press || !cell || !event.currentTarget.contains(cell)) return
  event.preventDefault()
  const id = Number(cell.dataset.mmFilm ?? cell.dataset.mmTile)
  if (event.button === 0 && event.ctrlKey) {
    onCtrlClick(id, event)
    ctrlClickToggledPress = true
    return
  }
  openItemMenu(id, origin, press.point ?? 'tile', returnTo)
}

/**
 * Opens the menu for the item `id` was opened on. On a selected tile it acts
 * on the selection; on any other tile on that tile alone, and the selection
 * stays (ADR 0015). Either way the tile takes the focus. In detail (the
 * stage, a filmstrip cell) it acts on that one item, never a selection, and
 * changes neither the selection, the focus nor the item on stage.
 */
export function openItemMenu(
  id: number,
  origin: MenuOrigin,
  anchor: ItemMenuAnchor,
  returnTo: HTMLElement | null = null,
): void {
  const store = coreStore.getState()
  const inDetail = origin === 'detail' || origin === 'filmstrip'
  const ofSelection = !inDetail && store.selection.has(id)
  const offTarget = inDetail
    ? id !== urlStore().get().item
    : !ofSelection && store.selection.size > 0
  if (!inDetail) {
    store.focusItem(id)
  }
  itemMenuStore.setState({
    menu: {
      ids: ofSelection ? currentItemTargets() : [id],
      origin,
      anchor,
      focusId: id,
      returnTo,
      offTarget,
      ofSelection,
    },
  })
}

/** The focused tile, if the current view shows it. */
function focusedTile(): number | null {
  const focus = coreStore.getState().focus
  if (focus === null) return null
  return getCurrentCollection()?.rows.has(focus) ? focus : null
}

const OK: Availability = { ok: true }

function contextMenuAvailability(): Availability {
  if (coreStore.getState().overlay !== null) {
    return { ok: false, code: 'overlay', reason: 'Another view is open' }
  }
  if (urlStore().get().item !== null || focusedTile() !== null) {
    return OK
  }
  return commandAvailability('folders.context-menu')
}

let registered = false

/** Implements `items.context-menu` (the `.` key). Idempotent. */
export function register(): void {
  if (registered) return
  registered = true
  implementCommand('items.context-menu', {
    available: contextMenuAvailability,
    run: () => {
      const url = urlStore().get()
      if (url.item !== null) {
        openItemMenu(url.item, 'detail', 'stage')
        return
      }
      const id = focusedTile()
      if (id === null) {
        runCommand('folders.context-menu')
        return
      }
      // The focused tile may be scrolled away; the menu opens under it.
      void centerApi.revealItem(id)
      openItemMenu(id, url.folder === 'trash' ? 'trash' : 'grid', 'tile')
    },
  })
  onSessionReset(closeItemMenu)
}
