import { describe, expect, it } from 'vitest'
import type { RegenerateOutcome } from '../../core/data/editor'
import { reasonOf, regenerateSummary } from './wording'

function outcome(patch: Partial<RegenerateOutcome> = {}): RegenerateOutcome {
  return { done: [], failed: [], skipped: [], error: null, lost: [], ...patch }
}

function done(...sizes: number[]): RegenerateOutcome['done'] {
  return sizes.map((sizesRegenerated, index) => ({
    id: index + 1,
    sizesRegenerated,
  }))
}

const BROKEN = { code: 'wpu_io', message: 'The file is missing' }

describe('regenerateSummary', () => {
  it('sums the sizes of every image', () => {
    expect(regenerateSummary(outcome({ done: done(8, 8, 7) }), 3, 0)).toEqual({
      message: 'Thumbnails regenerated for 3 images (23 sizes)',
      tone: 'success',
    })
    expect(regenerateSummary(outcome({ done: done(1, 0) }), 2, 0).message).toBe(
      'Thumbnails regenerated for 2 images (1 size)',
    )
  })

  it('says “N of M” with what was skipped, failed or lost', () => {
    expect(
      regenerateSummary(
        outcome({
          done: done(10, 10, 9, 9),
          failed: [{ id: 9, error: BROKEN }],
        }),
        5,
        0,
      ),
    ).toEqual({
      message:
        'Thumbnails regenerated for 4 of 5 images (38 sizes) · 1 failed (The file is missing)',
      tone: 'warning',
    })
    expect(
      regenerateSummary(
        outcome({ done: done(6), skipped: [2], lost: [3] }),
        4,
        1,
      ).message,
    ).toBe(
      'Thumbnails regenerated for 1 of 4 images (6 sizes) · 2 skipped · 1 unknown',
    )
    expect(
      regenerateSummary(
        outcome({
          done: done(...Array<number>(1000).fill(2)),
          error: { code: 'wp_unreachable', message: 'ECONNREFUSED' },
        }),
        1500,
        0,
      ).message,
    ).toBe(
      'Thumbnails regenerated for 1,000 of 1,500 images (2,000 sizes) · stopped: WordPress didn’t respond',
    )
  })

  it('says when none were regenerated', () => {
    expect(
      regenerateSummary(
        outcome({
          failed: [
            { id: 1, error: BROKEN },
            { id: 2, error: BROKEN },
          ],
        }),
        2,
        0,
      ),
    ).toEqual({
      message: 'No thumbnails regenerated · 2 failed (The file is missing)',
      tone: 'error',
    })
    expect(regenerateSummary(outcome({ skipped: [1, 2] }), 2, 0)).toEqual({
      message: 'No thumbnails regenerated · 2 skipped',
      tone: 'warning',
    })
  })
})

describe('reasonOf', () => {
  it('ends with a full stop and words connectivity plainly', () => {
    expect(reasonOf(BROKEN)).toBe('The file is missing.')
    expect(reasonOf({ code: 'wp_timeout', message: 'x' })).toBe(
      'WordPress didn’t respond.',
    )
  })
})
