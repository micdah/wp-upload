import { describe, expect, it } from 'vitest'
import type { EditRequest } from '../../../../../shared/library-api'
import {
  canRedo,
  canUndo,
  commit,
  createSession,
  cropSize,
  cropSizeText,
  flip,
  isDirty,
  oriented,
  output,
  type Rect,
  ratioValue,
  redo,
  resetAll,
  resizedRect,
  rotate,
  type Session,
  setApplyTo,
  setCrop,
  setCropPosition,
  setCropSize,
  setMinCrop,
  setRatio,
  setScale,
  toEditRequest,
  togglePortrait,
  undo,
} from './session'

const MODIFIED = '2026-10-02T08:41:19Z'

// ---------------------------------------------------------------------------
// A pixel model, independent of the session's maths: a small image whose
// pixels are labelled, transformed the way the screen shows it (CSS
// `scale(fx, fy) rotate(turns)`: rotate first, then mirror) and the way the
// plugin applies a request (ops in order, then the crop).
// ---------------------------------------------------------------------------

type Grid = number[][]

function makeGrid(width: number, height: number): Grid {
  return Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => y * width + x),
  )
}

function rotateClockwise(grid: Grid): Grid {
  const height = grid.length
  const width = grid[0]?.length ?? 0
  return Array.from({ length: width }, (_, y) =>
    Array.from(
      { length: height },
      (_, x) => grid[height - 1 - x]?.[y] as number,
    ),
  )
}

function mirrorH(grid: Grid): Grid {
  return grid.map((row) => [...row].reverse())
}

function mirrorV(grid: Grid): Grid {
  return [...grid].reverse()
}

function cropGrid(grid: Grid, rect: Rect): Grid {
  return grid
    .slice(rect.y, rect.y + rect.h)
    .map((row) => row.slice(rect.x, rect.x + rect.w))
}

/** What the canvas shows for a session (before the crop). */
function displayed(grid: Grid, session: Session): Grid {
  let result = grid
  const quarterTurns = (((session.turns / 90) % 4) + 4) % 4
  for (let turn = 0; turn < quarterTurns; turn++) {
    result = rotateClockwise(result)
  }
  if (session.flipH) result = mirrorH(result)
  if (session.flipV) result = mirrorV(result)
  return result
}

/** What WordPress makes of a request, before scaling. */
function applied(grid: Grid, request: EditRequest): Grid {
  let result = grid
  for (const op of request.ops) {
    if (op.op === 'rotate') {
      for (let turn = 0; turn < op.angle / 90; turn++) {
        result = rotateClockwise(result)
      }
    } else if (op.op === 'flipH') {
      result = mirrorH(result)
    } else if (op.op === 'flipV') {
      result = mirrorV(result)
    } else {
      result = cropGrid(result, {
        x: op.x,
        y: op.y,
        w: op.width,
        h: op.height,
      })
    }
  }
  return result
}

function labelsIn(grid: Grid, rect: Rect): Set<number> {
  return new Set(cropGrid(grid, rect).flat())
}

type Step = 'left' | 'right' | 'flipH' | 'flipV'

function run(session: Session, step: Step): Session {
  switch (step) {
    case 'left':
      return rotate(session, -1)
    case 'right':
      return rotate(session, 1)
    case 'flipH':
      return flip(session, 'h')
    case 'flipV':
      return flip(session, 'v')
  }
}

/** Every sequence of up to `length` steps. */
function sequences(length: number): Step[][] {
  const steps: Step[] = ['left', 'right', 'flipH', 'flipV']
  let result: Step[][] = [[]]
  const all: Step[][] = [[]]
  for (let depth = 0; depth < length; depth++) {
    result = result.flatMap((sequence) =>
      steps.map((step) => [...sequence, step]),
    )
    all.push(...result)
  }
  return all
}

