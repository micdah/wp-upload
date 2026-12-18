import { describe, expect, it } from 'vitest'
import {
  composeMotion,
  cssTransform,
  type Motion,
  motionAt,
  type Orientation,
  REST,
  reorientMotion,
} from './reorient'

const upright: Orientation = { turns: 0, flipH: false, flipV: false, scale: 1 }
const right = (o: Orientation): Orientation => ({
  ...o,
  // session.rotate(…, 1): with one flip on, the inner turn runs backwards.
  turns: o.turns + (o.flipH !== o.flipV ? -90 : 90),
})
const left = (o: Orientation): Orientation => ({
  ...o,
  turns: o.turns - (o.flipH !== o.flipV ? -90 : 90),
})

type Matrix = [number, number, number, number]

function multiply([a, b, c, d]: Matrix, [e, f, g, h]: Matrix): Matrix {
  return [a * e + c * f, b * e + d * f, a * g + c * h, b * g + d * h]
}

function rotation(degrees: number): Matrix {
  const r = (degrees * Math.PI) / 180
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r)]
}

/** The image's own `scale(flips) rotate(turns)` at the layout's scale. */
function placement(o: Orientation): Matrix {
  const flips: Matrix = [
    o.flipH ? -o.scale : o.scale,
    0,
    0,
    o.flipV ? -o.scale : o.scale,
  ]
  return multiply(flips, rotation(o.turns))
}

function matrixOf({ angle, sx, sy }: Motion): Matrix {
  return multiply(rotation(angle), [sx, 0, 0, sy])
}

function close(actual: readonly number[], expected: readonly number[]) {
  expect(actual.map((value) => Math.round(value * 1e6) / 1e6 + 0)).toEqual(
    expected.map((value) => Math.round(value * 1e6) / 1e6 + 0),
  )
}

describe('reorientMotion', () => {
  it('shows the new layout where the old one was, for every turn and flip', () => {
    const orientations: Orientation[] = []
    for (const turns of [-180, -90, 0, 90, 270]) {
      for (const flipH of [false, true]) {
        for (const flipV of [false, true]) {
          orientations.push({ turns, flipH, flipV, scale: 1 + turns / 1000 })
        }
      }
    }
    for (const previous of orientations) {
      for (const next of orientations) {
        // M(motion) · P(next) = P(previous)
        close(
          multiply(matrixOf(reorientMotion(previous, next)), placement(next)),
          placement(previous),
        )
      }
    }
  })

  it('starts a right turn a quarter turn back (clockwise), at the old scale', () => {
    expect(reorientMotion(upright, { ...right(upright), scale: 0.5 })).toEqual({
      angle: -90,
      sx: 2,
      sy: 2,
    })
    // One flip on: the inner turn runs backwards, the screen turn doesn't.
    const flipped = { ...upright, flipH: true }
    expect(reorientMotion(flipped, right(flipped)).angle).toBe(-90)
  })

  it('starts a flip mirrored, without a turn', () => {
    expect(reorientMotion(upright, { ...upright, flipH: true })).toEqual({
      angle: 0,
      sx: -1,
      sy: 1,
    })
  })
})

describe('a change during an animation carries on with the same winding', () => {
  /** The start of the next animation, `progress` into the running one. */
  function carryOn(running: Motion, progress: number, next: Motion) {
    return composeMotion(motionAt(running, progress), next)
  }

  it('three quick rights keep turning clockwise (no short way back)', () => {
    const o1 = right(upright)
    const o2 = right(o1)
    const o3 = right(o2)
    const first = reorientMotion(upright, o1)
    const second = carryOn(first, 0.1, reorientMotion(o1, o2))
    expect(second?.angle).toBeCloseTo(-171)
    const third = carryOn(second as Motion, 0.05, reorientMotion(o2, o3))
    // 252° still to go, clockwise: rotate(-252deg) → rotate(0deg).
    expect(third?.angle).toBeCloseTo(-252.45)
    expect(cssTransform(third as Motion)).toMatch(/^rotate\(-252\.45/)
  })

  it('a second turn before the first moved is a half turn the same way', () => {
    const o1 = right(upright)
    const start = carryOn(
      reorientMotion(upright, o1),
      0,
      reorientMotion(o1, right(o1)),
    )
    expect(start?.angle).toBe(-180)
  })

  it('right then left turns back from where it is', () => {
    const o1 = right(upright)
    const start = carryOn(
      reorientMotion(upright, o1),
      0.5,
      reorientMotion(o1, left(o1)),
    )
    expect(start?.angle).toBeCloseTo(45)
  })

  it('Undo mid-turn goes back the way it came', () => {
    const o1 = right(upright)
    // Undo restores the earlier orientation.
    const start = carryOn(
      reorientMotion(upright, o1),
      0.25,
      reorientMotion(o1, upright),
    )
    expect(start?.angle).toBeCloseTo(22.5)
    expect(start?.sx).toBeCloseTo(1)
  })

  it('a flip mid-turn keeps turning and squashes, never spins', () => {
    const o1 = right(upright)
    const start = carryOn(
      reorientMotion(upright, o1),
      0.5,
      reorientMotion(o1, { ...o1, flipH: true }),
    )
    expect(start).toEqual({ angle: -45, sx: -1, sy: 1 })
  })

  it('a turn halfway through a flip snaps (null)', () => {
    const flip = reorientMotion(upright, { ...upright, flipH: true })
    expect(carryOn(flip, 0.5, reorientMotion(upright, right(upright)))).toBe(
      null,
    )
    // At its very start a flip is still a clean mirror.
    expect(carryOn(flip, 0, { angle: -90, sx: 1, sy: 1 })).toEqual({
      angle: 90,
      sx: -1,
      sy: 1,
    })
  })

  it('ends at rest', () => {
    expect(motionAt({ angle: -270, sx: 2, sy: -2 }, 1)).toEqual(REST)
  })
})
