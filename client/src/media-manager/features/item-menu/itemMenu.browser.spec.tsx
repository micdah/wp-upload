import { act, screen, waitFor, within } from '@testing-library/react'
import { http } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { type RenderedLibrary, renderLibrary } from '../../test/renderLibrary'
import { afterFrames, afterQueuedTimers, gate } from '../../test/settle'
import { cleanupFolders } from '../folders/test/cleanup'
import { itemMenuStore } from './store'

// The item menu with real pointer events (Vitest's browser userEvent drives
// Chromium's mouse and keyboard): where it opens, what it acts on, how it
// closes and where focus goes, the refused rows' reasons, and the detail
// and Trash variants.

failOnReactWarnings()
afterEach(async () => {
  cleanupFolders()
  // The inspector's tab outlives the app (the Edit tab would open the
  // editor in the next spec's detail).
  coreStore.setState({
    panels: { ...coreStore.getState().panels, inspectorTab: 'info' },
  })
  await page.viewport(1280, 800)
})

// Detail opens without the morph, so a spec can wait for it plainly.
const startViewTransition: unknown = Reflect.get(
  document,
  'startViewTransition',
)
beforeAll(() => {
  Reflect.set(document, 'startViewTransition', undefined)
})
afterAll(() => {
  Reflect.set(document, 'startViewTransition', startViewTransition)
})

const NEAR_PX = 6

function tile(id: number): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`)
  if (!element) throw new Error(`tile ${id} isn't rendered`)
  return element
}

/** The first `count` tiles' ids, once hydrated (named by their file). */
async function firstTiles(count: number): Promise<number[]> {
  await waitFor(() =>
    expect(
      screen
        .getAllByRole('gridcell')
        .slice(0, count)
        .every((cell) => cell.getAttribute('aria-label') !== 'Loading'),
    ).toBe(true),
  )
  return screen
    .getAllByRole('gridcell')
    .slice(0, count)
    .map((cell) => Number(cell.dataset.mmTile))
}

function nameOf(id: number): string {
  return tile(id).getAttribute('aria-label') ?? ''
}

function findMenu(name: string): Promise<HTMLElement> {
  // The first opening loads the menu's chunk.
  return screen.findByRole('menu', { name }, { timeout: 5000 })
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
  offset = { x: 40, y: 30 },
): Promise<{ x: number; y: number }> {
  const rect = element.getBoundingClientRect()
  await userEvent.click(element, { button: 'right', position: offset })
  return { x: rect.left + offset.x, y: rect.top + offset.y }
}

async function expectFocusOn(element: HTMLElement): Promise<void> {
  await waitFor(() => expect(document.activeElement).toBe(element))
}

async function expectFocusInMenu(menu: HTMLElement): Promise<void> {
  await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
}

/** A row's label, without its key or reason. */
function labelOf(item: HTMLElement): string {
  const label = item.querySelector('.mantine-Menu-itemLabel')
  return label?.childNodes[0]?.textContent ?? ''
}

function items(menu: HTMLElement): string[] {
  return within(menu).getAllByRole('menuitem').map(labelOf)
}

function menuItem(menu: HTMLElement, label: string): HTMLElement {
  const item = within(menu)
    .getAllByRole('menuitem')
    .find((candidate) => labelOf(candidate) === label)
  if (!item) throw new Error(`no row "${label}" in ${items(menu).join(', ')}`)
  return item
}

function selection(): number[] {
  return [...coreStore.getState().selection].sort((a, b) => a - b)
}

