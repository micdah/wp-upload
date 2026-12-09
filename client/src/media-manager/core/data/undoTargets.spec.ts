import { describe, expect, it } from 'vitest'
import { changeTouches } from './undoTargets'

describe('changeTouches', () => {
  const items = { items: [1, 2] }
  const folders = { folders: [7] }

  it('sees our own writes to the same items', () => {
    expect(
      changeTouches({ kind: 'item-meta', ids: [2, 9], fields: ['alt'] }, items),
    ).toBe(true)
    expect(
      changeTouches({ kind: 'item-meta', ids: [9], fields: ['alt'] }, items),
    ).toBe(false)
    expect(
      changeTouches({ kind: 'folder-assign', ids: [1], folder: 3 }, items),
    ).toBe(true)
    expect(changeTouches({ kind: 'image', ids: [1] }, items)).toBe(true)
    expect(
      changeTouches({ kind: 'delete', ids: [2], mode: 'trash' }, items),
    ).toBe(true)
    expect(changeTouches({ kind: 'upload', ids: [1] }, items)).toBe(false)
  })

  it('sees writes to the same folder, and any tree write it can’t place', () => {
    expect(
      changeTouches({ kind: 'folder-tree', folderIds: [7] }, folders),
    ).toBe(true)
    expect(
      changeTouches({ kind: 'folder-tree', folderIds: [8] }, folders),
    ).toBe(false)
    expect(changeTouches({ kind: 'folder-tree' }, folders)).toBe(true)
    expect(changeTouches({ kind: 'folder-tree' }, items)).toBe(false)
    expect(
      changeTouches({ kind: 'folder-delete', folderIds: [8] }, items),
    ).toBe(true)
  })

  it('leaves someone else’s changes to the refetch', () => {
    expect(changeTouches({ kind: 'external' }, items)).toBe(false)
  })
})
