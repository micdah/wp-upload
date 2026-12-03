import { afterEach, describe, expect, it } from 'vitest'
import { coreStore } from '../state'
import { createUrlStore } from '../url/history'
import { createMemoryHistory } from '../url/memoryHistory'
import { setUrlStoreForTesting } from '../url/useUrlState'
import { currentItemTargets, currentItemTargetsUnordered } from './hooks'

// currentItemTargetsUnordered() is what `available()` checks read on every
// store change (M4 select-all): the same items as currentItemTargets(), in
// O(1).

function at(search: string): void {
  setUrlStoreForTesting(
    createUrlStore(createMemoryHistory(`http://localhost/${search}`)),
  )
}

function expectSameTargets(): void {
  expect([...currentItemTargetsUnordered()].sort()).toEqual(
    [...currentItemTargets()].sort(),
  )
}

afterEach(() => {
  coreStore.getState().resetSelection()
  setUrlStoreForTesting(null)
})

describe('currentItemTargetsUnordered', () => {
  it('matches currentItemTargets() in grid and detail mode', () => {
    at('?view=library')
    expectSameTargets()
    expect(currentItemTargetsUnordered().size).toBe(0)

    coreStore.getState().setFocus(7)
    expectSameTargets()
    expect(currentItemTargetsUnordered().size).toBe(1)

    coreStore.getState().setSelection([3, 4, 5])
    expectSameTargets()
    expect(currentItemTargetsUnordered().size).toBe(3)

    // Detail mode: the item on stage, never the selection (D73).
    at('?view=library&item=9')
    expectSameTargets()
    expect([...currentItemTargetsUnordered()]).toEqual([9])
  })

  it('is the selection itself, not a copy', () => {
    at('?view=library')
    const ids = Array.from({ length: 50_000 }, (_, index) => index + 1)
    coreStore.getState().setSelection(ids)
    expect(currentItemTargetsUnordered()).toBe(coreStore.getState().selection)
  })
})
