import { describe, expect, it } from 'vitest'
import type { UsageContext, UsageRef } from '../../../../../shared/library-api'
import {
  type DeleteContext,
  daysLeftLabel,
  deleteKeyHints,
  deleteModeFor,
  deleteRefusal,
  formatBytes,
  hiddenText,
  isUrgent,
  itemsLabel,
  quoted,
  skippedText,
  successorAfterRemoval,
  summariseUsage,
  TRASH_GAP,
  TRASH_KEYS,
  TRASH_TILE_MIN,
  TRASH_TILE_MIN_PHONE,
  trashGrid,
  trashTarget,
  USAGE_SHOWN,
  type UsageInput,
} from './model'

// The pure Delete, Trash and download rules (system.md §2).

function context(overrides: Partial<DeleteContext>): DeleteContext {
  return {
    folder: 'all',
    permanent: false,
    trashEnabled: false,
    allTrashed: false,
    ...overrides,
  }
}

describe('deleteModeFor (system.md §2’s table, D93)', () => {
  it.each([
    // Delete: to the Trash when it's on, in a folder or not.
    [{ folder: 'all', trashEnabled: true }, 'trash'],
    [{ folder: 0, trashEnabled: true }, 'trash'],
    [{ folder: 15, trashEnabled: true }, 'trash'],
    // Delete with the Trash off: refused, in a folder or not.
    [{ folder: 'all' }, 'trash-off'],
    [{ folder: 0 }, 'trash-off'],
    [{ folder: 15 }, 'trash-off'],
    // Shift+Delete: permanently, Trash on or off, in a folder or not.
    [{ folder: 'all', permanent: true }, 'delete'],
    [{ folder: 'all', permanent: true, trashEnabled: true }, 'delete'],
    [{ folder: 0, permanent: true, trashEnabled: true }, 'delete'],
    [{ folder: 15, permanent: true }, 'delete'],
    [{ folder: 15, permanent: true, trashEnabled: true }, 'delete'],
    // The Trash view: Shift+Delete deletes from the Trash, Delete explains.
    [{ folder: 'trash', permanent: true }, 'delete-trashed'],
    [
      { folder: 'trash', permanent: true, trashEnabled: true },
      'delete-trashed',
    ],
    [{ folder: 'trash', trashEnabled: true }, 'already-trashed'],
    [{ folder: 'trash' }, 'already-trashed'],
    // Targets that are all trashed (a deep-linked trashed item's inspector).
    [
      { folder: 'all', allTrashed: true, trashEnabled: true },
      'already-trashed',
    ],
    [{ folder: 15, allTrashed: true }, 'already-trashed'],
    [
      { folder: 15, allTrashed: true, permanent: true, trashEnabled: true },
      'delete-trashed',
    ],
  ] as const)('%o → %s', (overrides, expected) => {
    expect(deleteModeFor(context(overrides))).toBe(expected)
  })
})

describe('deleteRefusal (D93)', () => {
  it('explains the two modes that delete nothing, pointing at Shift+Delete', () => {
    expect(deleteRefusal('trash-off')).toBe(
      'Trash is off — use Shift+Delete to delete permanently',
    )
    expect(deleteRefusal('already-trashed')).toBe(
      'Already in the Trash — use Shift+Delete to delete permanently',
    )
  })

  it('is null for the modes that act', () => {
    for (const mode of ['trash', 'delete', 'delete-trashed'] as const) {
      expect(deleteRefusal(mode)).toBeNull()
    }
  })
})

describe('deleteKeyHints', () => {
  it('names ⌫ on a Mac (D81), Del elsewhere', () => {
    expect(deleteKeyHints(true)).toEqual({ trash: '⌫', permanent: '⇧⌫' })
    expect(deleteKeyHints(false)).toEqual({
      trash: 'Del',
      permanent: 'Shift+Del',
    })
  })
})

