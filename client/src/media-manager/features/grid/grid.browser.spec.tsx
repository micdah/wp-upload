import { act, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { centerApi } from '../../core/collection/centerApi'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  pollRevNow,
  renderLibrary,
} from '../../test/renderLibrary'
import { settled } from '../../test/settle'

// The grid in Chromium, over the mock library (93 items,
// newest first): justified tiles as an ARIA grid, pointer and keyboard
// selection through the real keymap, URL-driven layout and density.

// Following focus scrolls the grid; it must not flush React synchronously
// from inside a lifecycle.
// Registered first, so it checks after the cleanup below has run.
failOnReactWarnings()
afterEach(cleanupLibrary)

// The inspector has its own specs; keep these about the grid.
vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function tileOf(id: number): HTMLElement {
  const tile = document.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`)
  if (!tile) throw new Error(`tile ${id} isn't rendered`)
  return tile
}

function idOf(tile: HTMLElement): number {
  return Number(tile.dataset.mmTile)
}

function selectedIds(): number[] {
  return [...coreStore.getState().selection].sort((a, b) => a - b)
}

describe('the grid', () => {
  it('renders a virtualised ARIA grid of justified tiles that fill the width', async () => {
    await renderLibrary()
    const grid = screen.getByRole('grid', { name: 'Media' })
    expect(grid.getAttribute('aria-multiselectable')).toBe('true')
    // Only the visible rows (plus overscan) are in the DOM.
    expect(tiles().length).toBeGreaterThan(5)
    expect(tiles().length).toBeLessThan(93)
    // A full row's tiles span the grid's width (justified).
    const row = screen.getAllByRole('row')[0] as HTMLElement
    const cells = [...row.querySelectorAll<HTMLElement>('[role="gridcell"]')]
    const last = cells[cells.length - 1] as HTMLElement
    const right = last.offsetLeft + last.offsetWidth
    expect(Math.abs(right - grid.clientWidth)).toBeLessThan(1)
    // Pictures load into a placeholder of the tile's own size.
    await waitFor(() =>
      expect(
        document.querySelector('[data-mm-tile] img[data-loaded]'),
      ).not.toBeNull(),
    )
  })

  it('sits centred in the visible width, the scrollbar gutter included', async () => {
    await renderLibrary()
    const grid = screen.getByRole('grid', { name: 'Media' })
    const scroller = grid.parentElement as HTMLElement
    const gutter = scroller.offsetWidth - scroller.clientWidth
    const view = scroller.getBoundingClientRect()
    const box = grid.getBoundingClientRect()
    const left = box.left - view.left
    const right = view.right - box.right
    expect(Math.abs(left - right)).toBeLessThan(1)
    expect(left).toBeCloseTo(Math.max(16, gutter), 0)
  })

  it('a click focuses; Ctrl/Cmd+click toggles; Shift+click ranges from the focus', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const [first, second, third, fourth] = tiles() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ]
    // A plain click moves the focus only.
    await user.click(second)
    expect(selectedIds()).toEqual([])
    expect(second.getAttribute('aria-selected')).toBe('false')
    expect(coreStore.getState().focus).toBe(idOf(second))
    expect(document.activeElement).toBe(second)

    // Ctrl/Cmd+click toggles only the clicked tile, not the focused one.
    await user.keyboard('{Control>}')
    await user.click(fourth)
    await user.keyboard('{/Control}')
    expect(selectedIds()).toEqual([idOf(fourth)])
    expect(coreStore.getState().focus).toBe(idOf(fourth))
    await user.keyboard('{Meta>}')
    await user.click(second)
    await user.keyboard('{/Meta}')
    expect(selectedIds()).toEqual(
      [idOf(second), idOf(fourth)].sort((a, b) => a - b),
    )

    // A plain click elsewhere keeps the selection and moves the focus…
    await user.click(first)
    expect(selectedIds()).toEqual(
      [idOf(second), idOf(fourth)].sort((a, b) => a - b),
    )
    expect(coreStore.getState().focus).toBe(idOf(first))
    // …and Shift+click selects from there to the clicked tile.
    await user.keyboard('{Shift>}')
    await user.click(third)
    await user.keyboard('{/Shift}')
    expect(selectedIds()).toEqual(
      [idOf(first), idOf(second), idOf(third)].sort((a, b) => a - b),
    )
    expect(coreStore.getState().focus).toBe(idOf(third))
    // A second Shift+click re-ranges from the same start.
    await user.keyboard('{Shift>}')
    await user.click(second)
    await user.keyboard('{/Shift}')
    expect(selectedIds()).toEqual(
      [idOf(first), idOf(second)].sort((a, b) => a - b),
    )
  })

  it('Shift+click after arrows ranges from the focused tile, like Shift+arrows', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const [first, second, third, fourth] = tiles() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ]
    // A selection elsewhere, then the arrows move on without selecting.
    await user.keyboard('{Control>}')
    await user.click(first)
    await user.keyboard('{/Control}')
    await user.keyboard('{ArrowRight}')
    expect(coreStore.getState().focus).toBe(idOf(second))
    await user.keyboard('{Shift>}')
    await user.click(fourth)
    await user.keyboard('{/Shift}')
    expect(selectedIds()).toEqual(
      [idOf(second), idOf(third), idOf(fourth)].sort((a, b) => a - b),
    )
    // Cmd+Shift+click adds a range instead.
    await user.click(first)
    await user.keyboard('{Control>}{Shift>}')
    await user.click(second)
    await user.keyboard('{/Shift}{/Control}')
    expect(selectedIds()).toEqual(
      [idOf(first), idOf(second), idOf(third), idOf(fourth)].sort(
        (a, b) => a - b,
      ),
    )
  })

  it('arrows move only the focus, keeping DOM focus on the tile', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const first = tiles()[0] as HTMLElement
    await user.keyboard('{Control>}')
    await user.click(first)
    await user.keyboard('{/Control}')
    expect(selectedIds()).toEqual([idOf(first)])
    await user.keyboard('{ArrowRight}')
    const second = tiles()[1] as HTMLElement
    expect(coreStore.getState().focus).toBe(idOf(second))
    expect(selectedIds()).toEqual([idOf(first)])
    expect(second.getAttribute('aria-selected')).toBe('false')
    expect(document.activeElement).toBe(second)

    // ↓ picks the nearest tile in the next row; Shift+↑ selects from the
    // focused tile (a focus-only move takes the anchor with it).
    await user.keyboard('{ArrowDown}')
    const below = coreStore.getState().focus as number
    expect(below).not.toBe(idOf(second))
    expect(document.activeElement).toBe(tileOf(below))
    expect(selectedIds()).toEqual([idOf(first)])
    await user.keyboard('{ArrowUp}{Shift>}{ArrowLeft}{/Shift}')
    expect(selectedIds().sort()).toEqual([idOf(first), idOf(second)].sort())

    // PageDown moves at least a row, Home/End jump to the ends, End
    // scrolling the last tile into view; none of them selects.
    await user.keyboard('{Home}')
    await user.keyboard('{PageDown}')
    expect(coreStore.getState().focus).not.toBe(idOf(first))
    await user.keyboard('{PageUp}')
    expect(coreStore.getState().focus).toBe(idOf(first))
    await user.keyboard('{End}')
    const lastId = coreStore.getState().focus as number
    await waitFor(() => expect(document.activeElement).toBe(tileOf(lastId)))
    await user.keyboard('{Home}')
    expect(coreStore.getState().focus).toBe(idOf(first))
    expect(selectedIds().sort()).toEqual([idOf(first), idOf(second)].sort())
  })

  it('Ctrl/Cmd+A selects everything, X toggles, Esc clears', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.click(tiles()[0] as HTMLElement)
    expect(coreStore.getState().selection.size).toBe(0)
    await user.keyboard('{Control>}a{/Control}')
    expect(coreStore.getState().selection.size).toBe(93)
    await user.keyboard('{Escape}')
    expect(coreStore.getState().selection.size).toBe(0)
    await user.keyboard('x')
    expect(coreStore.getState().selection.size).toBe(1)
  })

  it('Esc clears the selection, then the focused item', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const first = tiles()[0] as HTMLElement
    await user.click(first)
    await user.keyboard('x')
    expect(coreStore.getState().selection.size).toBe(1)
    await user.keyboard('{Escape}')
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBe(idOf(first))
    expect(document.activeElement).toBe(first)
    await user.keyboard('{Escape}')
    expect(coreStore.getState().focus).toBeNull()
    // The focus ring leaves the tile; keys still reach the grid.
    await waitFor(() =>
      expect(document.activeElement?.hasAttribute('data-mm-grid-scroll')).toBe(
        true,
      ),
    )
    // The next arrow resumes from the item Esc unfocused.
    await user.keyboard('{ArrowRight}')
    expect(coreStore.getState().focus).toBe(idOf(tiles()[1] as HTMLElement))
    expect(coreStore.getState().selection.size).toBe(0)
  })

  it('a click on empty grid space clears the selection and the focus', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.keyboard('{Control>}')
    await user.click(tiles()[0] as HTMLElement)
    await user.keyboard('{/Control}')
    expect(coreStore.getState().selection.size).toBe(1)
    // The scroller's own padding, outside every tile.
    const scroller = document.querySelector(
      '[data-mm-grid-scroll]',
    ) as HTMLElement
    await user.pointer({
      keys: '[MouseLeft]',
      target: scroller,
      coords: { clientX: 4, clientY: 4 },
    })
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBeNull()
  })

  it('follows ?layout and ?density from the URL (+, - and L replace the entry)', async () => {
    const user = userEvent.setup()
    const { search, history } = await renderLibrary()
    // Bigger thumbnails need more rows for the same items.
    const rowCount = () =>
      Number(screen.getByRole('grid').getAttribute('aria-rowcount'))
    const before = rowCount()
    await user.click(tiles()[0] as HTMLElement)
    await user.keyboard('+')
    await waitFor(() => expect(rowCount()).toBeGreaterThan(before))
    expect(search()).toContain('density=3')
    await user.keyboard('l')
    await waitFor(() =>
      expect(screen.getByRole('grid').getAttribute('data-layout')).toBe(
        'square',
      ),
    )
    const square = tiles()[0] as HTMLElement
    expect(Math.abs(square.offsetWidth - square.offsetHeight)).toBeLessThan(1)
    // Replaced, not pushed: still one history entry.
    expect(history.entries().searches).toHaveLength(1)
  })

  it('shows "No media matches" with Clear filters for an empty search', async () => {
    const user = userEvent.setup()
    await renderLibrary({
      search: '?q=nothing-matches-this',
      waitForGrid: false,
    })
    expect(
      await screen.findByRole('heading', { name: 'No media matches' }),
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect((await screen.findAllByRole('gridcell')).length).toBeGreaterThan(0)
  })

  it('keeps the previous rows while another folder loads, then starts at the top', async () => {
    const { mock } = await renderLibrary()
    const scroller = document.querySelector<HTMLElement>(
      '[data-mm-grid-scroll]',
    ) as HTMLElement
    scroller.scrollTop = 600
    scroller.dispatchEvent(new Event('scroll'))
    const folder = mock.library.folderTree().folders[0]?.id ?? 0
    act(() => {
      coreStore.getState().selectOnly(idOf(tiles()[0] as HTMLElement))
    })
    act(() => urlStore().navigate({ folder }, { replace: true }))
    // Changing folder clears the selection.
    expect(coreStore.getState().selection.size).toBe(0)
    await waitFor(() => expect(scroller.scrollTop).toBe(0))
  })
})