describe('the item menu in the grid', () => {
  it('opens at the pointer on a right-click, with focus on its first row', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    const at = await rightClick(tile(id))
    const menu = await findMenu(`Item ${nameOf(id)}`)
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    await waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(/^Open/),
    )
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement?.textContent).toMatch(/^Quick look/)
    expect(coreStore.getState().focus).toBe(id)
  })

  it('a finger’s long press opens none: touch has no item menu', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    const rect = tile(id).getBoundingClientRect()
    const at = { clientX: rect.left + 20, clientY: rect.top + 20 }
    tile(id).dispatchEvent(
      new PointerEvent('pointerdown', {
        ...at,
        bubbles: true,
        pointerType: 'touch',
      }),
    )
    const menu = new MouseEvent('contextmenu', {
      ...at,
      bubbles: true,
      cancelable: true,
    })
    tile(id).dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(false)
    expect(itemMenuStore.getState().menu).toBeNull()
  })

  it('a Mac’s Ctrl+click on a tile (a contextmenu event with the main button) toggles, and opens no menu', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    const rect = tile(id).getBoundingClientRect()
    const where = { clientX: rect.left + 20, clientY: rect.top + 20 }
    act(() => {
      tile(id).dispatchEvent(
        new PointerEvent('pointerdown', {
          ...where,
          bubbles: true,
          pointerType: 'mouse',
          ctrlKey: true,
        }),
      )
    })
    const menu = new MouseEvent('contextmenu', {
      ...where,
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
    })
    act(() => {
      tile(id).dispatchEvent(menu)
      tile(id).dispatchEvent(
        new MouseEvent('click', { ...where, bubbles: true, ctrlKey: true }),
      )
    })
    expect(menu.defaultPrevented).toBe(true)
    expect(itemMenuStore.getState().menu).toBeNull()
    expect(selection()).toEqual([id])
  })

  it('opens under the focused tile with the . key', async () => {
    await page.viewport(1280, 1100)
    await renderLibrary()
    const [, id] = (await firstTiles(2)) as [number, number]
    await userEvent.click(tile(id))
    await userEvent.keyboard('.')
    const menu = await findMenu(`Item ${nameOf(id)}`)
    const rect = tile(id).getBoundingClientRect()
    await waitFor(() => expectMenuAt(menu, rect.left + 24, rect.bottom + 2))
    await expectFocusInMenu(menu)
  })

  it('. with no focused tile opens the open folder’s menu', async () => {
    await renderLibrary()
    await firstTiles(1)
    await screen.findByRole('tree', { name: 'Folders' }, { timeout: 5000 })
    expect(coreStore.getState().focus).toBeNull()
    await userEvent.keyboard('.')
    const menu = await findMenu('Folders')
    expect(menuItem(menu, 'New folder')).toBeTruthy()
  })

  it('closes on Esc and gives focus back to the tile', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    await rightClick(tile(id))
    const menu = await findMenu(`Item ${nameOf(id)}`)
    await expectFocusInMenu(menu)
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    await expectFocusOn(tile(id))
    // That Esc only closed the menu.
    expect(coreStore.getState().focus).toBe(id)
  })

  it('closes on a click outside and gives focus back to the tile', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    await rightClick(tile(id))
    await findMenu(`Item ${nameOf(id)}`)
    // The folder column's title: nothing there takes focus.
    await userEvent.click(screen.getByRole('heading', { name: 'Folders' }))
    await expectMenuClosed()
    await expectFocusOn(tile(id))
  })

  it('closes when the grid scrolls, and focus stays on the tile in place', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    await rightClick(tile(id))
    await findMenu(`Item ${nameOf(id)}`)
    // It listens for scrolls from its second frame on.
    await afterFrames(3)
    const grid = document.querySelector<HTMLElement>('[data-mm-grid-scroll]')
    if (!grid) throw new Error('no grid scroller')
    grid.scrollTop = 120
    await expectMenuClosed()
    await expectFocusOn(tile(id))
    expect(grid.scrollTop).toBe(120)
  })

  it('closes on a choice and runs it: Open shows the item in detail', async () => {
    const library = await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    await rightClick(tile(id))
    const menu = await findMenu(`Item ${nameOf(id)}`)
    await userEvent.click(menuItem(menu, 'Open'))
    await expectMenuClosed()
    await waitFor(() => expect(library.search()).toContain(`item=${id}`))
  })

  it('on a selected tile acts on the selection', async () => {
    await renderLibrary()
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    act(() => coreStore.getState().setSelection([a, b, c]))
    // The batch panel names the same files as the tiles.
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(b))
    const menu = await findMenu('3 items')
    expect(items(menu)).toEqual([
      'Edit details',
      'Edit alt text of 3 images',
      'Edit image',
      'Download 3 files',
      'Move 3 items to folder…',
      'Delete 3 permanently…',
    ])
    const edit = menuItem(menu, 'Edit image')
    expect(edit.getAttribute('aria-disabled')).toBe('true')
    expect(edit.textContent).toContain('One image at a time')
    expect(selection()).toEqual([a, b, c].sort((x, y) => x - y))
  })

  it('on an unselected tile acts on that tile, and the selection stays', async () => {
    await renderLibrary()
    const [a, b, c, d] = (await firstTiles(4)) as [
      number,
      number,
      number,
      number,
    ]
    act(() => coreStore.getState().setSelection([a, b, c]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(d))
    const menu = await findMenu(`Item ${nameOf(d)}`)
    expect(items(menu)).toContain('Open')
    expect(coreStore.getState().focus).toBe(d)
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    expect(selection()).toEqual([a, b, c].sort((x, y) => x - y))
  })

  it('outside a selection, Edit details opens the item in detail with its Title focused', async () => {
    const library = await renderLibrary()
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(c))
    const menu = await findMenu(`Item ${nameOf(c)}`)
    await userEvent.click(menuItem(menu, 'Edit details'))
    await waitFor(() => expect(library.search()).toContain(`item=${c}`))
    const title = await screen.findByLabelText('Title', { exact: true })
    await expectFocusOn(title)
    expect(selection()).toEqual([a, b].sort((x, y) => x - y))
  })
})

