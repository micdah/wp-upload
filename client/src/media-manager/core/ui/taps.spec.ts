import { describe, expect, it } from 'vitest'
import { DOUBLE_TAP_MS, DOUBLE_TAP_PX, isDoubleTap } from './taps'

describe('isDoubleTap (the stage’s zoom toggle, the grid’s two-tap open)', () => {
  it('needs two taps close in time and place', () => {
    const first = { x: 100, y: 100, t: 1000 }
    expect(isDoubleTap(null, first)).toBe(false)
    expect(isDoubleTap(first, { x: 110, y: 95, t: 1200 })).toBe(true)
    expect(isDoubleTap(first, { x: 100, y: 100, t: 1301 })).toBe(false)
    expect(isDoubleTap(first, { x: 140, y: 100, t: 1100 })).toBe(false)
    expect(isDoubleTap(first, { x: 100, y: 100, t: 900 })).toBe(false)
  })

  it('takes the limits inclusively', () => {
    const first = { x: 0, y: 0, t: 0 }
    expect(
      isDoubleTap(first, { x: DOUBLE_TAP_PX, y: 0, t: DOUBLE_TAP_MS }),
    ).toBe(true)
  })
})