function scroller(): HTMLElement {
  return document.querySelector<HTMLElement>(
    '[data-mm-grid-scroll]',
  ) as HTMLElement
}

function scrollTo(top: number): void {
  act(() => {
    scroller().scrollTop = top
    scroller().dispatchEvent(new Event('scroll'))
  })
}

/** Whether the element is entirely inside the scroller's viewport. */
function inView(element: Element): boolean {
  const box = element.getBoundingClientRect()
  const view = scroller().getBoundingClientRect()
  return box.top >= view.top - 1 && box.bottom <= view.bottom + 1
}

/** Whether any part of the element is inside the scroller's viewport. */
function intersectsView(element: Element): boolean {
  const box = element.getBoundingClientRect()
  const view = scroller().getBoundingClientRect()
  return box.bottom > view.top && box.top < view.bottom
}

describe('the grid keeps its place', () => {
  it('keeps the scroll position when the same query refetches for a new rev', async () => {
    let collectionRequests = 0
    const { mock } = await renderLibrary({
      handlers: [
        http.get('*/api/library/collection', () => {
          collectionRequests++
          return undefined
        }),
      ],
    })
    scrollTo(600)
    const before = collectionRequests
    mock.library.externalEdit(idOf(tiles()[0] as HTMLElement), {
      title: 'Changed elsewhere',
    })
    // A focus refetch joins a rev poll already in flight, which may have
    // left before the edit (likely under load, in a full parallel run): poll
    // again until one sees the new rev.
    await waitFor(
      () => {
        pollRevNow()
        expect(collectionRequests).toBeGreaterThan(before)
      },
      { timeout: 5000 },
    )
    // Once the new rows are in: before, the position is trivially kept.
    await settled()
    expect(scroller().scrollTop).toBeCloseTo(600, -1)
  })

  it('gives DOM focus back to the focused tile after a re-layout (panel toggle)', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const tile = tiles()[5] as HTMLElement
    const id = idOf(tile)
    await user.click(tile)
    const widthBefore = scroller().clientWidth
    // I toggles the inspector, which changes the grid's width: a re-layout.
    await user.keyboard('i')
    await waitFor(() => expect(scroller().clientWidth).not.toBe(widthBefore))
    await waitFor(() =>
      expect(
        (document.activeElement as HTMLElement | null)?.dataset.mmTile,
      ).toBe(String(id)),
    )
  })

  it('keeps the focused tile where it was, with DOM focus, when the width changes', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    scrollTo(600)
    const view = scroller().getBoundingClientRect()
    const tile = tiles().find((candidate) => {
      const box = candidate.getBoundingClientRect()
      return box.top > view.top + 100 && box.bottom < view.bottom - 100
    }) as HTMLElement
    const id = idOf(tile)
    await user.click(tile)
    const offset = () =>
      tileOf(id).getBoundingClientRect().top -
      scroller().getBoundingClientRect().top
    const offsetBefore = offset()
    expect(scroller().scrollTop).toBeGreaterThan(0)
    // A wider window, then the old width again: one re-layout each (a panel
    // toggle animates the width). Each restore rounds the scroll offset to a
    // pixel, so two may add up to one.
    try {
      for (const width of [1440, 1280]) {
        const widthBefore = scroller().clientWidth
        await page.viewport(width, 800)
        await waitFor(() =>
          expect(scroller().clientWidth).not.toBe(widthBefore),
        )
        await waitFor(() => {
          expect(Math.abs(offset() - offsetBefore)).toBeLessThanOrEqual(1)
          expect(document.activeElement).toBe(tileOf(id))
        })
      }
    } finally {
      await page.viewport(1280, 800)
    }
  })

  it('keeps exactly one tab stop, in view, when nothing is focused', async () => {
    await renderLibrary()
    expect(coreStore.getState().focus).toBeNull()
    scrollTo(1500)
    await waitFor(() => {
      const stops = scroller().querySelectorAll(
        '[role="gridcell"][tabindex="0"]',
      )
      expect(stops).toHaveLength(1)
      expect(intersectsView(stops[0] as Element)).toBe(true)
    })
  })

  it('focusTile brings a pinned tile scrolled far away back into view', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const first = tiles()[0] as HTMLElement
    const id = idOf(first)
    await user.click(first)
    scrollTo(100_000)
    act(() => centerApi.focusTile(id))
    const tile = document.querySelector(`[data-mm-tile="${id}"]`) as Element
    expect(document.activeElement).toBe(tile)
    expect(inView(tile)).toBe(true)
  })

  it('a click on a half-visible tile focuses it without scrolling first', async () => {
    await renderLibrary()
    // Find a tile cut off by the bottom edge.
    const view = scroller().getBoundingClientRect()
    const cut = tiles().find((tile) => {
      const box = tile.getBoundingClientRect()
      return box.top < view.bottom - 20 && box.bottom > view.bottom + 5
    }) as HTMLElement
    expect(cut).toBeTruthy()
    const top = scroller().scrollTop
    // A real mouse press, step by step: the browser focuses the tile on
    // mousedown without scrolling (user-event's focus() would scroll).
    act(() => {
      cut.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      cut.focus({ preventScroll: true })
    })
    // Had the grid revealed the row now, the click would land elsewhere.
    expect(scroller().scrollTop).toBe(top)
    act(() => {
      cut.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
      cut.click()
    })
    expect(coreStore.getState().focus).toBe(idOf(cut))
    expect(cut.getAttribute('aria-selected')).toBe('false')
    expect(scroller().scrollTop).toBe(top)
  })

  it('keeps the picture on screen while a newer version loads', async () => {
    const { mock } = await renderLibrary()
    const tile = tiles()[0] as HTMLElement
    const image = await waitFor(() => {
      const found = tile.querySelector('img[data-loaded]')
      if (!found) throw new Error('not loaded yet')
      return found as HTMLImageElement
    })
    const before = image.src
    mock.library.externalEdit(idOf(tile), { title: 'Renamed elsewhere' })
    pollRevNow()
    await waitFor(() => expect(image.src).not.toBe(before))
    // The same element, never blanked: the new src was loaded first.
    expect(tile.querySelector('img')).toBe(image)
    expect(image.hasAttribute('data-loaded')).toBe(true)
  })
})
