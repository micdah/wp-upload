import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { coreStore } from '../../core/state'
import { setTileUploadState } from '../../core/uploads/tileState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { detailRegion, findStageMedia, probeLibrary, rowsOf } from './testing'

// The filmstrip (interaction-spec §5): the collection in a virtual strip,
// the current item outlined and centred, selection rings, clicks that match
// the grid (D75: a plain click steps without selecting), keyboard focus
// follows ←/→ (which move the focus, not the selection, D68), and the tile
// upload state.

failOnReactWarnings()
afterEach(cleanupLibrary)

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

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

function strip(): HTMLElement {
  return screen.getByRole('grid', { name: 'Filmstrip' })
}

function cells(): HTMLElement[] {
  return within(strip()).getAllByRole('gridcell')
}

function cellOf(id: number): HTMLElement {
  const cell = strip().querySelector<HTMLElement>(`[data-mm-film="${id}"]`)
  if (!cell) throw new Error(`no filmstrip cell for ${id}`)
  return cell
}

async function openAt(index: number) {
  const rows = rowsOf(probeLibrary())
  const id = (rows[index] as { id: number }).id
  const rendered = await renderLibrary({
    search: `?view=library&item=${id}`,
    waitForGrid: false,
  })
  await detailRegion()
  await findStageMedia()
  await waitFor(() => expect(cellOf(id)).toBeTruthy())
  return { ...rendered, rows, id }
}

