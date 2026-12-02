// Pointer gestures on the stage:
//
// - drag to pan a zoomed picture (mouse, pen and one finger), with the grab
//   cursor (interaction-spec §5);
// - swipe to step on touch (system.md §5): the picture follows the finger,
//   with resistance where there is nothing further, and commits past 64 px
//   or on a flick;
// - pinch to zoom: the picture scales live around the pinch, then settles
//   at the scale reached (gestures.settleZoom), keeping the point under the
//   pinch where it is. One source drives a pinch at a time:
//   - touch pointers (a touchscreen), until Safari's gesture events arrive
//     for the same pinch and take over;
//   - Safari's gesturestart/change/end, whose `scale` is relative to their
//     gesturestart. A trackpad pinch in Safari (iPadOS with a Magic Keyboard,
//     macOS) sends these and no touches at all;
//   - ctrl+wheel: a trackpad pinch in Chrome, Edge and Firefox, and Ctrl
//     with a mouse wheel. It settles once the wheel rests. Cmd+wheel does
//     the same in desktop browsers (iPadOS doesn't pass Cmd to wheel
//     events, and keeps a trackpad pinch as its own page zoom);
// - any other wheel over the stage (a two-finger trackpad scroll, a mouse
//   wheel): when zoomed the browser scrolls the stage itself, on its
//   compositor (`overscroll-behavior: contain` keeps it from the page). A
//   pan written from script per event was janky on the iPad. At Fit the
//   stage has nothing to scroll, so a vertical one is cancelled; a
//   horizontal one passes, for the browser's swipe back (which closes
//   detail through history);
// - a double tap toggles Fit ↔ 100 % around the tap (onDoubleTap; the stage
//   handles a mouse's double-click itself).
//
// The stage is `touch-action: none`, so the browser neither scrolls nor
// zooms the page under these gestures; a zoomed picture pans here instead
// of by native scrolling (a pinch can't start while the browser pans).
// iPad Safari zooms the page on a pinch regardless, so over a zoomable
// picture the stage also cancels WebKit's gesture events, two-finger
// touchmoves and ctrl+wheel (non-passive native listeners). Gesture events
// are heard on the window and claimed when they are over the stage, by
// target or, for one aimed at the document, by position. Elsewhere the page
// still zooms (accessibility).
// Controls inside the stage (the player bar, buttons, links) are left alone.
// A press that became a drag doesn't also click (e.g. play a video).
//
// The math is in gestures.ts. Positions are written straight to the slot's
// style while a finger moves, without React renders.

