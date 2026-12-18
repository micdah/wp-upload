import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { runCommand } from '../../core/commands/registry'
import { coreStore, isFoldersOpen } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { renderLibrary } from '../../test/renderLibrary'
import { afterFrames, afterQueuedTimers } from '../../test/settle'
import { folderUiStore } from './store'
import { cleanupFolders } from './test/cleanup'

// The folder context menu with real pointer events: Vitest's browser
// userEvent drives Chromium's own mouse and keyboard through Playwright. It
// must open at the pointer, or under the row from the keyboard, close on
// Esc, a click outside, a scroll and a choice, and give focus back to the
// row. A target that drops the `ref` keeps the anchor from Mantine: the menu
// then opens at the top left and only Esc closes it.

failOnReactWarnings()
afterEach(async () => {
  cleanupFolders()
  await page.viewport(1280, 800)
})

const NEAR_PX = 6

function tree(): HTMLElement {
  return screen.getByRole('tree', { name: 'Folders' })
}

function row(name: string | RegExp): HTMLElement {
  return within(tree()).getByRole('treeitem', { name })
}

async function renderColumn(search = '') {
  const library = await renderLibrary({ search })
  // The column is a lazy chunk; the first test in a file may wait for it.
  await screen.findByRole('tree', { name: 'Folders' }, { timeout: 5000 })
  return library
}

function findMenu(name: string): Promise<HTMLElement> {
  return screen.findByRole('menu', { name })
}

async function expectMenuClosed(): Promise<void> {
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

/** The menu's top-left corner is at (x, y), give or take a few pixels. */
function expectMenuAt(menu: HTMLElement, x: number, y: number): void {
  const rect = menu.getBoundingClientRect()
  expect(Math.abs(rect.left - x)).toBeLessThanOrEqual(NEAR_PX)
  expect(Math.abs(rect.top - y)).toBeLessThanOrEqual(NEAR_PX)
}

/** Right-clicks `element` at an offset from its top left; the viewport point. */
async function rightClick(
  element: HTMLElement,
  offset = { x: 40, y: 10 },
): Promise<{ x: number; y: number }> {
  const rect = element.getBoundingClientRect()
  await userEvent.click(element, { button: 'right', position: offset })
  return { x: rect.left + offset.x, y: rect.top + offset.y }
}

/** Where a keyboard-opened menu goes: just under the row, slightly in. */
function underRow(element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect()
  return { x: rect.left + 24, y: rect.bottom + 2 }
}

/** The drawer: the row's fixed-position ancestor. */
function fixedAncestor(element: HTMLElement): HTMLElement {
  let node: HTMLElement | null = element
  while (node && getComputedStyle(node).position !== 'fixed') {
    node = node.parentElement
  }
  if (!node) {
    throw new Error('not inside a fixed-position element')
  }
  return node
}

async function expectFocusOn(element: HTMLElement): Promise<void> {
  await waitFor(() => expect(document.activeElement).toBe(element))
}

describe('the folder context menu', () => {
  it('opens at the pointer on a right-click', async () => {
    await renderColumn()
    const at = await rightClick(row(/^Brand/))
    const menu = await findMenu('Folder Brand')
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    // Focus is on its first item, so the arrow keys work at once.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(/^New subfolder/),
    )
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement?.textContent).toMatch(/^Rename/)
  })

  it('opens under the row with the . key', async () => {
    await renderColumn()
    const archive = row(/^Archive/)
    act(() => archive.focus())
    await userEvent.keyboard('.')
    const menu = await findMenu('Folder Archive')
    const at = underRow(archive)
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    expect(archive.hasAttribute('data-menu-open')).toBe(true)
  })

  it('closes on Esc and gives focus back to the row', async () => {
    await renderColumn()
    const brand = row(/^Brand/)
    await rightClick(brand)
    await findMenu('Folder Brand')
    await waitFor(() =>
      expect(
        document.activeElement?.closest('[data-mm-folder-menu]'),
      ).not.toBeNull(),
    )
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    await expectFocusOn(brand)
    // That Esc only closed the menu.
    expect(document.activeElement).toBe(brand)
  })

  it('closes on a click outside and gives focus back to the row', async () => {
    await renderColumn()
    const blog = row(/^Blog/)
    await rightClick(blog)
    await findMenu('Folder Blog')
    // The column's title: nothing there takes focus.
    await userEvent.click(screen.getByRole('heading', { name: 'Folders' }))
    await expectMenuClosed()
    await expectFocusOn(blog)
  })

  it('leaves focus where a click outside put it (a tile)', async () => {
    await renderColumn()
    await rightClick(row(/^Blog/))
    await findMenu('Folder Blog')
    const [tile] = screen.getAllByRole('gridcell') as [HTMLElement]
    await userEvent.click(tile)
    await expectMenuClosed()
    await expectFocusOn(tile)
    // Nothing moves focus back to the row later: closing checks once, in a
    // timer, and only a focus request would move it.
    await afterQueuedTimers()
    await afterFrames()
    expect(folderUiStore.getState().focusRequest).toBeNull()
    expect(document.activeElement).toBe(tile)
  })

  it('a right-click on another row moves the menu there', async () => {
    await renderColumn()
    await rightClick(row(/^Brand/))
    await findMenu('Folder Brand')
    const at = await rightClick(row(/^Team/))
    const menu = await findMenu('Folder Team')
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })

  it('closes when the tree scrolls, and focus stays on the row in place', async () => {
    await page.viewport(1280, 420)
    await renderColumn()
    act(() => {
      folderUiStore.setState({ expanded: new Set([1, 4, 6, 8, 11]) })
    })
    const scroller = tree()
    await waitFor(() =>
      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight),
    )
    const brand = row(/^Brand/)
    await rightClick(brand)
    await findMenu('Folder Brand')
    // The menu listens for scrolls two frames after it opens (it ignores
    // the reveal's scroll).
    await afterFrames(2)
    scroller.scrollTop = 60
    await expectMenuClosed()
    await expectFocusOn(brand)
    // Focusing it didn't scroll the tree back.
    expect(scroller.scrollTop).toBe(60)
  })

  it('closes when the grid or the page scrolls', async () => {
    // The menu listens for scrolls from its second frame on (its own opening
    // may scroll before that), so wait for those frames, not a fixed time.
    const listening = () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
      )
    await renderColumn()
    await rightClick(row(/^Team/))
    await findMenu('Folder Team')
    await listening()
    const grid = document.querySelector<HTMLElement>('[data-mm-grid-scroll]')
    if (!grid) throw new Error('no grid scroller')
    grid.scrollTop = 200
    await expectMenuClosed()

    await rightClick(row(/^Team/))
    await findMenu('Folder Team')
    await listening()
    act(() => {
      document.dispatchEvent(new Event('scroll'))
    })
    await expectMenuClosed()
  })

  it('closes when the URL’s folder changes', async () => {
    await renderColumn()
    await rightClick(row(/^Brand/))
    await findMenu('Folder Brand')
    act(() => urlStore().navigate({ folder: 15 }))
    await expectMenuClosed()
    expect(folderUiStore.getState().menu).toBeNull()
  })

  it('closes when an item is chosen, and the item takes focus', async () => {
    await renderColumn()
    await rightClick(row(/^Press kit/))
    const menu = await findMenu('Folder Press kit')
    await userEvent.click(
      within(menu).getByRole('menuitem', { name: /^Move to/ }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Move “Press kit”',
    })
    await expectMenuClosed()
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    )
  })
})

