// Which sides of a sideways scroll box have content scrolled out of view, as
// `data-clipped="start|end|both"` on the box, for an edge fade in CSS.

import { type RefObject, useLayoutEffect } from 'react'

export type ClippedSides = 'start' | 'end' | 'both' | null

export function clippedSides(box: {
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
}): ClippedSides {
  // A pixel of slack: scroll positions can be fractional.
  const start = box.scrollLeft > 1
  const end = box.scrollLeft + box.clientWidth < box.scrollWidth - 1
  if (start && end) {
    return 'both'
  }
  return start ? 'start' : end ? 'end' : null
}

/** Keeps the box's `data-clipped` up to date while it renders. */
export function useClippedSides(ref: RefObject<HTMLElement | null>): void {
  // Every render: the chips inside change with the filters and counts.
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) {
      return
    }
    const mark = () => {
      const sides = clippedSides(box)
      if (sides) {
        box.dataset.clipped = sides
      } else {
        delete box.dataset.clipped
      }
    }
    mark()
    const observer = new ResizeObserver(mark)
    observer.observe(box)
    for (const child of box.children) {
      observer.observe(child)
    }
    box.addEventListener('scroll', mark, { passive: true })
    return () => {
      observer.disconnect()
      box.removeEventListener('scroll', mark)
    }
  })
}