describe('successorAfterRemoval', () => {
  const order = [1, 2, 3, 4, 5]

  it('is the first item after the first removed one that stays', () => {
    expect(successorAfterRemoval(order, new Set([2, 3]))).toBe(4)
    expect(successorAfterRemoval(order, new Set([2, 4]))).toBe(3)
    expect(successorAfterRemoval(order, new Set([1]))).toBe(2)
  })

  it('falls back to the nearest one before at the end of the list', () => {
    expect(successorAfterRemoval(order, new Set([5]))).toBe(4)
    expect(successorAfterRemoval(order, new Set([3, 4, 5]))).toBe(2)
  })

  it('is null when nothing stays', () => {
    expect(successorAfterRemoval(order, new Set(order))).toBeNull()
    expect(successorAfterRemoval([], new Set([1]))).toBeNull()
  })

  it('is null when no removed item is in view', () => {
    expect(successorAfterRemoval(order, new Set([9, 10]))).toBeNull()
    expect(successorAfterRemoval(order, new Set())).toBeNull()
  })

  it('ignores removed ids outside the view', () => {
    expect(successorAfterRemoval(order, new Set([99, 4]))).toBe(5)
  })
})

describe('wording', () => {
  it('quoted', () => {
    expect(quoted('a.jpg')).toBe('“a.jpg”')
  })

  it('itemsLabel: the title for one item, the count otherwise', () => {
    expect(itemsLabel(1, 'Harbour')).toBe('“Harbour”')
    expect(itemsLabel(1, null)).toBe('1 item')
    expect(itemsLabel(1, '')).toBe('1 item')
    expect(itemsLabel(3, 'Harbour')).toBe('3 items')
  })

  it('skippedText: the Author’s skipped items, or nothing', () => {
    expect(skippedText(0)).toBe('')
    expect(skippedText(1)).toBe(
      ' · 1 item skipped: you can only delete your own media',
    )
    expect(skippedText(2)).toBe(
      ' · 2 items skipped: you can only delete your own media',
    )
  })

  it('hiddenText: how many the filters hide (D33), or nothing', () => {
    expect(hiddenText(0)).toBe('')
    expect(hiddenText(-1)).toBe('')
    expect(hiddenText(1)).toBe(' (1 of them is hidden by the filters)')
    expect(hiddenText(1200)).toBe(' (1,200 of them are hidden by the filters)')
  })

  it('daysLeftLabel and isUrgent', () => {
    expect(daysLeftLabel(null)).toBeNull()
    expect(daysLeftLabel(0)).toBe('Deleted today')
    expect(daysLeftLabel(-2)).toBe('Deleted today')
    expect(daysLeftLabel(1)).toBe('1 day left')
    expect(daysLeftLabel(30)).toBe('30 days left')
    expect(isUrgent(null)).toBe(false)
    expect(isUrgent(0)).toBe(true)
    expect(isUrgent(3)).toBe(true)
    expect(isUrgent(4)).toBe(false)
  })

  it('formatBytes as the inspector writes it', () => {
    expect(formatBytes(null)).toBeNull()
    expect(formatBytes(-1)).toBeNull()
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(999)).toBe('999 B')
    expect(formatBytes(1000)).toBe('1.0 kB')
    expect(formatBytes(48_200)).toBe('48 kB')
    expect(formatBytes(2_400_000)).toBe('2.4 MB')
    expect(formatBytes(12_345_678)).toBe('12 MB')
    expect(formatBytes(3_100_000_000)).toBe('3.1 GB')
    expect(formatBytes(5_000_000_000_000)).toBe('5.0 TB')
    // Past the last unit it keeps counting in TB.
    expect(formatBytes(2_000_000_000_000_000)).toBe('2000 TB')
  })
})

