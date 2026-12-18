// What the context menus (the folder menu, the item menu) share: where they
// open, the invisible box Mantine positions them against, closing on a
// scroll, focus on the first item, and focus back to the opener.

import { Menu } from '@mantine/core'
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useUrlState } from '../url/useUrlState'
import classes from './contextMenu.module.css'

export type Point = { x: number; y: number }

/** An element a menu opens at, once it is revealed and has stopped moving. */
export interface ElementAnchor {
  element(): Element | null
  /** Brings it into view first (a virtualised row may not be rendered). */
  reveal?(): void
  /** Where on the element the menu goes; just under it by default. */
  place?(rect: DOMRect): Point
}

/** At the pointer, or at an element (the keyboard). */
export type MenuAnchor = Point | ElementAnchor

/** Frames to wait for an element to settle (a reveal scroll, the drawer sliding in). */
const MAX_SETTLE_FRAMES = 30
const FALLBACK_POINT: Point = { x: 24, y: 120 }

/** Just under the element, slightly in from its left edge. */
export function underElement(rect: DOMRect): Point {
  return { x: rect.left + 24, y: rect.bottom + 2 }
}

function isPoint(anchor: MenuAnchor): anchor is Point {
  return 'x' in anchor
}

/** Whether an ancestor is animating (the drawer sliding in). */
function isAnimating(element: Element | null | undefined): boolean {
  if (!element || typeof document.getAnimations !== 'function') {
    return false
  }
  return document.getAnimations().some((animation) => {
    const target =
      animation.effect instanceof KeyframeEffect
        ? animation.effect.target
        : null
    return (
      animation.playState === 'running' &&
      target instanceof Element &&
      target !== element &&
      target.contains(element)
    )
  })
}

/**
 * Where a menu opens: the pointer, or at its element once that is revealed
 * and has stopped moving. `openKey` changes with every opening (the store's
 * menu object), and is null while closed.
 */
export function useMenuPoint(
  anchor: MenuAnchor | null,
  openKey: unknown,
): Point | null {
  const [point, setPoint] = useState<Point | null>(null)
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  useLayoutEffect(() => {
    const current = anchorRef.current
    if (openKey === null || current === null) {
      setPoint(null)
      return
    }
    if (isPoint(current)) {
      setPoint(current)
      return
    }
    setPoint(null)
    current.reveal?.()
    const place = current.place ?? underElement
    let previous: Point | null = null
    let frames = 0
    let frame = 0
    const settle = () => {
      const element = current.element()
      const rect = element?.getBoundingClientRect()
      const next = rect ? place(rect) : null
      const still =
        next !== null &&
        next.x === previous?.x &&
        next.y === previous.y &&
        !isAnimating(element)
      if (still || frames >= MAX_SETTLE_FRAMES) {
        setPoint(next ?? FALLBACK_POINT)
        return
      }
      previous = next
      frames += 1
      frame = requestAnimationFrame(settle)
    }
    frame = requestAnimationFrame(settle)
    return () => cancelAnimationFrame(frame)
  }, [openKey])
  return point
}

/**
 * An invisible fixed box at `point`: what the menu positions against, and
 * part of its click-outside check. It must take Mantine's target `ref`:
 * without it the dropdown sits at the top left and a click outside never
 * closes it. It lives in <body>, so a transformed ancestor (the sliding
 * drawer) can't offset it; the target's ARIA props are dropped, as the
 * element the menu is for is the real opener.
 */
export function PointTarget({
  point,
  ref,
}: {
  point: Point
  ref?: Ref<HTMLDivElement>
}) {
  return createPortal(
    <div
      ref={ref}
      className={classes.menuPoint}
      style={{ left: point.x, top: point.y } as CSSProperties}
    />,
    document.body,
  )
}

/**
 * Closes an open menu when the page or any other scroller scrolls, since
 * its anchor would drift. It starts listening two frames late: the reveal
 * on opening may still be scrolling.
 */
export function useCloseOnScroll(
  open: boolean,
  popup: string,
  onScroll: () => void,
): void {
  const handler = useRef(onScroll)
  handler.current = onScroll
  useEffect(() => {
    if (!open) return
    const listener = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(popup)) {
        return
      }
      handler.current()
    }
    let listening = false
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        listening = true
        window.addEventListener('scroll', listener, {
          capture: true,
          passive: true,
        })
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (listening) {
        window.removeEventListener('scroll', listener, { capture: true })
      }
    }
  }, [open, popup])
}

/**
 * Closes an open menu when the URL's folder or detail item changes: what it
 * was opened on is no longer there.
 */
export function useCloseOnNavigation(open: boolean, close: () => void): void {
  const where = useUrlState((state) => `${state.folder}|${state.item}`)
  const handler = useRef(close)
  handler.current = close
  const seen = useRef(where)
  useEffect(() => {
    if (seen.current === where) return
    seen.current = where
    if (open) handler.current()
  }, [where, open])
}

/**
 * Focuses the menu's first item once it is placed. Mantine's initial-focus
 * placeholder is a focusable element inside role=menu, which axe refuses
 * (aria-required-children); without it, focus goes to the first item here,
 * and Mantine's arrow keys take it from there.
 */
export function useFocusFirstItem(point: Point | null, menu: string): void {
  useLayoutEffect(() => {
    if (!point) return
    const frame = requestAnimationFrame(() => {
      const element = document.querySelector(menu)
      // Already in the menu: an arrow pressed meanwhile must not be undone.
      if (element?.contains(document.activeElement)) return
      element
        ?.querySelector<HTMLElement>('[data-menu-item]')
        ?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [point, menu])
}

/** Focus fell to <body> (its menu went away): nothing took it on purpose. */
export function focusIsLost(): boolean {
  const active = document.activeElement
  return active === null || active === document.body || !active.isConnected
}

/** Every context menu's dropdown carries one of these. */
const CONTEXT_MENUS = '[data-mm-item-menu], [data-mm-folder-menu]'

/**
 * After Esc or a click outside: gives focus back to the opener unless the
 * click put it somewhere, or opened another context menu (a right-click on
 * another tile or row). Mantine reports that click on mousedown, before
 * focus moves, so it looks afterwards. `reopened` says whether a menu of
 * the same kind is open again, before its dropdown has rendered.
 */
export function refocusIfLost(
  refocus: () => void,
  reopened: () => boolean = () => false,
): void {
  setTimeout(() => {
    if (
      focusIsLost() &&
      !reopened() &&
      document.querySelector(CONTEXT_MENUS) === null
    ) {
      refocus()
    }
  })
}

/**
 * A context menu at `point`: controlled, focus handled by its owner (the
 * first item on opening, the opener on closing), and no initial-focus
 * placeholder (useFocusFirstItem says why). `marker` is the dropdown's data
 * attribute, as CONTEXT_MENUS lists it.
 */
export function ContextMenu({
  point,
  onClose,
  label,
  marker,
  children,
}: {
  point: Point
  onClose: () => void
  label: string
  marker: 'data-mm-item-menu' | 'data-mm-folder-menu'
  children: ReactNode
}) {
  return (
    <Menu
      opened
      onClose={onClose}
      position='bottom-start'
      offset={0}
      withinPortal
      shadow='md'
      returnFocus={false}
      withInitialFocusPlaceholder={false}
    >
      <Menu.Target>
        <PointTarget point={point} />
      </Menu.Target>
      <Menu.Dropdown aria-label={label} {...{ [marker]: '' }}>
        {children}
      </Menu.Dropdown>
    </Menu>
  )
}
