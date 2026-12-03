import { afterEach, describe, expect, it } from 'vitest'
import {
  addPendingRows,
  getPendingRows,
  type PendingRow,
  pendingRowsIn,
  removePendingRows,
  resizePendingRow,
} from './pending'

function row(key: string, patch: Partial<PendingRow> = {}): PendingRow {
  return {
    key,
    width: 300,
    height: 200,
    kind: 'image',
    folder: 0,
    name: `${key}.jpg`,
    ...patch,
  }
}

afterEach(() => {
  removePendingRows(getPendingRows().map((pending) => pending.key))
})

describe('pending upload rows', () => {
  it('puts the newest batch first, each batch in pick order', () => {
    addPendingRows([row('a'), row('b')])
    addPendingRows([row('c'), row('d')])
    expect(getPendingRows().map((pending) => pending.key)).toEqual([
      'c',
      'd',
      'a',
      'b',
    ])
  })

  it('resizes and removes rows by key', () => {
    addPendingRows([row('a'), row('b')])
    resizePendingRow('b', 100, 400)
    expect(getPendingRows()[1]).toMatchObject({ width: 100, height: 400 })
    const before = getPendingRows()
    removePendingRows(['missing'])
    expect(getPendingRows()).toBe(before)
    removePendingRows(['a'])
    expect(getPendingRows().map((pending) => pending.key)).toEqual(['b'])
  })

  it('shows a row in its folder, Uncategorized for folder 0, and All files', () => {
    const rows = [row('loose'), row('filed', { folder: 12 })]
    const keys = (view: Parameters<typeof pendingRowsIn>[1]) =>
      pendingRowsIn(rows, view).map((pending) => pending.key)
    expect(keys({ folder: 'all', type: null, q: null })).toEqual([
      'loose',
      'filed',
    ])
    expect(keys({ folder: 0, type: null, q: null })).toEqual(['loose'])
    expect(keys({ folder: 12, type: null, q: null })).toEqual(['filed'])
    expect(keys({ folder: 7, type: null, q: null })).toEqual([])
    expect(keys({ folder: 'trash', type: null, q: null })).toEqual([])
  })

  it('hides rows the type filter or the search would exclude', () => {
    const rows = [
      row('photo'),
      row('logo', { kind: 'svg' }),
      row('clip', { kind: 'video', name: 'Clip.MP4' }),
      row('notes', { kind: 'archive' }),
    ]
    const keys = (type: 'image' | 'video' | 'document' | null, q: string) =>
      pendingRowsIn(rows, { folder: 'all', type, q }).map(
        (pending) => pending.key,
      )
    expect(keys('image', '')).toEqual(['photo', 'logo'])
    expect(keys('document', '')).toEqual(['notes'])
    expect(keys(null, ' clip ')).toEqual(['clip'])
    expect(keys('image', 'clip')).toEqual([])
  })
})