describe('the filmstrip', () => {
  it('shows the collection virtually, the current item outlined and centred', async () => {
    const { id, rows } = await openAt(20)
    const current = cellOf(id)
    expect(current.getAttribute('aria-current')).toBe('true')
    expect(current.hasAttribute('data-current')).toBe(true)
    expect(strip().getAttribute('aria-colcount')).toBe(String(rows.length))
    expect(current.getAttribute('aria-colindex')).toBe('21')
    // Virtual: far fewer cells than items.
    expect(cells().length).toBeLessThan(rows.length)
    // Centred: the cell's middle is the strip's middle.
    await waitFor(() => {
      const box = strip().getBoundingClientRect()
      const cell = current.getBoundingClientRect()
      expect(
        Math.abs(cell.left + cell.width / 2 - (box.left + box.width / 2)),
      ).toBeLessThan(2)
    })
    // Dimmed except the current one.
    const other = cells().find((cell) => cell !== current) as HTMLElement
    const picture = (element: HTMLElement) =>
      Number(getComputedStyle(element.firstElementChild as Element).opacity)
    expect(picture(current)).toBe(1)
    expect(picture(other)).toBeLessThan(1)
  })

  it('cells drag onto folders and stay selectable as far as CSS goes (A3 CR-2)', async () => {
    const { id } = await openAt(20)
    const cell = cellOf(id)
    await waitFor(() => expect(cell.getAttribute('draggable')).toBe('true'))
    // iPad: draggables are user-select: none in the UA sheet.
    const style = getComputedStyle(cell)
    expect(style.userSelect).not.toBe('none')
    expect(style.getPropertyValue('-webkit-user-select')).not.toBe('none')
  })

  it('a click steps there, replacing the history entry, and selects nothing (D75)', async () => {
    const user = userEvent.setup()
    const { rows, search, history } = await openAt(5)
    act(() =>
      coreStore
        .getState()
        .setSelection([
          (rows[1] as { id: number }).id,
          (rows[2] as { id: number }).id,
        ]),
    )
    const entries = history.entries().searches.length
    const target = (rows[7] as { id: number }).id
    await user.click(cellOf(target))
    expect(search()).toContain(`item=${target}`)
    expect(history.entries().searches).toHaveLength(entries)
    await waitFor(() =>
      expect(cellOf(target).getAttribute('aria-current')).toBe('true'),
    )
    // The selection is as it was; the focus follows the stage.
    expect(new Set(coreStore.getState().selection)).toEqual(
      new Set([(rows[1] as { id: number }).id, (rows[2] as { id: number }).id]),
    )
    expect(coreStore.getState().focus).toBe(target)
    // A click on the current cell does nothing, not even a step.
    act(() => coreStore.getState().clearSelection())
    await user.click(cellOf(target))
    expect(coreStore.getState().selection.size).toBe(0)
    expect(history.entries().searches).toHaveLength(entries)
  })

  it('the check circle shows on the stage cell, and on all while anything is selected (D75)', async () => {
    const { rows, search, id } = await openAt(5)
    const other = (rows[7] as { id: number }).id
    const third = (rows[8] as { id: number }).id
    const checkOf = (cellId: number) =>
      cellOf(cellId).querySelector('[data-mm-film-check]') as HTMLElement
    const opacityOf = (cellId: number) =>
      getComputedStyle(checkOf(cellId)).opacity
    /** A finger tap as WebKit sends it: the click says "mouse". */
    const tap = (target: Element) =>
      act(() => {
        target.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            pointerType: 'touch',
            isPrimary: true,
          }),
        )
        target.dispatchEvent(
          new PointerEvent('click', {
            bubbles: true,
            cancelable: true,
            pointerType: 'mouse',
            detail: 1,
          }),
        )
      })
    expect(getComputedStyle(checkOf(other)).userSelect).not.toBe('none')
    await waitFor(() => expect(opacityOf(id)).toBe('1'))
    expect(opacityOf(other)).toBe('0')
    // A tap on the stage cell's circle selects it, without a step.
    tap(checkOf(id))
    expect([...coreStore.getState().selection]).toEqual([id])
    // Now every circle shows; a tap on another one adds it, still no step.
    await waitFor(() => expect(opacityOf(other)).toBe('1'))
    tap(checkOf(other))
    expect(new Set(coreStore.getState().selection)).toEqual(
      new Set([id, other]),
    )
    expect(search()).toContain(`item=${id}`)
    expect(coreStore.getState().focus).toBe(id)
    // Cleared: a tap where the circle doesn't show is a plain tap (a step).
    act(() => coreStore.getState().clearSelection())
    await waitFor(() => expect(opacityOf(third)).toBe('0'))
    tap(checkOf(third))
    expect(coreStore.getState().selection.size).toBe(0)
    expect(search()).toContain(`item=${third}`)
  })

  it('Ctrl/Cmd+click and the check circle toggle the selection without stepping', async () => {
    const user = userEvent.setup()
    const { rows, search, id } = await openAt(5)
    const other = (rows[6] as { id: number }).id
    await user.keyboard('{Control>}')
    await user.click(cellOf(other))
    await user.keyboard('{/Control}')
    expect(search()).toContain(`item=${id}`)
    expect(coreStore.getState().selection.has(other)).toBe(true)
    // The focus stays on the item on stage (D68), so X still toggles it.
    expect(coreStore.getState().focus).toBe(id)
    // Selected cells keep the ring and check (aria-selected).
    await waitFor(() =>
      expect(cellOf(other).getAttribute('aria-selected')).toBe('true'),
    )
    const check = cellOf(other).querySelector(
      '[data-mm-film-check]',
    ) as HTMLElement
    await user.click(check)
    expect(coreStore.getState().selection.has(other)).toBe(false)
    expect(search()).toContain(`item=${id}`)
    expect(coreStore.getState().focus).toBe(id)
  })

  it('Shift+click selects the range from the item on stage in collection order, without stepping (D75)', async () => {
    const user = userEvent.setup()
    const { rows, search } = await openAt(5)
    const idAt = (index: number) => (rows[index] as { id: number }).id
    // A plain click on index 6 steps there; ranges start at the stage.
    await user.click(cellOf(idAt(6)))
    expect(search()).toContain(`item=${idAt(6)}`)
    expect(coreStore.getState().selection.size).toBe(0)
    await user.keyboard('{Shift>}')
    await user.click(cellOf(idAt(9)))
    await user.keyboard('{/Shift}')
    expect(search()).toContain(`item=${idAt(6)}`)
    expect(new Set(coreStore.getState().selection)).toEqual(
      new Set([idAt(6), idAt(7), idAt(8), idAt(9)]),
    )
    expect(coreStore.getState().focus).toBe(idAt(6))
    // Backwards from the same anchor replaces the range.
    await user.keyboard('{Shift>}')
    await user.click(cellOf(idAt(4)))
    await user.keyboard('{/Shift}')
    expect(new Set(coreStore.getState().selection)).toEqual(
      new Set([idAt(4), idAt(5), idAt(6)]),
    )
    // Ctrl/Cmd+Shift adds a range to what is selected.
    await user.keyboard('{Control>}{Shift>}')
    await user.click(cellOf(idAt(8)))
    await user.keyboard('{/Shift}{/Control}')
    expect(new Set(coreStore.getState().selection)).toEqual(
      new Set([idAt(4), idAt(5), idAt(6), idAt(7), idAt(8)]),
    )
    expect(search()).toContain(`item=${idAt(6)}`)
  })

  it('Shift+click after a grid range and Enter ranges from the stage, not the grid’s anchor (D75)', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const grid = screen.getByRole('grid', { name: 'Media' })
    const tileIds = within(grid)
      .getAllByRole('gridcell')
      .map((tile) => Number(tile.dataset.mmTile))
    const tileOf = (index: number) =>
      grid.querySelector(`[data-mm-tile="${tileIds[index]}"]`) as HTMLElement
    // Grid: Shift+click from 3 to 5, then Enter opens 5.
    await user.click(tileOf(2))
    await user.keyboard('{Shift>}')
    await user.click(tileOf(4))
    await user.keyboard('{/Shift}')
    expect(coreStore.getState().selection.size).toBe(3)
    await user.keyboard('{Enter}')
    await detailRegion()
    await findStageMedia()
    // Filmstrip: Shift+click 8 selects 5–8.
    await user.keyboard('{Shift>}')
    await user.click(cellOf(tileIds[7] as number))
    await user.keyboard('{/Shift}')
    expect(new Set(coreStore.getState().selection)).toEqual(
      new Set(tileIds.slice(4, 8)),
    )
  })

  it('a click WebKit aims at a cell’s check from a tap on its picture steps there (D75)', async () => {
    const { rows, search } = await openAt(5)
    const target = (rows[7] as { id: number }).id
    const cell = cellOf(target)
    const picture = cell.firstElementChild as HTMLElement
    const check = cell.querySelector('[data-mm-film-check]') as HTMLElement
    expect(picture.contains(check)).toBe(false)
    act(() => {
      picture.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerType: 'touch',
          isPrimary: true,
        }),
      )
      check.dispatchEvent(
        new PointerEvent('click', {
          bubbles: true,
          cancelable: true,
          pointerType: 'touch',
          detail: 1,
        }),
      )
    })
    expect(search()).toContain(`item=${target}`)
    expect(coreStore.getState().selection.size).toBe(0)
  })

  it('a vertical wheel scrolls the strip sideways (a mouse without a horizontal wheel); a horizontal one is the browser’s', async () => {
    await openAt(20)
    const scroller = strip()
    const wheel = (deltaX: number, deltaY: number) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaX,
        deltaY,
      })
      act(() => {
        scroller.dispatchEvent(event)
      })
      return event
    }
    const start = scroller.scrollLeft
    wheel(0, 120)
    expect(scroller.scrollLeft).toBe(start + 120)
    wheel(0, -40)
    expect(scroller.scrollLeft).toBe(start + 80)
    // Mostly sideways: left to the browser (a synthetic one moves nothing).
    const sideways = wheel(60, 10)
    expect(scroller.scrollLeft).toBe(start + 80)
    expect(sideways.defaultPrevented).toBe(false)
  })

  it('keyboard focus follows the current cell when stepping from the strip', async () => {
    const user = userEvent.setup()
    const { rows, id, search } = await openAt(3)
    act(() => cellOf(id).focus())
    await user.keyboard('{ArrowRight}')
    const next = (rows[4] as { id: number }).id
    expect(search()).toContain(`item=${next}`)
    await waitFor(() => expect(document.activeElement).toBe(cellOf(next)))
    expect(cellOf(next).tabIndex).toBe(0)
    // Stepping moves the focus, never the selection (D68).
    expect(coreStore.getState().focus).toBe(next)
    expect(coreStore.getState().selection.size).toBe(0)
    // X toggles the current item's selection from there too.
    const selected = coreStore.getState().selection.has(next)
    await user.keyboard('x')
    expect(coreStore.getState().selection.has(next)).toBe(!selected)
  })

  it('follows a step made elsewhere (keys on the stage)', async () => {
    const user = userEvent.setup()
    const { rows } = await openAt(10)
    await user.keyboard('{ArrowLeft}')
    const previous = (rows[9] as { id: number }).id
    await waitFor(() =>
      expect(cellOf(previous).getAttribute('aria-current')).toBe('true'),
    )
  })

  it('shows an upload in progress on a cell', async () => {
    const { id } = await openAt(2)
    act(() =>
      setTileUploadState(id, {
        phase: 'uploading',
        progress: 0.4,
        error: null,
        previewUrl: null,
      }),
    )
    const indicator = await waitFor(() => {
      const found = cellOf(id).querySelector('[data-phase]')
      if (!found) throw new Error('no upload state')
      return found as HTMLElement
    })
    expect(indicator.getAttribute('data-phase')).toBe('uploading')
    expect((indicator.firstElementChild as HTMLElement).style.width).toBe('40%')
    act(() => setTileUploadState(id, null))
  })

  it('is chrome: no text selection, and no user-select: none (iPad lesson)', async () => {
    const { id } = await openAt(1)
    const cell = cellOf(id)
    expect(cell.closest('[data-mm-no-select]')).not.toBeNull()
    expect(getComputedStyle(cell).userSelect).not.toBe('none')
    expect(getComputedStyle(cell).touchAction).toBe('manipulation')
  })
})
