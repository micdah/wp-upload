import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { moveCursorAway, pointIn, tap } from '../../test/input'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../../test/renderLibrary'
import { settled } from '../../test/settle'
import { pastDoubleTap } from '../../test/taps'

// Selecting without a keyboard on a touch tablet in WebKit. A tap only
// focuses; the check circle shows on the focused tile (the stage cell in the
// filmstrip) and on all of them while anything is selected, and a tap on a
// showing circle toggles its item.

failOnReactWarnings()
afterEach(cleanupLibrary)

function tiles(): HTMLElement[] {
  return within(screen.getByRole('grid', { name: 'Media' })).getAllByRole(
    'gridcell',
  )
}

function tile(index: number): HTMLElement {
  const found = tiles()[index]
  if (!found) throw new Error(`no tile ${index}`)
  return found
}

function check(cell: HTMLElement, selector = '[data-mm-check]'): HTMLElement {
  const found = cell.querySelector<HTMLElement>(selector)
  if (!found) throw new Error('no check circle')
  return found
}

/** The opacity the element's fade settles at (its transition played out). */
function opacity(element: HTMLElement): string {
  for (const animation of element.getAnimations()) {
    animation.finish()
  }
  return getComputedStyle(element).opacity
}

function selectedCount(): number {
  return document.querySelectorAll('[data-mm-tile][aria-selected="true"]')
    .length
}

function itemIn(rendered: RenderedLibrary): string | null {
  return new URLSearchParams(rendered.search()).get('item')
}

async function openDetailOn(cell: HTMLElement): Promise<HTMLElement> {
  // A tap focuses; Enter (the tablet's keyboard) opens detail.
  await tap(cell)
  await userEvent.keyboard('{Enter}')
  const detail = await screen.findByRole(
    'region',
    { name: 'Detail' },
    { timeout: 5000 },
  )
  await settled()
  return detail
}

it('the circle shows on the focused tile, then on all while selecting; a first tap only focuses', async () => {
  await renderLibrary()
  expect(
    matchMedia('(any-pointer: coarse)').matches,
    'the tablet has a coarse pointer',
  ).toBe(true)
  const [first, second, third] = [tile(0), tile(1), tile(2)]
  const circle = check(second)
  expect(opacity(circle)).toBe('0')
  expect(getComputedStyle(circle).userSelect).not.toBe('none')

  // The first tap on the circle's corner of an unfocused tile only focuses.
  await tap(circle)
  await expect.poll(() => document.activeElement).toBe(second)
  expect(selectedCount()).toBe(0)
  await expect.poll(() => opacity(circle)).toBe('1')
  expect(opacity(check(third))).toBe('0')

  // The focused tile's circle selects it (a later tap: two quick ones open
  // detail); then every circle shows.
  await pastDoubleTap()
  await tap(circle)
  await expect.poll(() => second.getAttribute('aria-selected')).toBe('true')
  await expect.poll(() => opacity(check(third))).toBe('1')
  await tap(check(third))
  await expect.poll(selectedCount).toBe(2)
  // A tap on a picture still only moves the focus.
  await tap(first)
  await expect.poll(() => document.activeElement).toBe(first)
  expect(selectedCount()).toBe(2)
  await tap(circle)
  await tap(check(third))
  await expect.poll(selectedCount).toBe(0)
  // Nothing selected: back to the focused tile only (the last toggled).
  await expect.poll(() => document.activeElement).toBe(third)
  await expect.poll(() => opacity(check(first))).toBe('0')
  expect(opacity(check(third))).toBe('1')
  await settled()
  expect(screen.queryByRole('region', { name: 'Detail' })).toBeNull()
})