describe('closing and focus', () => {
  it('a click outside on another tile leaves focus there', async () => {
    await renderLibrary()
    const [a, b] = (await firstTiles(2)) as [number, number]
    await rightClick(tile(a))
    await findMenu(`Item ${nameOf(a)}`)
    await userEvent.click(tile(b))
    await expectMenuClosed()
    await expectFocusOn(tile(b))
    // Nothing moves it back later: closing checks once, in a timer.
    await afterQueuedTimers()
    await afterFrames()
    expect(document.activeElement).toBe(tile(b))
    expect(coreStore.getState().focus).toBe(b)
  })

  it('a right-click on another tile moves the menu there, and focus stays in it', async () => {
    await renderLibrary()
    const [a, b] = (await firstTiles(2)) as [number, number]
    await rightClick(tile(a))
    await findMenu(`Item ${nameOf(a)}`)
    await rightClick(tile(b))
    const menu = await findMenu(`Item ${nameOf(b)}`)
    await expectFocusInMenu(menu)
    // The first menu's closing doesn't take focus back to its tile.
    await afterQueuedTimers()
    await afterFrames()
    expect(menu.contains(document.activeElement)).toBe(true)
    expect(coreStore.getState().focus).toBe(b)
    expect(screen.getAllByRole('menu')).toHaveLength(1)
  })

  it('a keyboard’s contextmenu event (no coordinates) opens under the tile', async () => {
    await page.viewport(1280, 1100)
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    await userEvent.click(tile(id))
    act(() => {
      tile(id).dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      )
    })
    const menu = await findMenu(`Item ${nameOf(id)}`)
    const rect = tile(id).getBoundingClientRect()
    await waitFor(() => expectMenuAt(menu, rect.left + 24, rect.bottom + 2))
  })

  it('closes when the URL’s folder changes', async () => {
    await renderLibrary()
    const [id] = (await firstTiles(1)) as [number]
    await rightClick(tile(id))
    await findMenu(`Item ${nameOf(id)}`)
    act(() => urlStore().navigate({ folder: 15 }))
    await expectMenuClosed()
    expect(itemMenuStore.getState().menu).toBeNull()
  })

  it('a row that waits for the item keeps its focus when the item loads', async () => {
    const held = gate()
    let holdId: number | null = null
    await renderLibrary({
      handlers: [
        http.get('*/api/library/items', async ({ request }) => {
          const url = new URL(request.url)
          if (
            url.searchParams.get('view') === 'full' &&
            url.searchParams.get('ids') === String(holdId)
          ) {
            await held.held
          }
          return undefined
        }),
      ],
    })
    const [id] = (await firstTiles(1)) as [number]
    holdId = id
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(id))
    const menu = await findMenu(`Item ${nameOf(id)}`)
    const row = menuItem(menu, 'Open in wp-admin')
    expect(row.textContent).toContain('Still loading')
    act(() => row.focus())
    held.release()
    await waitFor(() => expect(row.textContent).not.toContain('Still loading'))
    expect(row.isConnected).toBe(true)
    expect(document.activeElement).toBe(row)
    expect(screen.getByRole('menu')).toBe(menu)
  })
})

