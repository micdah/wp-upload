import { describe, expect, it } from 'vitest'
import { describeEvent } from './gestureLog'

describe('the gesture log', () => {
  it('describes a ctrl+wheel pinch by its delta, modifiers and position', () => {
    const wheel = new WheelEvent('wheel', {
      deltaY: -12.346,
      ctrlKey: true,
      clientX: 10,
      clientY: 21,
    })
    expect(describeEvent(wheel)).toBe(
      'wheel deltaY=-12.35 mode=0 ctrl=y meta=n at=10,21',
    )
  })

  it('describes a pointer by its type and id', () => {
    const pointer = new PointerEvent('pointerdown', {
      pointerType: 'touch',
      pointerId: 3,
      clientX: 5,
      clientY: 6,
    })
    expect(describeEvent(pointer)).toBe(
      'pointerdown pointerType=touch id=3 ctrl=n meta=n at=5,6',
    )
  })

  it("describes Safari's gesture events by their scale", () => {
    const gesture = Object.assign(new Event('gesturechange'), {
      scale: 1.23456,
    })
    expect(describeEvent(gesture)).toBe('gesturechange scale=1.235')
  })
})
