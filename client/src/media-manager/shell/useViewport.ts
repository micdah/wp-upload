import { useLayoutEffect } from 'react'
import { centerApi } from '../core/collection/centerApi'
import { coreStore, viewportForWidth } from '../core/state'

/** After the last resize event, and after the panels' 150 ms transition. */
const SETTLE_MS = 250

/**
 * The focused item, if its tile was in the grid's viewport before the
 * window took its new size. Read at the first resize event, when the tiles
 * still sit where the old layout put them; only the grid's height is new,
 * so the old one comes from the window's old height.
 */
function focusedInView(oldWindowHeight: number): number | null {
  const focus = coreStore.getState().focus
  const tile = focus === null ? null : centerApi.tileElement(focus)
  const frame = tile?.closest('[data-mm-grid-scroll]')?.getBoundingClientRect()
  if (!tile || !frame) {
    return null
  }
  const box = tile.getBoundingClientRect()
  const bottom = frame.bottom + oldWindowHeight - window.innerHeight
  return box.bottom > frame.top && box.top < bottom ? focus : null
}

/**
 * Keeps core's `viewport` in step with the window width (interaction-spec
 * §6 breakpoints: 1200, 900 and 600 px). Before the first paint, so a phone
 * never shows the wide layout first. A focused tile that was in view is
 * revealed again once the size settles (a backstop to the grid's clamp).
 */
export function useViewportTracking(): void {
  useLayoutEffect(() => {
    let windowHeight = window.innerHeight
    let settle: ReturnType<typeof setTimeout> | undefined
    let keep: number | null = null
    const update = () =>
      coreStore.getState().setViewport(viewportForWidth(window.innerWidth))
    const onResize = () => {
      update()
      if (settle === undefined) {
        keep = focusedInView(windowHeight)
      }
      clearTimeout(settle)
      settle = setTimeout(() => {
        settle = undefined
        windowHeight = window.innerHeight
        if (keep !== null && keep === coreStore.getState().focus) {
          void centerApi.revealItem(keep)
        }
        keep = null
      }, SETTLE_MS)
    }
    update()
    window.addEventListener('resize', onResize)
    return () => {
      clearTimeout(settle)
      window.removeEventListener('resize', onResize)
    }
  }, [])
}
