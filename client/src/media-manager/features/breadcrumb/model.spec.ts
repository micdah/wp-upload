import { describe, expect, it } from 'vitest'
import type { FolderTree } from '../../../../../shared/library-api'
import { collapseTrail, folderTrail, maxHidden, showingMessage } from './model'

// The folder breadcrumb's trail and its collapse rule (D91).

const tree = {
  folders: [
    { id: 1, name: 'Travel', parent: 0 },
    { id: 2, name: '2024', parent: 1 },
    { id: 3, name: 'Iceland', parent: 2 },
    { id: 4, name: 'Day 1', parent: 3 },
  ],
} as unknown as FolderTree

const names = (crumbs: { name: string }[]) => crumbs.map((crumb) => crumb.name)

describe('folderTrail', () => {
  it('shows a special folder alone', () => {
    expect(folderTrail('all', tree)).toEqual([
      { ref: 'all', name: 'All files' },
    ])
    expect(folderTrail('trash', tree)).toEqual([
      { ref: 'trash', name: 'Trash' },
    ])
    expect(folderTrail(0, tree)).toEqual([{ ref: 0, name: 'Uncategorized' }])
  })

  it('leads a folder with All files, then its ancestors', () => {
    expect(folderTrail(3, tree)).toEqual([
      { ref: 'all', name: 'All files' },
      { ref: 1, name: 'Travel' },
      { ref: 2, name: '2024' },
      { ref: 3, name: 'Iceland' },
    ])
  })

  it('says "Folder" for a folder the tree lacks (deleted, or not loaded)', () => {
    expect(folderTrail(99, tree)).toEqual([
      { ref: 'all', name: 'All files' },
      { ref: 99, name: 'Folder' },
    ])
    expect(names(folderTrail(3, undefined))).toEqual(['All files', 'Folder'])
  })

  it('stops at a cycle', () => {
    const looped = {
      folders: [
        { id: 1, name: 'A', parent: 2 },
        { id: 2, name: 'B', parent: 1 },
      ],
    } as unknown as FolderTree
    expect(names(folderTrail(1, looped))).toEqual(['All files', 'B', 'A'])
  })
})

describe('collapseTrail', () => {
  const trail = folderTrail(4, tree) // All files › Travel › 2024 › Iceland › Day 1

  it('can hide all but the first and the last', () => {
    expect(maxHidden(trail)).toBe(3)
    expect(maxHidden(folderTrail(1, tree))).toBe(0)
    expect(maxHidden(folderTrail('all', tree))).toBe(0)
  })

  it('hides nothing at 0', () => {
    const collapsed = collapseTrail(trail, 0)
    expect(collapsed.first.name).toBe('All files')
    expect(collapsed.hidden).toEqual([])
    expect(names(collapsed.rest)).toEqual([
      'Travel',
      '2024',
      'Iceland',
      'Day 1',
    ])
  })

  it('hides the top ancestors first, keeping the nearest parents', () => {
    const collapsed = collapseTrail(trail, 2)
    expect(names(collapsed.hidden)).toEqual(['Travel', '2024'])
    expect(names(collapsed.rest)).toEqual(['Iceland', 'Day 1'])
  })

  it('always keeps the first and the last', () => {
    for (const count of [3, 4, 10]) {
      const collapsed = collapseTrail(trail, count)
      expect(collapsed.first.name).toBe('All files')
      expect(names(collapsed.hidden)).toEqual(['Travel', '2024', 'Iceland'])
      expect(names(collapsed.rest)).toEqual(['Day 1'])
    }
    expect(collapseTrail(trail, -1).hidden).toEqual([])
  })

  it('leaves a one-segment trail alone', () => {
    const collapsed = collapseTrail(folderTrail('trash', tree), 2)
    expect(collapsed.first.name).toBe('Trash')
    expect(collapsed.hidden).toEqual([])
    expect(collapsed.rest).toEqual([])
  })
})

describe('showingMessage', () => {
  it('quotes a folder’s name, as the tree does', () => {
    expect(showingMessage({ ref: 3, name: 'Iceland' })).toBe(
      'Showing “Iceland”',
    )
    expect(showingMessage({ ref: 'all', name: 'All files' })).toBe(
      'Showing All files',
    )
    expect(showingMessage({ ref: 0, name: 'Uncategorized' })).toBe(
      'Showing Uncategorized',
    )
  })
})
