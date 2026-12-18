import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { createUrlStore } from '../../core/url/history'
import { createMemoryHistory } from '../../core/url/memoryHistory'
import { setUrlStoreForTesting, urlStore } from '../../core/url/useUrlState'
import { openItemMenu } from '.'
import { itemMenuStore } from './store'

// What a menu opened on a tile acts on (ADR 0015): the selection when the
// tile is in it, otherwise the tile alone, and the selection stays.

beforeEach(() => {
  setUrlStoreForTesting(
    createUrlStore(createMemoryHistory('http://localhost/')),
  )
})
afterEach(() => {
  coreStore.getState().resetSelection()
  itemMenuStore.setState({ menu: null })
  setUrlStoreForTesting(null)
})

function selection(): number[] {
  return [...coreStore.getState().selection].sort((a, b) => a - b)
}

describe('openItemMenu', () => {
  it('on a selected tile: the selection', () => {
    coreStore.getState().setSelection([1, 2, 3])
    openItemMenu(2, 'grid', { x: 10, y: 10 })
    const menu = itemMenuStore.getState().menu
    expect([...(menu?.ids ?? [])].sort()).toEqual([1, 2, 3])
    expect(menu?.offTarget).toBe(false)
    // The commands then act on the selection, without ids.
    expect(menu?.ofSelection).toBe(true)
    expect(coreStore.getState().focus).toBe(2)
    expect(selection()).toEqual([1, 2, 3])
  })

  it('on an unselected tile: that tile alone, focused, and the selection stays', () => {
    coreStore.getState().setSelection([1, 2, 3])
    openItemMenu(7, 'grid', 'tile')
    const menu = itemMenuStore.getState().menu
    expect(menu?.ids).toEqual([7])
    expect(menu?.offTarget).toBe(true)
    expect(menu?.ofSelection).toBe(false)
    expect(coreStore.getState().focus).toBe(7)
    expect(selection()).toEqual([1, 2, 3])
  })

  it('with nothing selected: that tile, not outside a selection', () => {
    openItemMenu(7, 'trash', 'tile')
    const menu = itemMenuStore.getState().menu
    expect(menu?.ids).toEqual([7])
    expect(menu?.offTarget).toBe(false)
    expect(selection()).toEqual([])
  })

  it('in detail: the stage item, and neither focus nor selection changes', () => {
    coreStore.getState().setSelection([1, 2])
    coreStore.getState().setFocus(1)
    openItemMenu(9, 'detail', 'stage')
    expect(itemMenuStore.getState().menu?.ids).toEqual([9])
    expect(coreStore.getState().focus).toBe(1)
    expect(selection()).toEqual([1, 2])
  })

  it('on a filmstrip cell: that cell, off target unless it is on stage, and nothing moves', () => {
    setUrlStoreForTesting(
      createUrlStore(createMemoryHistory('http://localhost/?item=9')),
    )
    coreStore.getState().setSelection([1, 2])
    coreStore.getState().setFocus(9)
    openItemMenu(2, 'filmstrip', { x: 10, y: 10 })
    const menu = itemMenuStore.getState().menu
    expect(menu?.ids).toEqual([2])
    expect(menu?.ofSelection).toBe(false)
    expect(menu?.offTarget).toBe(true)
    expect(coreStore.getState().focus).toBe(9)
    expect(selection()).toEqual([1, 2])
    openItemMenu(9, 'filmstrip', 'tile')
    expect(itemMenuStore.getState().menu?.offTarget).toBe(false)
    expect(urlStore().get().item).toBe(9)
  })
})
