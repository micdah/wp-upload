import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { coreStore, isFoldersOpen } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { renderLibrary } from '../../test/renderLibrary'
import { folderUiStore } from './store'
import { cleanupFolders } from './test/cleanup'

// Esc in the folder tree (D62): focus goes back to the grid's focused tile
// and nothing else changes; the next Esc reaches the grid, where D68's order
// applies (the selection first, then the focused item). With no focused
// item, the grid scroller takes focus, so no tile does. Below 900 px the
// drawer closes instead and gives focus back to its opener.

failOnReactWarnings()
afterEach(async () => {
  cleanupFolders()
  await page.viewport(1280, 800)
})

function tree(): HTMLElement {
  return screen.getByRole('tree', { name: 'Folders' })
}

function row(name: string | RegExp): HTMLElement {
  return within(tree()).getByRole('treeitem', { name })
}

function focusRow(name: string | RegExp): HTMLElement {
  const element = row(name)
  act(() => element.focus())
  return element
}

function gridScroller(): HTMLElement {
  const scroller = document.querySelector<HTMLElement>('[data-mm-grid-scroll]')
  if (!scroller) throw new Error('no grid scroller')
  return scroller
}

async function renderColumn(search = '?view=library') {
  const library = await renderLibrary({ search })
  // The column is a lazy chunk; the first test in a file may wait for it.
  await screen.findByRole('tree', { name: 'Folders' }, { timeout: 5000 })
  return library
}

describe('Esc in the folder tree (D62)', () => {
  it('returns focus to the focused tile; the next Escs clear the selection, then the focus', async () => {
    await renderColumn()
    const user = userEvent.setup()
    const [, tile] = screen.getAllByRole('gridcell') as HTMLElement[]
    await user.click(tile as HTMLElement)
    await user.keyboard('x')
    const id = Number(tile?.dataset.mmTile)
    expect([...coreStore.getState().selection]).toEqual([id])

    focusRow(/^Blog/)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(tile))
    // Only focus moved.
    expect([...coreStore.getState().selection]).toEqual([id])
    expect(coreStore.getState().focus).toBe(id)

    await user.keyboard('{Escape}')
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBe(id)

    await user.keyboard('{Escape}')
    expect(coreStore.getState().focus).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(gridScroller()))
  })

  it('focuses the grid scroller when no item is focused, so no tile becomes focused', async () => {
    await renderColumn()
    const user = userEvent.setup()
    act(() => coreStore.getState().clearAll())
    focusRow(/^Team/)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(gridScroller()))
    expect(coreStore.getState().focus).toBeNull()
    expect(coreStore.getState().selection.size).toBe(0)
  })

  it('closes a menu first and keeps focus on the row', async () => {
    await renderColumn()
    const user = userEvent.setup()
    const team = focusRow(/^Team/)
    await user.keyboard('{ContextMenu}')
    await screen.findByRole('menu', { name: 'Folder Team' })
    // Focus back on the row while the menu is still open.
    act(() => team.focus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(folderUiStore.getState().menu).toBeNull()
    expect(document.activeElement).toBe(team)
  })

  it('in detail mode, returns focus to detail, which stays open', async () => {
    await renderColumn()
    const user = userEvent.setup()
    const [tile] = screen.getAllByRole('gridcell') as HTMLElement[]
    act(() => urlStore().openItem(Number(tile?.dataset.mmTile)))
    const detail = await screen.findByRole('region', { name: 'Detail' })
    focusRow(/^Blog/)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(detail))
    expect(screen.getByRole('region', { name: 'Detail' })).toBe(detail)
  })

  it('below 900 px, closes the drawer and gives focus back to its opener', async () => {
    await page.viewport(800, 700)
    await renderColumn()
    const user = userEvent.setup()
    await waitFor(() => expect(coreStore.getState().viewport).not.toBe('wide'))
    const [tile] = screen.getAllByRole('gridcell') as HTMLElement[]
    await user.click(tile as HTMLElement)
    await user.keyboard('x')
    const id = Number(tile?.dataset.mmTile)
    // F opens the drawer from the tile.
    await user.keyboard('f')
    await waitFor(() => expect(isFoldersOpen(coreStore.getState())).toBe(true))
    focusRow(/^Blog/)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(isFoldersOpen(coreStore.getState())).toBe(false))
    await waitFor(() => expect(document.activeElement).toBe(tile))
    expect([...coreStore.getState().selection]).toEqual([id])
  })
})
