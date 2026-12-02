// Which kind of pointer last pressed or entered a region, as
// `data-mm-pointer="mouse"` or `"touch"` (a finger or a pen) on it.
//
// iOS keeps `:hover` on whatever a finger tapped (sticky hover), so hover
// reveals (the tiles' check circles) would show where a tap can't use them.
// Media queries can't tell: an iPad with a trackpad matches
// `(any-hover: hover)` and may report a coarse primary pointer. The last
// pointer's own type can, so CSS scopes hover reveals with
// `:not([data-mm-pointer="touch"])`; with nothing seen yet, hover works.

import { type RefObject, useEffect } from 'react'

export const POINTER_KIND_ATTRIBUTE = 'data-mm-pointer'

/** Keeps POINTER_KIND_ATTRIBUTE on `ref`'s element up to date (no renders). */
export function usePointerKind(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const update = (event: PointerEvent) => {
      const kind = event.pointerType === 'mouse' ? 'mouse' : 'touch'
      if (element.getAttribute(POINTER_KIND_ATTRIBUTE) !== kind) {
        element.setAttribute(POINTER_KIND_ATTRIBUTE, kind)
      }
    }
    const options = { capture: true, passive: true }
    element.addEventListener('pointerover', update, options)
    element.addEventListener('pointerdown', update, options)
    return () => {
      element.removeEventListener('pointerover', update, options)
      element.removeEventListener('pointerdown', update, options)
    }
  }, [ref])
}
