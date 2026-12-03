/** Marks a banner in the banners row. */
export const BANNER_ATTRIBUTE = 'data-mm-banner'

/** A banner's element id; there is one banner of each kind. */
export const bannerId = (kind: string) => `mm-banner-${kind}`

const FOCUSABLE = 'button:not([disabled]), a[href]'

/**
 * Where focus goes when a banner is dismissed: the next banner's first
 * control, else the grid. Read before the banner unmounts; call the result
 * once it has.
 */
export function focusAfterDismiss(banner: Element | null): () => void {
  let next: Element | null = banner?.nextElementSibling ?? null
  while (next) {
    const control = next.hasAttribute(BANNER_ATTRIBUTE)
      ? next.querySelector<HTMLElement>(FOCUSABLE)
      : null
    if (control) {
      return () => control.focus()
    }
    next = next.nextElementSibling
  }
  return focusGrid
}

/**
 * The grid's tab stop (the focused tile, or the first one: a roving
 * tabindex), else its scroller, else the open overlay layer. DOM only, so
 * this lazy chunk doesn't pull centerApi out of the initial chunk.
 */
function focusGrid(): void {
  // In detail mode (and under the editor) the grid is inert: the open
  // layer's first control instead.
  const target = [
    '[role="grid"] [tabindex="0"]',
    '[data-mm-grid-scroll]',
    '[data-mm-layer] :is(button, a[href], [tabindex="0"])',
  ]
    .map((selector) => document.querySelector<HTMLElement>(selector))
    .find((element) => element !== null && !element.closest('[inert]'))
  target?.focus({ preventScroll: true })
}
