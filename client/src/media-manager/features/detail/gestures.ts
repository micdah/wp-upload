// The stage's touch gestures as pure functions (tested in Node):
//
// - swipe to step (system.md §5): the picture follows the finger, with
//   resistance where there is nothing further, and commits past 64 px or
//   on a fast flick;
// - pinch to zoom: the pinch scales the picture live and settles at the
//   scale it reached (continuous zoom), between Fit and ZOOM_MAX, snapping
//   to Fit, 50, 100 and 200 % when close. Touch pointers, Safari's gesture
//   events (a trackpad pinch there has no touches) and ctrl+wheel (a
//   trackpad pinch in Chrome, Edge and Firefox) all feed it.
//
// useStageGestures.ts feeds them pointer, gesture and wheel events.

import type { ZoomLevel } from '../../core/state/store'

/** Movement before a press becomes a drag (a tap stays a tap). */
export const SLOP_PX = 8
/** A released swipe this far commits (system.md §5). */
export const COMMIT_PX = 64
/** A release this fast commits too (a flick), if it moved at least FLICK_MIN_PX. */
export const FLICK_PX_PER_MS = 0.5
export const FLICK_MIN_PX = 16
/** How much of the finger's travel the picture follows at an end. */
export const RESISTANCE = 0.35
/** The pointer samples a release's velocity is measured over. */
export const VELOCITY_WINDOW_MS = 100

/** Which way a drag goes once it passed the slop; null while it hasn't. */
export function dragAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) < SLOP_PX) {
    return null
  }
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
}

/**
 * Where the picture sits while a swipe follows the finger. Moving left
 * (dx < 0) heads for the next item; where there is none, it moves only a
 * fraction of the way.
 */
export function swipeOffset(
  dx: number,
  canPrevious: boolean,
  canNext: boolean,
): number {
  const towardNext = dx < 0
  const open = towardNext ? canNext : canPrevious
  return open ? dx : dx * RESISTANCE
}

export interface PointerSample {
  x: number
  /** milliseconds */
  t: number
}

/** px/ms over the last VELOCITY_WINDOW_MS of samples (0 with fewer than two). */
export function velocityOf(samples: readonly PointerSample[]): number {
  const last = samples.at(-1)
  if (!last) {
    return 0
  }
  let first = last
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index] as PointerSample
    if (last.t - sample.t > VELOCITY_WINDOW_MS) {
      break
    }
    first = sample
  }
  const elapsed = last.t - first.t
  return elapsed > 0 ? (last.x - first.x) / elapsed : 0
}

/**
 * What a released swipe asks for: the direction to step (1 = next, the
 * finger moved left), or null to snap back. Whether there is an item that
 * way is the caller's question; at an end the step nudges (D34).
 */
export function swipeDirection(dx: number, velocity: number): 1 | -1 | null {
  const far = Math.abs(dx) >= COMMIT_PX
  const flick =
    Math.abs(velocity) >= FLICK_PX_PER_MS &&
    Math.abs(dx) >= FLICK_MIN_PX &&
    Math.sign(velocity) === Math.sign(dx)
  if (!far && !flick) {
    return null
  }
  return dx < 0 ? 1 : -1
}

/** The distance between two touches. */
export function distance(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** The most a pinch zooms in: 200 % (Fit never upscales, so it is ≤ 100 %). */
export const ZOOM_MAX = 2
/** A pinch ending this close (as a ratio) to Fit or a step lands on it. */
export const SNAP_RATIO = 1.05

/** The zoom steps a pinch snaps to, besides Fit. */
const SNAP_STEPS = [0.5, 1, 2] as const

function nearRatio(a: number, b: number): boolean {
  return Math.max(a, b) / Math.min(a, b) <= SNAP_RATIO
}

/**
 * Where a pinch settles, for a picture shown at `scale` × its own pixels:
 * that scale (rounded to 0.1 %), Fit when at or below Fit, at most
 * ZOOM_MAX, and a step when within SNAP_RATIO of one.
 * `fitScale` is the scale Fit shows the picture at.
 */
export function settleZoom(scale: number, fitScale: number): ZoomLevel {
  if (!Number.isFinite(scale) || scale <= 0 || fitScale <= 0) {
    return 'fit'
  }
  const clamped = Math.min(ZOOM_MAX, scale)
  if (clamped <= fitScale || nearRatio(clamped, fitScale)) {
    return 'fit'
  }
  for (const step of SNAP_STEPS) {
    if (nearRatio(clamped, step)) {
      return step
    }
  }
  return Math.round(clamped * 1000) / 1000
}

/**
 * The live factor of a Safari gesture: its `scale` is relative to its own
 * gesturestart, so it is taken relative to `startScale` (the scale then) and
 * applied on top of the factor the pinch had when the gesture took over
 * (`fromFactor`, 1 unless a touch or wheel pinch was already under way).
 */
export function gestureFactor(
  scale: number,
  startScale: number,
  fromFactor = 1,
): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    return fromFactor
  }
  const base = Number.isFinite(startScale) && startScale > 0 ? startScale : 1
  return fromFactor * (scale / base)
}

/**
 * The scale a gesture's later `scale`s are taken relative to when it takes
 * a pinch over (gestureFactor's `startScale`): its own scale at its
 * gesturestart, or, from a gesturechange, at that event when a pinch is
 * already running (so the motion before it isn't counted twice); a
 * gesture first seen mid-way with no pinch running counts from 1.
 */
export function gestureStartScale(
  type: string,
  scale: number,
  pinchRunning: boolean,
): number {
  const valid = Number.isFinite(scale) && scale > 0
  return valid && (type === 'gesturestart' || pinchRunning) ? scale : 1
}

/**
 * The scroll offset (one axis) that puts a point of the picture at
 * `fraction` (0–1) of its size under the pointer, `anchor` px from the
 * stage's visible edge, once the picture is laid out at `mediaOffset` and
 * `mediaSize` in the stage's scroll coordinates.
 */
export function anchoredScroll(
  mediaOffset: number,
  mediaSize: number,
  fraction: number,
  anchor: number,
): number {
  return mediaOffset + fraction * mediaSize - anchor
}

/** How far a live pinch may scale the picture before it settles. */
export const PINCH_MIN = 0.1
export const PINCH_MAX = 10

export function clampPinch(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) {
    return 1
  }
  return Math.min(PINCH_MAX, Math.max(PINCH_MIN, factor))
}

/** ctrl+wheel: the scale change per pixel of wheel delta (a trackpad pinch). */
export const WHEEL_ZOOM_PER_PX = 0.01
/** The most one wheel event counts for: a mouse wheel notch is ~100 px. */
export const WHEEL_MAX_PX = 50
/** A ctrl+wheel pinch settles after this long without another event. */
export const WHEEL_SETTLE_MS = 200

/**
 * The scale factor one ctrl+wheel event asks for, exponential in the delta:
 * a trackpad pinch sends many small deltas (negative = spread = zoom in), a
 * mouse wheel notch one big one, capped at WHEEL_MAX_PX so a notch is a
 * step of about 1.65×. Line and page deltas (Firefox) are turned into
 * pixels first.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY)) {
    return 1
  }
  const pixels =
    deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY
  const capped = Math.max(-WHEEL_MAX_PX, Math.min(WHEEL_MAX_PX, pixels))
  return Math.exp(-capped * WHEEL_ZOOM_PER_PX)
}