describe('outside a selection (the exception)', () => {
  it('Move to Trash trashes that item only, and the selection stays', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(c))
    const menu = await findMenu(`Item ${nameOf(c)}`)
    await userEvent.click(menuItem(menu, 'Move to Trash'))
    const dialog = await screen.findByRole('dialog', {
      name: /^Move “.*” to Trash\?$/,
    })
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Move to Trash' }),
    )
    await waitFor(() =>
      expect(library.mock.library.item(c)?.status).toBe('trash'),
    )
    expect(library.mock.library.item(a)?.status).not.toBe('trash')
    expect(library.mock.library.item(b)?.status).not.toBe('trash')
    expect(selection()).toEqual([a, b].sort((x, y) => x - y))
  })

  it('Move to folder… moves that item only, and the selection stays', async () => {
    const library = await renderLibrary()
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    const folderOf = (id: number) => library.mock.library.item(id)?.folder
    const [folderA, folderB, folderC] = [folderOf(a), folderOf(b), folderOf(c)]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(c))
    const menu = await findMenu(`Item ${nameOf(c)}`)
    await userEvent.click(menuItem(menu, 'Move to folder…'))
    const dialog = await screen.findByRole(
      'dialog',
      { name: /^Move “/ },
      { timeout: 5000 },
    )
    const search = within(dialog).getByRole('combobox', {
      name: 'Find or create a folder',
    })
    await expectFocusOn(search)
    // Blog: not the folder the item is in.
    await userEvent.keyboard('Blog')
    // The search points at a folder (aria-activedescendant) before Enter.
    await waitFor(() =>
      expect(
        document.getElementById(
          search.getAttribute('aria-activedescendant') ?? '',
        )?.textContent,
      ).toMatch(/^Blog/),
    )
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(folderOf(c)).not.toBe(folderC))
    expect(folderOf(a)).toBe(folderA)
    expect(folderOf(b)).toBe(folderB)
    expect(selection()).toEqual([a, b].sort((x, y) => x - y))
  })

  it('Remove from folder removes that item only, and the selection stays', async () => {
    // Press kit (15) holds six items.
    const library = await renderLibrary({ search: '?folder=15' })
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(6))
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(c))
    const menu = await findMenu(`Item ${nameOf(c)}`)
    await userEvent.click(menuItem(menu, 'Remove from “Press kit”'))
    await waitFor(() => expect(library.mock.library.item(c)?.folder).toBe(0))
    expect(library.mock.library.item(a)?.folder).toBe(15)
    expect(library.mock.library.item(b)?.folder).toBe(15)
    expect(selection()).toEqual([a, b].sort((x, y) => x - y))
  })

  it('Edit alt text opens the item in detail with its alt text focused', async () => {
    const library = await renderLibrary()
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(c))
    const menu = await findMenu(`Item ${nameOf(c)}`)
    await userEvent.click(menuItem(menu, 'Edit alt text'))
    await waitFor(() => expect(library.search()).toContain(`item=${c}`))
    const alt = await screen.findByLabelText('Alt text', { exact: true })
    await expectFocusOn(alt)
    expect(selection()).toEqual([a, b].sort((x, y) => x - y))
  })

  it('Edit image opens the item in detail on the Edit tab', async () => {
    const library = await renderLibrary()
    const [a, b, c] = (await firstTiles(3)) as [number, number, number]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => coreStore.getState().setInspectorOpen(false))
    await rightClick(tile(c))
    const menu = await findMenu(`Item ${nameOf(c)}`)
    await userEvent.click(menuItem(menu, 'Edit image'))
    await waitFor(() => expect(library.search()).toContain(`item=${c}`))
    await waitFor(() =>
      expect(coreStore.getState().panels.inspectorTab).toBe('edit'),
    )
    expect(selection()).toEqual([a, b].sort((x, y) => x - y))
  })
})