describe('rotate and flip with a crop', () => {
  const width = 7
  const height = 5
  const grid = makeGrid(width, height)
  const start = setCrop(createSession(width, height), {
    x: 1,
    y: 1,
    w: 4,
    h: 3,
  })
  const startLabels = labelsIn(grid, start.crop)

  it('keeps the crop on the same pixels through every combination', () => {
    for (const sequence of sequences(4)) {
      let session = commit(start)
      for (const step of sequence) {
        session = run(session, step)
        const shown = displayed(grid, session)
        expect(shown.length).toBe(oriented(session).h)
        expect(shown[0]?.length).toBe(oriented(session).w)
        expect(labelsIn(shown, session.crop), sequence.join(' ')).toEqual(
          startLabels,
        )
      }
    }
  })

  it('sends a recipe that makes exactly what the canvas shows', () => {
    for (const sequence of sequences(4)) {
      let session = commit(start)
      for (const step of sequence) {
        session = run(session, step)
      }
      const request = toEditRequest(session, MODIFIED)
      const expected = cropGrid(displayed(grid, session), session.crop)
      expect(applied(grid, request), sequence.join(' ')).toEqual(expected)
      // Rotate/flip → crop: at most one rotation and one mirror, before it.
      const names = request.ops.map((op) => op.op)
      expect(names.at(-1)).toBe('crop')
      expect(names.filter((name) => name === 'rotate').length).toBeLessThan(2)
      expect(names).not.toContain('flipV')
    }
  })

  it('sends no ops for a combination that ends where it began', () => {
    let session = createSession(width, height)
    session = flip(session, 'h')
    session = flip(session, 'v')
    session = rotate(session, 1)
    session = rotate(session, 1)
    expect(isDirty(session)).toBe(false)
    expect(toEditRequest(session, MODIFIED).ops).toEqual([])
  })

  it('rotates clockwise as the contract does, with the crop turned', () => {
    let session = setCrop(createSession(1572, 1179), {
      x: 100,
      y: 50,
      w: 800,
      h: 600,
    })
    session = rotate(session, 1)
    expect(oriented(session)).toEqual({ w: 1179, h: 1572 })
    expect(session.crop).toEqual({ x: 1179 - 650, y: 100, w: 600, h: 800 })
    expect(toEditRequest(session, MODIFIED).ops).toEqual([
      { op: 'rotate', angle: 90 },
      { op: 'crop', x: 529, y: 100, width: 600, height: 800 },
    ])
  })

  it('mirrors a flip as seen on screen after a rotation', () => {
    let session = createSession(40, 20)
    session = rotate(session, 1)
    session = flip(session, 'v')
    // A vertical flip after a quarter turn is a horizontal one after three.
    expect(toEditRequest(session, MODIFIED).ops).toEqual([
      { op: 'rotate', angle: 270 },
      { op: 'flipH' },
    ])
  })
})

describe('ratios', () => {
  it('fits the largest box of the ratio, centred on the crop', () => {
    let session = createSession(1600, 1000)
    session = setRatio(session, '1:1')
    expect(session.crop).toEqual({ x: 300, y: 0, w: 1000, h: 1000 })
    session = setRatio(session, '16:9')
    expect(session.crop.w).toBe(1600)
    expect(session.crop.h).toBeCloseTo(900)
    expect(session.crop.y).toBeCloseTo(50)
  })

  it('uses fixed ratios upright on a portrait image, and swaps', () => {
    let session = createSession(1000, 1600)
    expect(session.portrait).toBe(true)
    session = setRatio(session, '4:3')
    expect(ratioValue(session)).toBeCloseTo(3 / 4)
    expect(session.crop.w).toBe(1000)
    expect(session.crop.h).toBeCloseTo(1333.33, 1)
    session = togglePortrait(session)
    expect(ratioValue(session)).toBeCloseTo(4 / 3)
    expect(session.crop.w).toBe(1000)
    expect(session.crop.h).toBe(750)
  })

  it('follows the picture: Original is its shape, a rotation swaps the ratio', () => {
    let session = createSession(1500, 1000)
    session = setRatio(session, 'original')
    expect(ratioValue(session)).toBeCloseTo(1.5)
    session = setRatio(session, '3:2')
    expect(session.portrait).toBe(false)
    session = rotate(session, 1)
    expect(session.portrait).toBe(true)
    expect(ratioValue(session)).toBeCloseTo(2 / 3)
  })

  it('keeps the ratio when a corner is dragged, and fits the picture', () => {
    let session = createSession(1600, 900)
    session = setRatio(session, '1:1')
    const start = { ...session.crop }
    const grown = resizedRect(session, 'se', start, 500, 10)
    expect(grown.w).toBeCloseTo(grown.h)
    expect(grown.x).toBe(start.x)
    expect(grown.y + grown.h).toBeLessThanOrEqual(900)
    const moved = resizedRect(session, 'e', start, -200, 0)
    expect(moved.w).toBeCloseTo(moved.h)
    // A side handle grows the other axis around the centre.
    expect(moved.y + moved.h / 2).toBeCloseTo(start.y + start.h / 2)
  })

  it('shrinks a ratio crop from a corner along either axis', () => {
    let session = setRatio(createSession(1600, 1200), '4:3')
    session = setCrop(session, { x: 0, y: 0, w: 800, h: 600 })
    const narrower = resizedRect(session, 'se', session.crop, -80, 0)
    expect(narrower.w).toBeCloseTo(720)
    expect(narrower.h).toBeCloseTo(540)
    const shorter = resizedRect(session, 'se', session.crop, 0, -60)
    expect(shorter.w).toBeCloseTo(720)
    expect(shorter.h).toBeCloseTo(540)
  })

  it('keeps the starting shape while Shift is held on a free crop', () => {
    const session = setCrop(createSession(1000, 1000), {
      x: 0,
      y: 0,
      w: 400,
      h: 200,
    })
    const rect = resizedRect(session, 'se', session.crop, 200, 0, true)
    expect(rect.w / rect.h).toBeCloseTo(2)
  })
})

