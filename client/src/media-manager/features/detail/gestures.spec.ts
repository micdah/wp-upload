import { describe, expect, it } from 'vitest'
import { toggledZoom } from '../../core/state/store'
import {
  anchoredScroll,
  COMMIT_PX,
  clampPinch,
  dragAxis,
  gestureFactor,
  gestureStartScale,
  RESISTANCE,
  SLOP_PX,
  settleZoom,
  swipeDirection,
  swipeOffset,
  velocityOf,
  WHEEL_MAX_PX,
  wheelZoomFactor,
} from './gestures'

describe('dragAxis', () => {
  it('is undecided inside the slop, so a tap stays a tap', () => {
    expect(dragAxis(SLOP_PX - 1, 0)).toBeNull()
    expect(dragAxis(3, 3)).toBeNull()
  })

  it('picks the axis the finger moved most along', () => {
    expect(dragAxis(-20, 5)).toBe('x')
    expect(dragAxis(4, 30)).toBe('y')
  })
})

describe('swipeOffset', () => {
  it('follows the finger where there is an item that way', () => {
    expect(swipeOffset(-120, true, true)).toBe(-120)
    expect(swipeOffset(80, true, false)).toBe(80)
  })

  it('resists where there is nothing further (system.md §5)', () => {
    // Moving left heads for the next item; at the last one it resists.
    expect(swipeOffset(-100, true, false)).toBeCloseTo(-100 * RESISTANCE)
    expect(swipeOffset(100, false, true)).toBeCloseTo(100 * RESISTANCE)
  })
})

describe('velocityOf', () => {
  it('measures over the last 100 ms only', () => {
    const samples = [
      { x: 0, t: 0 },
      { x: 10, t: 400 },
      { x: 20, t: 450 },
      { x: 70, t: 500 },
    ]
    // From the oldest sample within 100 ms of the last one (x 10 at 400 ms).
    expect(velocityOf(samples)).toBeCloseTo((70 - 10) / 100)
  })

  it('is 0 without movement in time', () => {
    expect(velocityOf([])).toBe(0)
    expect(velocityOf([{ x: 5, t: 10 }])).toBe(0)
  })
})

describe('swipeDirection', () => {
  it('commits past 64 px, leftwards to the next item', () => {
    expect(swipeDirection(-COMMIT_PX, 0)).toBe(1)
    expect(swipeDirection(COMMIT_PX + 10, 0)).toBe(-1)
  })

  it('commits on a fast flick in the same direction', () => {
    expect(swipeDirection(-30, -0.8)).toBe(1)
    expect(swipeDirection(30, 0.8)).toBe(-1)
  })

  it('snaps back on a short, slow drag, a tiny flick or a flick back', () => {
    expect(swipeDirection(-40, -0.1)).toBeNull()
    expect(swipeDirection(-10, -2)).toBeNull()
    expect(swipeDirection(-40, 0.9)).toBeNull()
  })
})

describe('settleZoom (continuous zoom)', () => {
  it('settles at the scale the pinch reached', () => {
    // Fit shows a large photo at 30 % of its pixels.
    expect(settleZoom(0.42, 0.3)).toBe(0.42)
    expect(settleZoom(0.7371, 0.3)).toBe(0.737)
    expect(settleZoom(1.5, 0.3)).toBe(1.5)
  })

  it('snaps to Fit and to 50, 100 and 200 % when close', () => {
    expect(settleZoom(0.31, 0.3)).toBe('fit')
    expect(settleZoom(0.51, 0.3)).toBe(0.5)
    expect(settleZoom(0.97, 0.3)).toBe(1)
    expect(settleZoom(1.04, 0.3)).toBe(1)
    expect(settleZoom(1.93, 0.3)).toBe(2)
  })

  it('pinching in past Fit goes back to Fit', () => {
    expect(settleZoom(0.1, 0.3)).toBe('fit')
    expect(settleZoom(0.29, 0.3)).toBe('fit')
  })

  it('stops at 200 %', () => {
    expect(settleZoom(5, 0.3)).toBe(2)
    expect(settleZoom(9, 1)).toBe(2)
    // Fit and a step the same size: Fit wins.
    expect(settleZoom(1, 1)).toBe('fit')
  })

  it('ignores nonsense', () => {
    expect(settleZoom(Number.NaN, 0.3)).toBe('fit')
    expect(settleZoom(0, 0.3)).toBe('fit')
    expect(settleZoom(1, 0)).toBe('fit')
  })
})