describe('refused rows (author)', () => {
  // The author uploaded 1079 and 1078, not 1085–1083.
  it('stay visible, off with the reason', async () => {
    await renderLibrary({ scenario: 'author' })
    await firstTiles(1)
    const foreign = 1085
    await waitFor(() => expect(nameOf(foreign)).not.toBe('Loading'))
    await rightClick(tile(foreign))
    const menu = await findMenu(`Item ${nameOf(foreign)}`)
    for (const name of [
      'Edit details',
      'Move to folder…',
      'Delete permanently…',
    ]) {
      const row = menuItem(menu, name)
      expect(row.getAttribute('aria-disabled')).toBe('true')
      expect(row.textContent).toContain('You can only change your own media')
    }
    // Viewing and downloading stay open to everyone.
    expect(menuItem(menu, 'Download').getAttribute('aria-disabled')).toBeNull()
    expect(menuItem(menu, 'Open').getAttribute('aria-disabled')).toBeNull()
  })
})

describe('the item menu in detail', () => {
  async function openDetail(): Promise<{
    library: RenderedLibrary
    stage: HTMLElement
  }> {
    const library = await renderLibrary({ search: '?item=1000' })
    const stage = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-mm-stage]')
      if (!element) throw new Error('no stage')
      return element
    })
    await waitFor(() =>
      expect(
        document.querySelector('[data-mm-detail] h2')?.textContent,
      ).not.toBe('Loading…'),
    )
    return { library, stage }
  }

  it('a right-click on the stage opens it for the stage item, without Open and Quick look', async () => {
    await openDetail()
    const stage = document.querySelector<HTMLElement>(
      '[data-mm-stage]',
    ) as HTMLElement
    const at = await rightClick(stage, { x: 200, y: 150 })
    const menu = await screen.findByRole(
      'menu',
      { name: /^Item / },
      { timeout: 5000 },
    )
    await waitFor(() => expectMenuAt(menu, at.x, at.y))
    expect(items(menu).slice(0, 3)).toEqual([
      'Edit details',
      'Edit alt text',
      'Edit image',
    ])
    expect(items(menu)).not.toContain('Open')
    expect(items(menu)).not.toContain('Quick look')
    // Esc closes the menu, not detail.
    await expectFocusInMenu(menu)
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    expect(
      document
        .querySelector('[data-mm-detail]')
        ?.contains(document.activeElement),
    ).toBe(true)
  })

  it('opens with the . key', async () => {
    const { library } = await openDetail()
    await userEvent.keyboard('.')
    const menu = await screen.findByRole(
      'menu',
      { name: /^Item / },
      { timeout: 5000 },
    )
    await expectFocusInMenu(menu)
    expect(library.search()).toContain('item=1000')
  })
})