describe('clamping', () => {
  it('keeps a moved box inside the picture', () => {
    const session = setCrop(createSession(1000, 800), {
      x: 100,
      y: 100,
      w: 300,
      h: 200,
    })
    expect(resizedRect(session, 'move', session.crop, -500, 900)).toEqual({
      x: 0,
      y: 600,
      w: 300,
      h: 200,
    })
  })

  it('never makes a box smaller than the minimum or larger than the picture', () => {
    let session = createSession(1000, 800)
    session = setMinCrop(session, 80)
    const start = { x: 100, y: 100, w: 300, h: 200 }
    const tiny = resizedRect(session, 'nw', start, 1000, 1000)
    expect(tiny.w).toBe(80)
    expect(tiny.h).toBe(80)
    const huge = resizedRect(session, 'se', start, 5000, 5000)
    expect(huge.x + huge.w).toBe(1000)
    expect(huge.y + huge.h).toBe(800)
  })

  it('shrinks a typed crop size to fit and keeps its centre', () => {
    let session = createSession(1000, 800)
    session = setCropSize(session, 'w', 5000)
    expect(cropSize(session)).toEqual({ w: 1000, h: 800 })
    session = setRatio(session, '1:1')
    session = setCropSize(session, 'w', 400)
    expect(session.crop).toEqual({ x: 300, y: 200, w: 400, h: 400 })
    session = setCropSize(session, 'h', 10)
    expect(cropSize(session)).toEqual({ w: 50, h: 50 })
  })

  it('moves the crop to a typed position, keeping its size inside the picture', () => {
    let session = createSession(1000, 800)
    session = setCropSize(session, 'w', 400)
    session = setCropSize(session, 'h', 300)
    session = setCropPosition(session, 'x', 120)
    session = setCropPosition(session, 'y', 40)
    expect(session.crop).toEqual({ x: 120, y: 40, w: 400, h: 300 })
    session = setCropPosition(session, 'x', 5000)
    session = setCropPosition(session, 'y', 5000)
    expect(session.crop).toEqual({ x: 600, y: 500, w: 400, h: 300 })
    session = setCropPosition(session, 'x', -20)
    expect(session.crop.x).toBe(0)
    expect(canUndo(session)).toBe(true)
  })
})

describe('scale', () => {
  it('is down only and proportional, stored as a factor of the crop', () => {
    let session = createSession(1600, 1000)
    session = setScale(session, 'w', 800)
    expect(output(session)).toEqual({ w: 800, h: 500 })
    session = setScale(session, 'w', 4000)
    expect(session.scale).toBeNull()
    expect(output(session)).toEqual({ w: 1600, h: 1000 })
    session = setScale(session, 'h', 250)
    expect(output(session)).toEqual({ w: 400, h: 250 })
    // It follows a new crop.
    session = setCropSize(session, 'w', 800)
    expect(output(session)).toEqual({ w: 200, h: 250 })
  })

  it('sends a scale within 1 px of the crop’s proportions', () => {
    let session = setCrop(createSession(2560, 1707), {
      x: 13.4,
      y: 7.7,
      w: 1333.6,
      h: 750.2,
    })
    session = setScale(session, 'w', 1067)
    const request = toEditRequest(session, MODIFIED)
    const crop = request.ops.find((op) => op.op === 'crop')
    if (crop?.op !== 'crop' || !request.scale) {
      throw new Error('expected a crop and a scale')
    }
    const expectedHeight = Math.round(
      (request.scale.width * crop.height) / crop.width,
    )
    expect(Math.abs(expectedHeight - request.scale.height)).toBeLessThanOrEqual(
      1,
    )
    expect(request.scale.width).toBeLessThanOrEqual(crop.width)
    expect(request.scale.height).toBeLessThanOrEqual(crop.height)
  })

  it('keeps a 1 px scale-down of a wide crop', () => {
    const session = setScale(createSession(2560, 1707), 'w', 2559)
    expect(output(session).w).toBe(2559)
  })

  it('omits a scale that changes nothing', () => {
    const session = setScale(createSession(1600, 1000), 'w', 1600)
    expect(toEditRequest(session, MODIFIED).scale).toBeUndefined()
    expect(isDirty(session)).toBe(false)
  })
})

