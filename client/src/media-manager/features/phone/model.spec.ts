import { describe, expect, it } from 'vitest'
import type { FolderTree } from '../../../../../shared/library-api'
import { SORT_LABELS as TOOLBAR_SORT_LABELS } from '../filters/model'
import { folderPath, SORT_LABELS } from './model'

// The phone breadcrumb's path and the More menu's sort labels.

const tree = {
  folders: [
    { id: 1, name: 'Blog', parent: 0 },
    { id: 2, name: '2026', parent: 1 },
    { id: 3, name: 'Spring', parent: 2 },
  ],
} as unknown as FolderTree

describe('the phone breadcrumb', () => {
  it('names the special folders', () => {
    expect(folderPath('all', undefined)).toEqual(['All files'])
    expect(folderPath('trash', undefined)).toEqual(['Trash'])
    expect(folderPath(0, undefined)).toEqual(['Uncategorized'])
  })

  it('gives a folder its path from the top', () => {
    expect(folderPath(3, tree)).toEqual(['Blog', '2026', 'Spring'])
    expect(folderPath(1, tree)).toEqual(['Blog'])
  })

  it('says "Folder" until the tree is there, or for a folder it lacks', () => {
    expect(folderPath(3, undefined)).toEqual(['Folder'])
    expect(folderPath(99, tree)).toEqual(['Folder'])
  })

  it('stops at a cycle', () => {
    const looped = {
      folders: [
        { id: 1, name: 'A', parent: 2 },
        { id: 2, name: 'B', parent: 1 },
      ],
    } as unknown as FolderTree
    expect(folderPath(1, looped)).toEqual(['B', 'A'])
  })
})

describe('the More menu’s sort labels', () => {
  it('match the toolbar’s sort menu', () => {
    expect(SORT_LABELS).toEqual(TOOLBAR_SORT_LABELS)
  })
})