describe('the item menu on filmstrip cells', () => {
  /** Detail on the third item, with the cells beside it hydrated. */
  async function openFilmstrip(scenario = 'normal'): Promise<{
    library: RenderedLibrary
    stage: number
    before: number
    after: number
  }> {
    const library = await renderLibrary({ scenario })
    const ids = (await firstTiles(4)) as [number, number, number, number]
    const [, before, stage, after] = ids
    act(() => coreStore.getState().setInspectorOpen(false))
    act(() => urlStore().openItem(stage))
    await waitFor(() => {
      for (const id of [before, stage, after]) {
        expect(cell(id).getAttribute('aria-label')).not.toBe('Loading')
      }
    })
    await waitFor(() =>
      expect(
        document
          .querySelector('[data-mm-detail]')
          ?.contains(document.activeElement),
      ).toBe(true),
    )
    return { library, stage, before, after }
  }

  function cell(id: number): HTMLElement {
    const element = document.querySelector<HTMLElement>(
      `[data-mm-film="${id}"]`,
    )
    if (!element) throw new Error(`cell ${id} isn't rendered`)
    return element
  }

  function fileOf(library: RenderedLibrary, id: number): string {
    return library.mock.library.item(id)?.filename ?? ''
  }

  it('acts on an unselected cell only; nothing moves, and Esc puts focus back', async () => {
    const { library, stage, before } = await openFilmstrip()
    const focused = document.activeElement
    const coreFocus = coreStore.getState().focus
    await rightClick(cell(before), { x: 10, y: 10 })
    const menu = await findMenu(`Item ${fileOf(library, before)}`)
    // The stage's rows; the keys would act on the stage item, so they hide.
    expect(items(menu).slice(0, 3)).toEqual([
      'Edit details',
      'Edit alt text',
      'Edit image',
    ])
    expect(menuItem(menu, 'Edit alt text').querySelector('kbd')).toBeNull()
    expect(library.search()).toContain(`item=${stage}`)
    await expectFocusInMenu(menu)
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    await expectFocusOn(focused as HTMLElement)
    expect(library.search()).toContain(`item=${stage}`)
    expect(coreStore.getState().focus).toBe(coreFocus)
    expect(selection()).toEqual([])
  })

  it('acts on a selected cell only, not the selection', async () => {
    const { library, stage, before, after } = await openFilmstrip()
    act(() => coreStore.getState().setSelection([before, after]))
    await rightClick(cell(after), { x: 10, y: 10 })
    const menu = await findMenu(`Item ${fileOf(library, after)}`)
    expect(items(menu)).toContain('Download')
    expect(items(menu)).not.toContain('Download 2 files')
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    expect(selection()).toEqual([before, after].sort((x, y) => x - y))
    expect(library.search()).toContain(`item=${stage}`)
  })

  it('on the stage cell shows the keys, which act on it', async () => {
    const { library, stage } = await openFilmstrip()
    await rightClick(cell(stage), { x: 10, y: 10 })
    const menu = await findMenu(`Item ${fileOf(library, stage)}`)
    expect(
      menuItem(menu, 'Edit alt text').querySelector('kbd')?.textContent,
    ).toBe('A')
  })

  it('Move to Trash trashes only that cell’s item', async () => {
    const { library, stage, before, after } = await openFilmstrip('trash')
    act(() => coreStore.getState().setSelection([after]))
    await rightClick(cell(before), { x: 10, y: 10 })
    const menu = await findMenu(`Item ${fileOf(library, before)}`)
    await userEvent.click(menuItem(menu, 'Move to Trash'))
    const dialog = await screen.findByRole('dialog', {
      name: /^Move “.*” to Trash\?$/,
    })
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Move to Trash' }),
    )
    await waitFor(() =>
      expect(library.mock.library.item(before)?.status).toBe('trash'),
    )
    expect(library.mock.library.item(stage)?.status).not.toBe('trash')
    expect(library.mock.library.item(after)?.status).not.toBe('trash')
    expect(selection()).toEqual([after])
    expect(library.search()).toContain(`item=${stage}`)
  })

  it('Edit alt text on an off-stage cell steps there and focuses its alt text', async () => {
    const { library, before } = await openFilmstrip()
    await rightClick(cell(before), { x: 10, y: 10 })
    const menu = await findMenu(`Item ${fileOf(library, before)}`)
    await userEvent.click(menuItem(menu, 'Edit alt text'))
    await waitFor(() => expect(library.search()).toContain(`item=${before}`))
    const alt = await screen.findByLabelText('Alt text', { exact: true })
    await expectFocusOn(alt)
  })

  it('. on the current cell opens the stage item’s menu', async () => {
    const { library, stage } = await openFilmstrip()
    act(() => cell(stage).focus())
    await userEvent.keyboard('.')
    const menu = await findMenu(`Item ${fileOf(library, stage)}`)
    await expectFocusInMenu(menu)
  })

  it('a Mac’s Ctrl+click (a contextmenu event with the main button) toggles, and opens no menu', async () => {
    const { before } = await openFilmstrip()
    const target = cell(before)
    const at = target.getBoundingClientRect()
    const where = { clientX: at.left + 10, clientY: at.top + 10 }
    act(() => {
      target.dispatchEvent(
        new PointerEvent('pointerdown', {
          ...where,
          bubbles: true,
          pointerType: 'mouse',
          ctrlKey: true,
        }),
      )
    })
    const contextMenu = new MouseEvent('contextmenu', {
      ...where,
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
    })
    act(() => {
      target.dispatchEvent(contextMenu)
    })
    expect(contextMenu.defaultPrevented).toBe(true)
    expect(itemMenuStore.getState().menu).toBeNull()
    expect(selection()).toEqual([before])
    // A click the browser may still send for the same press doesn't undo it.
    act(() => {
      target.dispatchEvent(
        new MouseEvent('click', { ...where, bubbles: true, ctrlKey: true }),
      )
    })
    expect(selection()).toEqual([before])
    // The next press is a new Ctrl+click.
    act(() => {
      target.dispatchEvent(
        new PointerEvent('pointerdown', {
          ...where,
          bubbles: true,
          pointerType: 'mouse',
          ctrlKey: true,
        }),
      )
      target.dispatchEvent(
        new MouseEvent('click', { ...where, bubbles: true, ctrlKey: true }),
      )
    })
    expect(selection()).toEqual([])
  })
})