describe('the request', () => {
  it('rounds a crop made at the preview’s scale to whole file pixels', () => {
    // The canvas shows a 1536 px rendition of a 2560 px file at 0.4 screen
    // px per file px; a drag of 33 screen px is 82.5 file px.
    const scale = (1536 / 2560) * (1024 / 1536)
    let session = createSession(2560, 1707)
    session = setMinCrop(session, 50 / scale)
    const rect = resizedRect(
      session,
      'nw',
      session.crop,
      33 / scale,
      17 / scale,
    )
    session = commit(setCrop(session, rect))
    const request = toEditRequest(session, MODIFIED)
    expect(request.ops).toEqual([
      { op: 'crop', x: 83, y: 43, width: 2477, height: 1664 },
    ])
    for (const op of request.ops) {
      if (op.op === 'crop') {
        for (const value of [op.x, op.y, op.width, op.height]) {
          expect(Number.isInteger(value)).toBe(true)
        }
        expect(op.x + op.width).toBeLessThanOrEqual(2560)
        expect(op.y + op.height).toBeLessThanOrEqual(1707)
      }
    }
  })

  it('never rounds a crop past the picture’s edge', () => {
    const session = setCrop(createSession(100, 100), {
      x: 49.6,
      y: 0.4,
      w: 50.4,
      h: 99.6,
    })
    expect(toEditRequest(session, MODIFIED).ops).toEqual([
      { op: 'crop', x: 50, y: 0, width: 50, height: 100 },
    ])
  })

  it('labels a crop with the size the W and H fields show', () => {
    const session = createSession(1000, 800)
    // Rounding the width alone would say 100; the edges round to 0 and 101.
    const rect = { x: 0.4, y: 10.4, w: 100.4, h: 50.4 }
    expect(cropSizeText(session, rect)).toBe('101 × 51')
    expect(cropSize(setCrop(session, rect))).toEqual({ w: 101, h: 51 })
    expect(cropSizeText(setCrop(session, rect))).toBe('101 × 51')
  })

  it('carries "apply to" (nothumb for all sizes except the thumbnail) and the base version', () => {
    let session = createSession(1000, 800)
    session = setApplyTo(session, 'nothumb')
    expect(isDirty(session)).toBe(false)
    session = rotate(session, -1)
    expect(toEditRequest(session, MODIFIED)).toEqual({
      ops: [{ op: 'rotate', angle: 270 }],
      applyTo: 'nothumb',
      expectedModified: MODIFIED,
    })
  })
})

describe('isDirty', () => {
  it('is false until the image would change, and after changes cancel out', () => {
    let session = createSession(1000, 800)
    expect(isDirty(session)).toBe(false)
    session = rotate(session, 1)
    expect(isDirty(session)).toBe(true)
    session = rotate(session, -1)
    expect(isDirty(session)).toBe(false)
    session = commit(setCrop(session, { x: 0.3, y: 0, w: 999.8, h: 800 }))
    expect(isDirty(session)).toBe(false)
    session = commit(setCrop(session, { x: 1, y: 0, w: 999, h: 800 }))
    expect(isDirty(session)).toBe(true)
    session = resetAll(session)
    expect(isDirty(session)).toBe(false)
  })
})

describe('history', () => {
  it('undoes and redoes each recorded step, and drops the redo branch', () => {
    let session = createSession(1000, 800)
    expect(canUndo(session)).toBe(false)
    session = rotate(session, 1)
    session = flip(session, 'h')
    expect(canUndo(session)).toBe(true)
    session = undo(session)
    expect(session.flipH).toBe(false)
    expect(rotationOf(session)).toBe(90)
    expect(canRedo(session)).toBe(true)
    session = redo(session)
    expect(session.flipH).toBe(true)
    session = undo(undo(session))
    expect(isDirty(session)).toBe(false)
    session = setRatio(session, '1:1')
    expect(canRedo(session)).toBe(false)
  })

  it('records a drag once, when it is committed, and not twice', () => {
    let session = createSession(1000, 800)
    session = setCrop(session, { x: 10, y: 10, w: 500, h: 500 })
    session = setCrop(session, { x: 20, y: 20, w: 500, h: 500 })
    expect(session.history.length).toBe(1)
    session = commit(session)
    session = commit(session)
    expect(session.history.length).toBe(2)
    session = undo(session)
    expect(session.crop).toEqual({ x: 0, y: 0, w: 1000, h: 800 })
  })

  it('records "apply to" and Reset, so both can be undone', () => {
    let session = createSession(1000, 800)
    session = rotate(session, 1)
    session = setApplyTo(session, 'thumbnail')
    session = resetAll(session)
    expect(session.applyTo).toBe('thumbnail')
    expect(isDirty(session)).toBe(false)
    session = undo(session)
    expect(isDirty(session)).toBe(true)
    session = undo(session)
    expect(session.applyTo).toBe('all')
  })
})

function rotationOf(session: Session): number {
  return ((session.turns % 360) + 360) % 360
}
