// The grid <-> detail shared-element morph, drawn by the app itself: a copy
// of the hero's picture (the ghost) flies from the old element's box to the
// new one's with a transform, while the incoming layer fades in, or a veil in
// the outgoing layer's colour fades out. The real target stays transparent
// until the ghost lands on it.
//
// Not the View Transitions API: WebKit kept tens of MB per transition and
// slowed down further into a tall virtualised grid, until an iPad tab
// crashed. A ghost costs one picture the page already has decoded.
//
// Reduced motion keeps the fades (`--dur-1`) without the ghost. The update
// always runs synchronously (flushSync), before the first await.
//
// `to` is always called, with or without a ghost: it is also how the caller
// reveals the tile you return to in a virtualised grid (centerApi.revealItem).

import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

/** How long `to` may take before the morph gives up on the ghost (ms). */
export const MORPH_TARGET_TIMEOUT_MS = 150

/** Marks the ghost and the veil. */
export const MORPH_ATTRIBUTE = 'data-mm-morph'

/** On the root element while a morph runs; the tests' settled checks read it. */
export const MORPHING_ATTRIBUTE = 'data-mm-morphing'

const FALLBACK_MORPH_MS = 260
const FALLBACK_FADE_MS = 90
const FALLBACK_EASING = 'cubic-bezier(0.2, 0, 0, 1)'

export interface MorphOptions {
  /** The element the morph starts from, before the update. */
  from?: () => Element | null
  /**
   * The element it ends at, after the update has rendered. Always called,
   * also without a ghost, so it may reveal the element.
   */
  to?: () => Element | null | Promise<Element | null>
  /** After the update: the layer that fades in. */
  enter?: () => HTMLElement | null
  /** Before the update: the layer whose background fades out. */
  leave?: () => HTMLElement | null
}

/** What morph() needs from the browser; tests pass their own. */
export interface MorphEnvironment {
  reducedMotion(): boolean
  /** Renders a React state change synchronously (react-dom's flushSync). */
  flush(update: () => void): void
  timeoutMs: number
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

// --- Whether a morph is running (detail defers heavy loads until it ends) --

let running: { finish(): void } | null = null
const listeners = new Set<() => void>()

function setRunning(next: { finish(): void } | null): void {
  running = next
  document.documentElement.toggleAttribute(MORPHING_ATTRIBUTE, next !== null)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isMorphing(): boolean {
  return running !== null
}

/** True while a morph runs; re-renders when it ends. */
export function useMorphing(): boolean {
  return useSyncExternalStore(subscribe, isMorphing, () => false)
}

// --- Helpers -----------------------------------------------------------------

function withTimeout<T>(
  value: T | Promise<T>,
  fallback: T,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    Promise.resolve(value),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), timeoutMs)
    }),
  ]).finally(() => clearTimeout(timer))
}

function cssMs(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value)) return fallback
  return raw.endsWith('ms') ? value : raw.endsWith('s') ? value * 1000 : value
}

function easing(): string {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue('--ease-standard')
      .trim() || FALLBACK_EASING
  )
}

/** The picture an element shows: its own, a video's poster, or a child image. */
function pictureOf(element: Element): string | null {
  if (element instanceof HTMLImageElement) {
    return element.currentSrc || element.src || null
  }
  if (element instanceof HTMLVideoElement) {
    return element.poster || null
  }
  const image = element.querySelector('img')
  return image ? image.currentSrc || image.src || null : null
}

/** A box worth flying from or to: not empty and on screen. */
function usableBox(rect: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left >= 0 &&
    rect.top >= 0 &&
    rect.right <= window.innerWidth &&
    rect.bottom <= window.innerHeight
  )
}

function place(element: HTMLElement, rect: DOMRect): void {
  Object.assign(element.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    transform: `translate(${rect.left}px, ${rect.top}px)`,
    transformOrigin: '0 0',
    margin: '0',
    pointerEvents: 'none',
  })
  element.setAttribute(MORPH_ATTRIBUTE, '')
  element.setAttribute('aria-hidden', 'true')
}