describe('the item menu in the Trash', () => {
  it('offers Restore, Download and Delete permanently', async () => {
    await renderLibrary({
      scenario: 'trash',
      search: '?folder=trash',
      waitForGrid: false,
    })
    const grid = await screen.findByRole(
      'grid',
      { name: 'Trash' },
      { timeout: 5000 },
    )
    await waitFor(() =>
      expect(
        within(grid).getAllByRole('gridcell')[0]?.getAttribute('aria-label'),
      ).not.toBe('Loading'),
    )
    const [first] = within(grid).getAllByRole('gridcell') as [HTMLElement]
    const id = Number(first.dataset.mmTile)
    await rightClick(first)
    const menu = await findMenu(`Item ${nameOf(id)}`)
    expect(items(menu)).toEqual(['Restore', 'Download', 'Delete permanently…'])
    // The header says how long it stays.
    expect(menu.textContent).toMatch(/days? left/)
    // The Trash's own keys leave `.` to the app: it opens the same menu.
    await userEvent.keyboard('{Escape}')
    await expectMenuClosed()
    await expectFocusOn(tile(id))
    await userEvent.keyboard('.')
    const again = await findMenu(`Item ${nameOf(id)}`)
    await userEvent.click(menuItem(again, 'Restore'))
    await expectMenuClosed()
    await waitFor(() =>
      expect(document.querySelector(`[data-mm-tile="${id}"]`)).toBeNull(),
    )
  })
})