import {
  type PointerEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { ZoomLevel } from '../../core/state/store'
import { isDoubleTap, type TapSample } from '../../core/ui/taps'
import {
  clampPinch,
  distance,
  dragAxis,
  gestureFactor,
  gestureStartScale,
  type PointerSample,
  settleZoom,
  swipeDirection,
  swipeOffset,
  velocityOf,
  WHEEL_SETTLE_MS,
  wheelZoomFactor,
} from './gestures'

/** What is that way: an item, the end of the collection, or nothing known. */
export type StepTarget = 'item' | 'edge' | 'none'

export interface StageGestureOptions {
  scrollRef: RefObject<HTMLElement | null>
  slotRef: RefObject<HTMLElement | null>
  mediaRef: RefObject<HTMLElement | null>
  zoomed: boolean
  /** The item can zoom (images and SVG). */
  zoomable: boolean
  /** The scale the picture is shown at now, and at Fit (1 = its own pixels). */
  scales(): { now: number; fit: number }
  stepTarget(direction: 1 | -1): StepTarget
  /** Two taps on the stage, close in time and place (client px). */
  onDoubleTap(point: { x: number; y: number }): void
  /** A swipe asks to step (also at an end: the step nudges there, D34). */
  onSwipe(direction: 1 | -1): void
  /**
   * A pinch settled on `level`. `centre` is the point of the picture it was
   * made around (0–1), `anchor` where that point was on screen (client px).
   * Returns true when the stage re-lays out for it; the stage then clears the
   * live transform itself (clearPinchTransform), in the same frame.
   */
  onPinch(
    level: ZoomLevel,
    centre: { x: number; y: number },
    anchor: { x: number; y: number },
  ): boolean
}

/** How long after a drag its click may still arrive (and is swallowed). */
const CLICK_AFTER_DRAG_MS = 300

/** Anything inside the stage that handles its own pointer input. */
export const STAGE_CONTROL =
  'button, a, input, select, textarea, [data-mm-player]'

type Gesture =
  | { kind: 'idle' }
  | {
      kind: 'press' | 'pan' | 'swipe'
      pointerId: number
      touch: boolean
      x: number
      y: number
      scrollLeft: number
      scrollTop: number
      samples: PointerSample[]
    }
  | {
      kind: 'pinch'
      /** What started it; touch pinches hand over to `gesture` on Safari. */
      source: PinchSource
      startDistance: number
      /** The scale the picture was shown at when the pinch began. */
      scale: number
      /** The live factor on top of `scale`. */
      factor: number
      centre: { x: number; y: number }
      /** Where the pinch was made (client px); the zoom keeps it in place. */
      anchor: { x: number; y: number }
      /** For `gesture`: the event's scale at its gesturestart… */
      gestureStart: number
      /** …and the factor the pinch had then. */
      gestureFrom: number
    }
  /** After a pinch, until every finger has lifted. */
  | { kind: 'settling' }

type PinchSource = 'touch' | 'gesture' | 'wheel'

/** WebKit's GestureEvent (Safari only; not in lib.dom). */
interface WebKitGestureEvent extends UIEvent {
  readonly scale: number
  readonly clientX?: number
  readonly clientY?: number
}

/** Drops a pinch's live transform (the stage, after it re-laid out). */
export function clearPinchTransform(slot: HTMLElement | null): void {
  resetSlot(slot, false)
}

function resetSlot(slot: HTMLElement | null, animate: boolean): void {
  if (!slot) return
  slot.style.transition = animate
    ? 'transform var(--dur-2) var(--ease-out)'
    : ''
  slot.style.transform = ''
  slot.style.transformOrigin = ''
}

function midpoint(points: Iterable<{ x: number; y: number }>): {
  x: number
  y: number
} {
  let x = 0
  let y = 0
  let count = 0
  for (const point of points) {
    x += point.x
    y += point.y
    count += 1
  }
  return count > 0 ? { x: x / count, y: y / count } : { x: 0, y: 0 }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

export function useStageGestures(options: StageGestureOptions) {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const gesture = useRef<Gesture>({ kind: 'idle' })
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const suppressClick = useRef(false)
  const lastTap = useRef<TapSample | null>(null)
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [panning, setPanning] = useState(false)

  /** Starts a pinch around a point on screen; a drag in progress ends. */
  const beginPinch = useCallback(
    (
      source: PinchSource,
      point: { x: number; y: number },
      startDistance = 1,
    ) => {
      const { slotRef, mediaRef, scales } = optionsRef.current
      // A pinch is never half of a double tap.
      lastTap.current = null
      resetSlot(slotRef.current, false)
      const media = mediaRef.current?.getBoundingClientRect()
      const slot = slotRef.current?.getBoundingClientRect()
      if (slotRef.current && slot) {
        slotRef.current.style.transformOrigin = `${point.x - slot.left}px ${point.y - slot.top}px`
      }
      gesture.current = {
        kind: 'pinch',
        source,
        startDistance: Math.max(1, startDistance),
        scale: scales().now,
        factor: 1,
        anchor: point,
        gestureStart: 1,
        gestureFrom: 1,
        centre:
          media && media.width > 0 && media.height > 0
            ? {
                x: clamp01((point.x - media.left) / media.width),
                y: clamp01((point.y - media.top) / media.height),
              }
            : { x: 0.5, y: 0.5 },
      }
      setPanning(false)
    },
    [],
  )

  const startTouchPinch = useCallback(() => {
    const points = [...touches.current.values()]
    const [first, second] = points
    if (!first || !second) return
    beginPinch('touch', midpoint(points), distance(first, second))
  }, [beginPinch])

  /** Shows the pinch's live factor (relative to where it began). */
  const scalePinch = useCallback((factor: number) => {
    const current = gesture.current
    if (current.kind !== 'pinch') return
    current.factor = clampPinch(factor)
    const slot = optionsRef.current.slotRef.current
    if (slot) {
      slot.style.transition = 'none'
      slot.style.transform = `scale(${current.factor})`
    }
  }, [])

  /** Ends the pinch; unless cancelled it settles where it was let go (settleZoom). */
  const endPinch = useCallback((cancelled: boolean) => {
    const current = gesture.current
    if (current.kind !== 'pinch') return
    if (wheelTimer.current !== null) {
      clearTimeout(wheelTimer.current)
      wheelTimer.current = null
    }
    const { slotRef, scales, onPinch } = optionsRef.current
    gesture.current =
      touches.current.size > 0 ? { kind: 'settling' } : { kind: 'idle' }
    if (current.source !== 'wheel') {
      suppressClick.current = true
    }
    const relaid =
      !cancelled &&
      onPinch(
        settleZoom(current.scale * current.factor, scales().fit),
        current.centre,
        current.anchor,
      )
    if (!relaid) {
      resetSlot(slotRef.current, false)
    }
  }, [])

  // Native, non-passive listeners: React's wheel and touch listeners are
  // passive, and React knows no gesture events.
  useEffect(() => {
    const stage = optionsRef.current.scrollRef.current
    if (!stage) return
    const claims = () => optionsRef.current.zoomable

    const gesturePoint = (event: WebKitGestureEvent) => {
      const { clientX, clientY } = event
      if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
        return { x: clientX as number, y: clientY as number }
      }
      if (touches.current.size >= 2) return midpoint(touches.current.values())
      const box = stage.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    }
    /** Over the stage: aimed inside it, or aimed at no element and over it. */
    const overStage = (event: WebKitGestureEvent) => {
      const target = event.target
      if (target instanceof Node && stage.contains(target)) return true
      if (target instanceof Element) return false
      const { clientX, clientY } = event
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false
      const box = stage.getBoundingClientRect()
      const x = clientX as number
      const y = clientY as number
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    }
    /**
     * Hands the pinch to the gesture events, or starts one (a trackpad).
     * A pinch already running continues relative to this event's scale.
     * Starting mid-gesture (its gesturestart went elsewhere), the scale so
     * far counts, relative to 1.
     */
    const takeOver = (event: WebKitGestureEvent) => {
      const current = gesture.current
      const scale = gestureStartScale(
        event.type,
        event.scale,
        current.kind === 'pinch',
      )
      if (current.kind === 'pinch') {
        current.source = 'gesture'
        current.gestureStart = scale
        current.gestureFrom = current.factor
        if (wheelTimer.current !== null) {
          clearTimeout(wheelTimer.current)
          wheelTimer.current = null
        }
        return
      }
      beginPinch('gesture', gesturePoint(event))
      const started = gesture.current
      if (started.kind === 'pinch') started.gestureStart = scale
    }
    const onGestureStart = (event: Event) => {
      const gestureEvent = event as WebKitGestureEvent
      if (!claims() || !overStage(gestureEvent)) return
      event.preventDefault()
      takeOver(gestureEvent)
    }
    const onGestureChange = (event: Event) => {
      const gestureEvent = event as WebKitGestureEvent
      if (!claims()) return
      const current = gesture.current
      const ours = current.kind === 'pinch' && current.source === 'gesture'
      if (!ours && !overStage(gestureEvent)) return
      event.preventDefault()
      // A broken scale would snap the live zoom back: skip the event.
      const { scale } = gestureEvent
      if (!Number.isFinite(scale) || scale <= 0) return
      // A gesturestart that went elsewhere, or never came: start here.
      if (!ours) takeOver(gestureEvent)
      const pinch = gesture.current
      if (pinch.kind !== 'pinch') return
      scalePinch(
        gestureFactor(
          gestureEvent.scale,
          pinch.gestureStart,
          pinch.gestureFrom,
        ),
      )
    }
    const onGestureEnd = (event: Event) => {
      const gestureEvent = event as WebKitGestureEvent
      const current = gesture.current
      if (current.kind !== 'pinch' || current.source !== 'gesture') {
        if (claims() && overStage(gestureEvent)) event.preventDefault()
        return
      }
      event.preventDefault()
      const { scale } = gestureEvent
      if (Number.isFinite(scale) && scale > 0) {
        scalePinch(
          gestureFactor(scale, current.gestureStart, current.gestureFrom),
        )
      }
      endPinch(false)
    }
    // Belt and braces for iPad Safari: two fingers here never zoom the page.
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length >= 2 && claims()) event.preventDefault()
    }
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) {
        // Controls inside the stage (the player bar) keep their wheel.
        const target = event.target
        if (target instanceof Element && target.closest(STAGE_CONTROL)) return
        if (optionsRef.current.zoomed) return
        if (Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
          event.preventDefault()
        }
        return
      }
      if (!claims()) return
      event.preventDefault()
      let current = gesture.current
      if (current.kind !== 'pinch') {
        beginPinch('wheel', { x: event.clientX, y: event.clientY })
        current = gesture.current
      }
      // A touch or gesture pinch drives itself; its wheel echo is dropped.
      if (current.kind !== 'pinch' || current.source !== 'wheel') return
      scalePinch(
        current.factor * wheelZoomFactor(event.deltaY, event.deltaMode),
      )
      if (wheelTimer.current !== null) clearTimeout(wheelTimer.current)
      wheelTimer.current = setTimeout(() => {
        wheelTimer.current = null
        endPinch(false)
      }, WHEEL_SETTLE_MS)
    }

    const nonPassive = { passive: false }
    window.addEventListener('gesturestart', onGestureStart, nonPassive)
    window.addEventListener('gesturechange', onGestureChange, nonPassive)
    window.addEventListener('gestureend', onGestureEnd, nonPassive)
    stage.addEventListener('touchmove', onTouchMove, nonPassive)
    stage.addEventListener('wheel', onWheel, nonPassive)
    return () => {
      window.removeEventListener('gesturestart', onGestureStart)
      window.removeEventListener('gesturechange', onGestureChange)
      window.removeEventListener('gestureend', onGestureEnd)
      stage.removeEventListener('touchmove', onTouchMove)
      stage.removeEventListener('wheel', onWheel)
      if (wheelTimer.current !== null) {
        clearTimeout(wheelTimer.current)
        wheelTimer.current = null
      }
    }
  }, [beginPinch, scalePinch, endPinch])

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const target = event.target as Element
      if (event.button !== 0 || target.closest(STAGE_CONTROL)) {
        return
      }
      const { zoomed, zoomable, scrollRef } = optionsRef.current
      // A pen taps, swipes and double-taps like a finger.
      const touch = event.pointerType !== 'mouse'
      const current = gesture.current
      if (current.kind === 'pinch' && current.source === 'wheel') {
        endPinch(false)
      }
      if (touch) {
        // A new touch sequence: fingers whose lift we missed are gone.
        if (event.isPrimary) touches.current.clear()
        touches.current.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        })
        if (gesture.current.kind === 'pinch') {
          // Safari's gesturestart came first. A lone finger means that
          // pinch ended without a gestureend.
          if (touches.current.size > 1) return
          endPinch(true)
        }
        if (touches.current.size === 2 && zoomable) {
          startTouchPinch()
          return
        }
        if (touches.current.size !== 1) {
          return
        }
      } else if (!zoomed) {
        // A mouse or pen only drags to pan.
        return
      }
      const scroller = scrollRef.current
      gesture.current = {
        kind: 'press',
        pointerId: event.pointerId,
        touch,
        x: event.clientX,
        y: event.clientY,
        scrollLeft: scroller?.scrollLeft ?? 0,
        scrollTop: scroller?.scrollTop ?? 0,
        samples: [{ x: event.clientX, t: event.timeStamp }],
      }
    },
    [startTouchPinch, endPinch],
  )

  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (touches.current.has(event.pointerId)) {
        touches.current.set(event.pointerId, {
          x: event.clientX,
          y: event.clientY,
        })
      }
      const current = gesture.current
      const { slotRef, scrollRef, zoomed, stepTarget } = optionsRef.current
      if (current.kind === 'pinch') {
        // Safari's gesturechange drives a pinch once it is there.
        if (current.source === 'touch') {
          const [first, second] = [...touches.current.values()]
          if (first && second) {
            scalePinch(distance(first, second) / current.startDistance)
          }
        }
        return
      }
      if (current.kind === 'idle' || current.kind === 'settling') return
      if (event.pointerId !== current.pointerId) return
      // A mouse released outside the stage before the drag began sends us no
      // pointerup; without a button down this is hovering, not panning.
      if (!current.touch && event.buttons === 0) {
        gesture.current = { kind: 'idle' }
        setPanning(false)
        return
      }
      const dx = event.clientX - current.x
      const dy = event.clientY - current.y
      if (current.kind === 'press') {
        const axis = dragAxis(dx, dy)
        if (axis === null) return
        if (zoomed) {
          current.kind = 'pan'
          setPanning(true)
        } else if (current.touch && axis === 'x') {
          current.kind = 'swipe'
        } else {
          gesture.current = { kind: 'idle' }
          return
        }
        suppressClick.current = true
        capture(event.currentTarget, event.pointerId)
      }
      if (current.kind === 'pan') {
        const scroller = scrollRef.current
        if (scroller) {
          scroller.scrollLeft = current.scrollLeft - dx
          scroller.scrollTop = current.scrollTop - dy
        }
        return
      }
      // Swipe: the picture follows the finger.
      current.samples.push({ x: event.clientX, t: event.timeStamp })
      if (current.samples.length > 20) current.samples.shift()
      const offset = swipeOffset(
        dx,
        stepTarget(-1) === 'item',
        stepTarget(1) === 'item',
      )
      const slot = slotRef.current
      if (slot) {
        slot.style.transition = 'none'
        slot.style.transform = `translateX(${offset}px)`
      }
    },
    [scalePinch],
  )

  const finish = useCallback(
    (event: PointerEvent<HTMLElement>, cancelled: boolean) => {
      touches.current.delete(event.pointerId)
      const current = gesture.current
      const { slotRef, onSwipe, stepTarget } = optionsRef.current
      if (current.kind === 'pinch') {
        if (current.source === 'gesture') {
          // gestureend settles it, unless the last finger lifts first.
          if (touches.current.size === 0 && !cancelled) endPinch(false)
          return
        }
        if (current.source === 'wheel' || touches.current.size >= 2) return
        endPinch(cancelled)
        return
      }
      if (current.kind === 'settling') {
        if (touches.current.size === 0) gesture.current = { kind: 'idle' }
        return
      }
      if (current.kind === 'idle' || event.pointerId !== current.pointerId) {
        return
      }
      gesture.current = { kind: 'idle' }
      if (current.kind === 'pan') {
        setPanning(false)
        return
      }
      if (current.kind === 'press') {
        // A finger's tap: a second one close by is a double tap.
        if (current.touch && !cancelled) {
          const tap = { x: event.clientX, y: event.clientY, t: event.timeStamp }
          if (isDoubleTap(lastTap.current, tap)) {
            lastTap.current = null
            optionsRef.current.onDoubleTap(tap)
          } else {
            lastTap.current = tap
          }
        }
        return
      }
      if (current.kind !== 'swipe') return
      const dx = event.clientX - current.x
      current.samples.push({ x: event.clientX, t: event.timeStamp })
      const direction = cancelled
        ? null
        : swipeDirection(dx, velocityOf(current.samples))
      if (direction !== null && stepTarget(direction) === 'item') {
        resetSlot(slotRef.current, false)
        onSwipe(direction)
        return
      }
      resetSlot(slotRef.current, true)
      if (direction !== null && stepTarget(direction) === 'edge') {
        onSwipe(direction)
      }
    },
    [endPinch],
  )

  // A drag that ends sends at most one click right after it; a touch drag
  // usually sends none. So the suppression only lasts a moment.
  const expireSuppression = useCallback(() => {
    if (suppressClick.current) {
      setTimeout(() => {
        suppressClick.current = false
      }, CLICK_AFTER_DRAG_MS)
    }
  }, [])
  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      finish(event, false)
      expireSuppression()
    },
    [finish, expireSuppression],
  )
  const onPointerCancel = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      finish(event, true)
      expireSuppression()
    },
    [finish, expireSuppression],
  )

  /**
   * Swallows the click that ends a drag, a swipe or a pinch. Never a
   * keyboard activation (detail 0): Enter or Space on a control after a
   * swipe must still work.
   */
  const onClickCapture = useCallback((event: ReactMouseEvent) => {
    if (suppressClick.current && event.detail !== 0) {
      suppressClick.current = false
      event.stopPropagation()
      event.preventDefault()
    }
  }, [])

  /** A new press starts fresh (a drag that ended outside left no click). */
  const onPointerDownCapture = useCallback(() => {
    suppressClick.current = false
  }, [])

  return {
    panning,
    handlers: {
      onPointerDown,
      onPointerDownCapture,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onClickCapture,
    },
  }
}

/**
 * Keeps the drag's moves coming to the stage when the pointer leaves it.
 * A pointer the browser no longer knows (it lifted already) can't be
 * captured; the drag then just ends with it.
 */
function capture(element: Element, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId)
  } catch {
    // NotFoundError: no active pointer with that id.
  }
}