function createGhost(src: string, rect: DOMRect): HTMLImageElement {
  const ghost = document.createElement('img')
  ghost.alt = ''
  ghost.decoding = 'sync'
  ghost.src = src
  place(ghost, rect)
  Object.assign(ghost.style, {
    objectFit: 'cover',
    maxWidth: 'none',
    zIndex: '2147483001',
  })
  document.body.append(ghost)
  return ghost
}

function createVeil(layer: HTMLElement): HTMLElement | null {
  const surface = (layer.firstElementChild as HTMLElement | null) ?? layer
  const color = getComputedStyle(surface).backgroundColor
  const rect = layer.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return null
  const veil = document.createElement('div')
  place(veil, rect)
  Object.assign(veil.style, { background: color, zIndex: '2147483000' })
  document.body.append(veil)
  return veil
}

function flightFrames(from: DOMRect, to: DOMRect): Keyframe[] {
  const scaleX = from.width / to.width
  const scaleY = from.height / to.height
  return [
    {
      transform: `translate(${from.left}px, ${from.top}px) scale(${scaleX}, ${scaleY})`,
    },
    { transform: `translate(${to.left}px, ${to.top}px)` },
  ]
}

// --- The morph -------------------------------------------------------------------

/** morph() over an explicit environment (tests). */
export async function morphWith(
  env: MorphEnvironment,
  update: () => void,
  options: MorphOptions = {},
): Promise<void> {
  // A morph still running jumps to its end: its update has happened.
  running?.finish()

  const reduced = env.reducedMotion()
  const morphMs = cssMs('--dur-morph', FALLBACK_MORPH_MS)
  const fadeMs = reduced ? cssMs('--dur-1', FALLBACK_FADE_MS) : morphMs
  const ease = easing()

  const from = reduced ? null : (options.from?.() ?? null)
  const fromRect = from?.getBoundingClientRect() ?? null
  const src = from && fromRect && usableBox(fromRect) ? pictureOf(from) : null
  const ghost = src && fromRect ? createGhost(src, fromRect) : null
  const leaving = options.leave?.() ?? null
  const veil = leaving ? createVeil(leaving) : null

  const animations: Animation[] = []
  let target: HTMLElement | null = null
  let targetOpacity = ''
  let done = false
  const cleanUp = () => {
    if (done) return
    done = true
    ghost?.remove()
    veil?.remove()
    if (target) target.style.opacity = targetOpacity
    if (running === handle) setRunning(null)
  }
  const handle = {
    finish() {
      for (const animation of animations) animation.finish()
      cleanUp()
    },
  }
  setRunning(handle)

  try {
    env.flush(update)

    const entering = options.enter?.() ?? null
    if (entering && fadeMs > 1) {
      animations.push(
        entering.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: fadeMs,
          easing: ease,
        }),
      )
    }
    if (veil) {
      animations.push(
        veil.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: fadeMs,
          easing: ease,
          fill: 'forwards',
        }),
      )
    }

    const reached = options.to
      ? await withTimeout(options.to(), null, env.timeoutMs)
      : null
    if (done) return
    const toRect = reached?.getBoundingClientRect() ?? null
    if (
      ghost &&
      fromRect &&
      reached instanceof HTMLElement &&
      reached.isConnected &&
      toRect &&
      usableBox(toRect)
    ) {
      target = reached
      targetOpacity = reached.style.opacity
      reached.style.opacity = '0'
      Object.assign(ghost.style, {
        width: `${toRect.width}px`,
        height: `${toRect.height}px`,
      })
      animations.push(
        ghost.animate(flightFrames(fromRect, toRect), {
          duration: morphMs,
          easing: ease,
          fill: 'forwards',
        }),
      )
    } else {
      ghost?.remove()
    }

    await Promise.all(
      animations.map((animation) => animation.finished.catch(() => {})),
    )
  } finally {
    cleanUp()
  }
}

/**
 * Runs `update` (a React state change) with the morph. Resolves when the
 * morph has finished.
 */
export function morph(
  update: () => void,
  options: MorphOptions = {},
): Promise<void> {
  return morphWith(
    {
      reducedMotion: prefersReducedMotion,
      flush: (change) => flushSync(change),
      timeoutMs: MORPH_TARGET_TIMEOUT_MS,
    },
    update,
    options,
  )
}
