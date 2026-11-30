import { describe, expect, it } from 'vitest'
import { targetIndex } from './controller'
import { computeJustifiedLayout } from './justifiedLayout'

// grid.move-focus's index rule (D68): where focus goes for each direction.

const layout = computeJustifiedLayout(
  Array.from({ length: 10 }, (_, index) => [index + 1, 300, 200, 0]).flat(),
  { containerWidth: 1000, targetHeight: 200, gap: 2 },
)

describe('targetIndex', () => {
  it('starts at the first tile in view when nothing is focused', () => {
    expect(targetIndex(layout, -1, 'right', 0, 4)).toBe(4)
    expect(targetIndex(layout, -1, 'down', 0, 99)).toBe(9)
    expect(targetIndex(layout, -1, 'last', 0, 4)).toBe(9)
    expect(targetIndex(layout, -1, 'first', 0, 4)).toBe(0)
  })

  it('moves by item, row and page, clamped at the ends', () => {
    expect(targetIndex(layout, 0, 'left')).toBe(0)
    expect(targetIndex(layout, 3, 'right')).toBe(4)
    expect(targetIndex(layout, 1, 'down')).toBe(5)
    expect(targetIndex(layout, 1, 'page-down', 10)).toBe(5)
    expect(targetIndex(layout, 9, 'page-up', 1000)).toBe(1)
  })

  it('has nowhere to go in an empty grid', () => {
    const empty = computeJustifiedLayout([], {
      containerWidth: 1000,
      targetHeight: 200,
      gap: 2,
    })
    expect(targetIndex(empty, -1, 'right')).toBe(-1)
  })
})