describe('the folder context menu below 900 px (the drawer)', () => {
  async function renderDrawer(search = '') {
    await page.viewport(800, 700)
    const library = await renderColumn(search)
    await waitFor(() => expect(coreStore.getState().viewport).not.toBe('wide'))
    return library
  }

  async function openDrawer(): Promise<void> {
    act(() => coreStore.getState().setFoldersOpen(true))
    // Until it has slid in.
    await waitFor(() =>
      expect(row(/^Brand/).getBoundingClientRect().left).toBeGreaterThan(0),
    )
    const drawer = fixedAncestor(row(/^Brand/))
    await waitFor(() => expect(drawer.getAnimations()).toHaveLength(0))
  }

  it('opens at the pointer, closes on Esc, and the drawer stays open', async () => {
    await renderDrawer()
    await openDrawer()
    const brand = row(/^Brand/)
    const at = await rightClick(brand)
    const menu = await findMenu('Folder Brand')
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    await waitFor(() =>
      expect(
        document.activeElement?.closest('[data-mm-folder-menu]'),
      ).not.toBeNull(),
    )
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    await expectFocusOn(brand)
    expect(isFoldersOpen(coreStore.getState())).toBe(true)
  })

  it('opens under the row with the . key, and closes on a click outside', async () => {
    await renderDrawer()
    await openDrawer()
    const team = row(/^Team/)
    act(() => team.focus())
    await userEvent.keyboard('.')
    const menu = await findMenu('Folder Team')
    const at = underRow(team)
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    await userEvent.click(screen.getByRole('heading', { name: 'Folders' }))
    await expectMenuClosed()
    await expectFocusOn(team)
  })

  it('from the grid, opens the drawer and waits for the row to settle', async () => {
    await renderDrawer('?folder=15')
    act(() => coreStore.getState().setFoldersOpen(false))
    await waitFor(() =>
      expect(row(/^Brand/).getBoundingClientRect().right).toBeLessThanOrEqual(
        0,
      ),
    )
    act(() => {
      runCommand('folders.context-menu')
    })
    const menu = await findMenu('Folder Press kit')
    const press = row(/^Press kit/)
    expect(press.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
    const at = underRow(press)
    expectMenuAt(menu, at.x, at.y)
  })

  it('opening a folder closes the drawer', async () => {
    const library = await renderDrawer()
    await openDrawer()
    await userEvent.click(row(/^Team/))
    await waitFor(() => expect(library.search()).toContain('folder=14'))
    await waitFor(() => expect(isFoldersOpen(coreStore.getState())).toBe(false))
  })
})