it('in the filmstrip a tap steps without selecting; the circles follow the grid’s rule', async () => {
  const rendered = await renderLibrary()
  await openDetailOn(tile(1))
  const strip = screen.getByRole('grid', { name: 'Filmstrip' })
  const cellAfter = (cell: Element) => {
    const sibling = cell.nextElementSibling as HTMLElement | null
    if (!sibling?.dataset.mmFilm) throw new Error('no next filmstrip cell')
    return sibling
  }
  const current = strip.querySelector('[aria-current="true"]') as HTMLElement
  const next = cellAfter(current)
  const nextId = next.dataset.mmFilm
  // WebKit aims this tap's click at the cell's check circle (touch
  // adjustment); the press shows the picture was tapped (pressTarget.ts).
  await tap(next)
  await expect.poll(() => itemIn(rendered)).toBe(nextId)
  // The strip scrolls the new stage cell under the tap's emulated cursor.
  await moveCursorAway()
  await settled()
  expect(strip.querySelectorAll('[aria-selected="true"]')).toHaveLength(0)

  const other = cellAfter(next)
  const otherCheck = check(other, '[data-mm-film-check]')
  // The stage cell's circle shows; the others don't until something is
  // selected.
  expect(opacity(otherCheck)).toBe('0')
  await tap(check(next, '[data-mm-film-check]'))
  await expect.poll(() => next.getAttribute('aria-selected')).toBe('true')
  await expect.poll(() => opacity(otherCheck)).toBe('1')
  await tap(otherCheck)
  await expect.poll(() => other.getAttribute('aria-selected')).toBe('true')
  expect(itemIn(rendered)).toBe(nextId)
  await settled()
})

async function selectFirstTwo(): Promise<void> {
  await tap(tile(0))
  await pastDoubleTap()
  await tap(check(tile(0)))
  await tap(check(tile(1)))
  await expect.poll(selectedCount).toBe(2)
  await screen.findByRole('group', { name: 'Selection' })
}

it('a tap on the selection bar’s ✕ clears the selection; its other buttons take taps', async () => {
  await renderLibrary()
  const bar = () => screen.queryByRole('group', { name: 'Selection' })

  await selectFirstTwo()
  await tap(
    within(bar() as HTMLElement).getByRole('button', {
      name: 'Clear selection',
    }),
  )
  await expect.poll(selectedCount).toBe(0)
  await waitFor(() => expect(bar()?.checkVisibility() ?? false).toBe(false))

  // Another bar button: Move to folder opens its dialog on a tap.
  await selectFirstTwo()
  await tap(
    within(bar() as HTMLElement).getByRole('button', {
      name: 'Move to folder',
    }),
  )
  const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 })
  await settled()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(dialog.isConnected).toBe(false))
  expect(selectedCount()).toBe(2)

  await tap(
    within(bar() as HTMLElement).getByRole('button', {
      name: 'Clear selection',
    }),
  )
  await expect.poll(selectedCount).toBe(0)
  await settled()
})

it('the page never overscrolls; at Fit a vertical scroll over the stage is cancelled', async () => {
  await renderLibrary()
  const pageState = () => {
    const root = document.documentElement
    return {
      overscroll: getComputedStyle(root).overscrollBehaviorY,
      overflows: root.scrollHeight > root.clientHeight,
    }
  }
  expect(pageState()).toEqual({ overscroll: 'none', overflows: false })
  const gridScroll = document.querySelector('[data-mm-grid-scroll]')
  expect(getComputedStyle(gridScroll as Element).overscrollBehaviorY).toBe(
    'contain',
  )
  await openDetailOn(tile(1))
  expect(pageState()).toEqual({ overscroll: 'none', overflows: false })
  const stage = document.querySelector('[data-mm-stage]') as HTMLElement
  const at = pointIn(stage)
  // A trackpad's scroll, as the wheel events iPadOS sends.
  const prevented = [
    [0, -400],
    [0, 400],
    [80, 5],
  ].map(([deltaX, deltaY]) => {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaX,
      deltaY,
      clientX: at.x,
      clientY: at.y,
    })
    stage.dispatchEvent(event)
    return event.defaultPrevented
  })
  // Vertical ones are cancelled; a horizontal one is left for swipe back.
  expect(prevented).toEqual([true, true, false])
})