describe('trashGrid', () => {
  it('fills the width with square tiles at least 160 px wide', () => {
    expect(TRASH_TILE_MIN).toBe(160)
    expect(TRASH_GAP).toBe(8)
    // (1000 + 8) / 168 = 6 columns of (1000 - 5 × 8) / 6 = 160 px.
    expect(trashGrid(1000, 20)).toEqual({ columns: 6, size: 160, rows: 4 })
    const narrow = trashGrid(500, 7)
    expect(narrow.columns).toBe(3)
    expect(narrow.size).toBeCloseTo((500 - 16) / 3)
    expect(narrow.rows).toBe(3)
    expect(trashGrid(1280, 12)).toMatchObject({ columns: 7, rows: 2 })
  })

  it('keeps one column when the width is narrower than a tile', () => {
    expect(trashGrid(100, 5)).toEqual({ columns: 1, size: 100, rows: 5 })
    expect(trashGrid(0, 0)).toEqual({ columns: 1, size: 0, rows: 0 })
  })

  it('takes the phone minimum', () => {
    expect(TRASH_TILE_MIN_PHONE).toBe(104)
    const phone = trashGrid(360, 10, TRASH_TILE_MIN_PHONE)
    expect(phone.columns).toBe(3)
    expect(phone.size).toBeCloseTo((360 - 16) / 3)
    expect(phone.rows).toBe(4)
    // The desktop minimum gives 2 at that width.
    expect(trashGrid(360, 10).columns).toBe(2)
  })

  it('never makes a tile narrower than the minimum', () => {
    for (const width of [168, 300, 333, 500, 777, 1024, 1500]) {
      const grid = trashGrid(width, 1)
      if (grid.columns > 1) {
        expect(grid.size).toBeGreaterThanOrEqual(TRASH_TILE_MIN)
      }
    }
  })
})

describe('trashTarget', () => {
  // 10 items in 4 columns: rows 0–3, 4–7, 8–9.
  const count = 10
  const columns = 4

  it('left and right stop at the ends', () => {
    expect(trashTarget(0, count, columns, 'left')).toBe(0)
    expect(trashTarget(5, count, columns, 'left')).toBe(4)
    expect(trashTarget(3, count, columns, 'right')).toBe(4)
    expect(trashTarget(9, count, columns, 'right')).toBe(9)
  })

  it('up and down move a row and stay put past the edges', () => {
    expect(trashTarget(6, count, columns, 'up')).toBe(2)
    expect(trashTarget(2, count, columns, 'up')).toBe(2)
    expect(trashTarget(5, count, columns, 'down')).toBe(9)
    // Nothing below 6 and 7 in the last, partial row.
    expect(trashTarget(6, count, columns, 'down')).toBe(6)
    expect(trashTarget(7, count, columns, 'down')).toBe(7)
    expect(trashTarget(9, count, columns, 'down')).toBe(9)
  })

  it('Home and End go to the first and last item', () => {
    expect(trashTarget(5, count, columns, 'first')).toBe(0)
    expect(trashTarget(5, count, columns, 'last')).toBe(9)
    expect(trashTarget(-1, count, columns, 'last')).toBe(9)
  })

  it('page up and down move by page rows, keeping the column', () => {
    expect(trashTarget(1, count, columns, 'page-down', 1)).toBe(5)
    expect(trashTarget(1, count, columns, 'page-down', 2)).toBe(9)
    expect(trashTarget(9, count, columns, 'page-up', 1)).toBe(5)
    expect(trashTarget(9, count, columns, 'page-up', 5)).toBe(1)
    expect(trashTarget(2, count, columns, 'page-up', 1)).toBe(2)
    // A page of 0 rows still moves one row.
    expect(trashTarget(1, count, columns, 'page-down', 0)).toBe(5)
  })

  it('page down past the end lands in the last row’s column, or the last item', () => {
    // Column 0 and 1 exist in the last row.
    expect(trashTarget(4, count, columns, 'page-down', 5)).toBe(8)
    expect(trashTarget(5, count, columns, 'page-down', 5)).toBe(9)
    // Column 2 doesn't: the last item.
    expect(trashTarget(6, count, columns, 'page-down', 1)).toBe(9)
    expect(trashTarget(2, count, columns, 'page-down', 2)).toBe(9)
  })

  it('starts at the first item without a focus, and is -1 when empty', () => {
    expect(trashTarget(-1, count, columns, 'right')).toBe(0)
    expect(trashTarget(-1, count, columns, 'down')).toBe(0)
    expect(trashTarget(0, 0, columns, 'right')).toBe(-1)
    expect(trashTarget(0, 0, columns, 'first')).toBe(-1)
  })

  it('maps the keys it claims', () => {
    expect(TRASH_KEYS).toEqual({
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
      Home: 'first',
      End: 'last',
      PageUp: 'page-up',
      PageDown: 'page-down',
    })
  })
})