describe('gestureFactor (Safari gesture events, a trackpad pinch)', () => {
  it('is the scale relative to the gesturestart', () => {
    expect(gestureFactor(1, 1)).toBe(1)
    expect(gestureFactor(2.5, 1)).toBe(2.5)
    expect(gestureFactor(0.5, 1)).toBe(0.5)
    // A gesturestart that already carried a scale.
    expect(gestureFactor(1.5, 1.2)).toBeCloseTo(1.25)
  })

  it('continues a pinch it took over from where it was', () => {
    // A touch pinch at 1.2× when Safari's gesture events took over.
    expect(gestureFactor(1, 1, 1.2)).toBeCloseTo(1.2)
    expect(gestureFactor(2, 1, 1.2)).toBeCloseTo(2.4)
  })

  it('ignores a missing or broken scale', () => {
    expect(gestureFactor(Number.NaN, 1, 1.3)).toBe(1.3)
    expect(gestureFactor(0, 1)).toBe(1)
    expect(gestureFactor(2, 0)).toBe(2)
  })
})

describe('gestureStartScale (what a gesture taking over counts from)', () => {
  it('is the gesturestart’s own scale', () => {
    expect(gestureStartScale('gesturestart', 1, false)).toBe(1)
    expect(gestureStartScale('gesturestart', 1.1, true)).toBe(1.1)
  })

  it('continues a running pinch from the takeover event, so nothing counts twice', () => {
    // A touch pinch at 1.2× is running; the first gesture event seen is a
    // gesturechange at 1.3 (its gesturestart went elsewhere).
    const start = gestureStartScale('gesturechange', 1.3, true)
    expect(start).toBe(1.3)
    expect(gestureFactor(1.3, start, 1.2)).toBeCloseTo(1.2)
    expect(gestureFactor(1.56, start, 1.2)).toBeCloseTo(1.44)
  })

  it('counts from 1 when a gesture is first seen mid-way with no pinch running', () => {
    expect(gestureStartScale('gesturechange', 1.5, false)).toBe(1)
    expect(gestureFactor(1.5, 1)).toBe(1.5)
  })

  it('ignores a broken scale', () => {
    expect(gestureStartScale('gesturestart', Number.NaN, false)).toBe(1)
    expect(gestureStartScale('gesturechange', 0, true)).toBe(1)
  })
})

describe('toggledZoom (double-click/double tap zoom)', () => {
  it('toggles Fit and 100 %; any other zoom goes back to Fit', () => {
    expect(toggledZoom('fit')).toBe(1)
    expect(toggledZoom(1)).toBe('fit')
    expect(toggledZoom(1.37)).toBe('fit')
  })
})

describe('anchoredScroll (the zoom keeps the pinch point in place)', () => {
  it('puts the point of the picture under the pointer', () => {
    // The picture laid out 2000 px wide at offset 40; the point at 25 % of
    // it was 300 px from the stage's visible left edge.
    expect(anchoredScroll(40, 2000, 0.25, 300)).toBe(240)
    // Centred, as the keyboard zoom does.
    expect(anchoredScroll(0, 1000, 0.5, 400)).toBe(100)
  })
})

describe('wheelZoomFactor (ctrl+wheel, a trackpad pinch)', () => {
  it('zooms in on a negative delta and out on a positive one, symmetrically', () => {
    expect(wheelZoomFactor(-10)).toBeGreaterThan(1)
    expect(wheelZoomFactor(10)).toBeLessThan(1)
    expect(wheelZoomFactor(-10) * wheelZoomFactor(10)).toBeCloseTo(1)
  })

  it('adds up over many small events like one big one', () => {
    let factor = 1
    for (let step = 0; step < 5; step += 1) factor *= wheelZoomFactor(-7)
    expect(factor).toBeCloseTo(wheelZoomFactor(-35))
  })

  it('is exponential: 100 px of trackpad pinch is e×', () => {
    let factor = 1
    for (let step = 0; step < 10; step += 1) factor *= wheelZoomFactor(-10)
    expect(factor).toBeCloseTo(Math.E)
  })

  it('caps one big event (a mouse wheel notch)', () => {
    expect(wheelZoomFactor(-120)).toBeCloseTo(wheelZoomFactor(-WHEEL_MAX_PX))
    expect(wheelZoomFactor(-120)).toBeCloseTo(Math.exp(0.5))
    expect(wheelZoomFactor(Number.NaN)).toBe(1)
  })

  it('turns line deltas into pixels', () => {
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(wheelZoomFactor(-48))
  })
})

describe('clampPinch', () => {
  it('keeps a live pinch within bounds and ignores nonsense', () => {
    expect(clampPinch(2)).toBe(2)
    expect(clampPinch(1000)).toBe(10)
    expect(clampPinch(0.001)).toBe(0.1)
    expect(clampPinch(Number.NaN)).toBe(1)
    expect(clampPinch(0)).toBe(1)
  })
})