describe('summariseUsage', () => {
  function ref(
    title: string,
    contexts: UsageContext[] = ['image-block'],
    postTypeLabel = 'Post',
  ): UsageRef {
    return {
      postId: title.length,
      postType: postTypeLabel.toLowerCase(),
      postTypeLabel,
      title,
      status: 'publish',
      editUrl: null,
      viewUrl: null,
      contexts,
    }
  }

  function input(
    id: number,
    refs: UsageRef[] | undefined,
    count: number | null = refs?.length ?? null,
  ): UsageInput {
    return { id, filename: `file-${id}.jpg`, refs, count }
  }

  it('is empty for no items', () => {
    expect(summariseUsage([])).toEqual({
      places: 0,
      unknown: false,
      featured: false,
      lines: [],
      more: 0,
      unreadable: 0,
    })
  })

  it('counts places the user can’t view apart from the listed ones and "more"', () => {
    const summary = summariseUsage([
      { ...input(1, [ref('Spring post')], 3), unreadable: 2 },
      { ...input(2, [], 1), unreadable: 1 },
    ])
    expect(summary).toMatchObject({ places: 4, unreadable: 3, more: 0 })
    expect(summary.lines.map((line) => line.title)).toEqual(['Spring post'])
  })

  it('sums the places and lists one item’s refs without a file name', () => {
    const summary = summariseUsage([
      input(1, [ref('Spring post'), ref('About us', ['content'], 'Page')]),
    ])
    expect(summary.places).toBe(2)
    expect(summary.unknown).toBe(false)
    expect(summary.featured).toBe(false)
    expect(summary.more).toBe(0)
    expect(summary.lines).toEqual([
      expect.objectContaining({
        title: 'Spring post',
        type: 'Post',
        featured: false,
        file: null,
      }),
      expect.objectContaining({ title: 'About us', type: 'Page', file: null }),
    ])
    expect(new Set(summary.lines.map((line) => line.key)).size).toBe(2)
  })

  it('flags featured images, per line and overall', () => {
    const summary = summariseUsage([
      input(1, [ref('Plain'), ref('Hero', ['image-block', 'featured'])]),
    ])
    expect(summary.featured).toBe(true)
    expect(summary.lines.map((line) => line.featured)).toEqual([false, true])
  })

  it('counts a featured use beyond the listed lines too', () => {
    const refs = [
      ref('a'),
      ref('b'),
      ref('c'),
      ref('d'),
      ref('e', ['featured']),
    ]
    const summary = summariseUsage([input(1, refs)])
    expect(summary.lines).toHaveLength(USAGE_SHOWN)
    expect(summary.featured).toBe(true)
  })

  it('lists at most 4 lines, with file names when several items, and the rest as more', () => {
    expect(USAGE_SHOWN).toBe(4)
    const summary = summariseUsage([
      input(1, [ref('a'), ref('b'), ref('c')]),
      input(2, [ref('d'), ref('e')]),
      input(3, [], 0),
      // Counted (usageCount), refs not loaded.
      input(4, undefined, 6),
    ])
    expect(summary.places).toBe(11)
    expect(summary.lines.map((line) => line.title)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
    expect(summary.lines.map((line) => line.file)).toEqual([
      'file-1.jpg',
      'file-1.jpg',
      'file-1.jpg',
      'file-2.jpg',
    ])
    expect(summary.more).toBe(7)
    expect(summary.unknown).toBe(false)
  })

  it('marks unknown counts and leaves them out of the sum', () => {
    const summary = summariseUsage([
      input(1, [ref('a')]),
      input(2, undefined, null),
    ])
    expect(summary.unknown).toBe(true)
    expect(summary.places).toBe(1)
    expect(summary.more).toBe(0)
  })

  it('is “not used” when every count is 0', () => {
    const summary = summariseUsage([input(1, [], 0), input(2, undefined, 0)])
    expect(summary).toMatchObject({ places: 0, unknown: false, lines: [] })
  })
})
