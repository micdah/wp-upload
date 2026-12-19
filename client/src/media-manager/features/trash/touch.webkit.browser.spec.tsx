import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { tap } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'
import { pastDoubleTap } from '../../test/taps'

// Delete and the Trash without a keyboard, on a touch tablet in WebKit. The
// Trash follows the grid's tap model: a tap only focuses, the check circle
// shows on the focused tile and on all of them while anything is selected,
// and a tap on a showing circle toggles its item. The Delete menu opens and
// works by tap.

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  act(() => notifications.clean())
})

function cells(gridName: string): HTMLElement[] {
  return within(screen.getByRole('grid', { name: gridName })).getAllByRole(
    'gridcell',
  )
}

function check(tile: HTMLElement): HTMLElement {
  const found = tile.querySelector<HTMLElement>('[data-mm-check]')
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

function selectedIn(gridName: string): number {
  return screen
    .getByRole('grid', { name: gridName })
    .querySelectorAll('[aria-selected="true"]').length
}

function view(): HTMLElement {
  return screen.getByRole('region', { name: 'Trash' })
}

function toast(text: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = [
      ...document.querySelectorAll<HTMLElement>('.mantine-Notification-root'),
    ].find((element) => element.textContent?.includes(text))
    if (!found) throw new Error(`no toast "${text}"`)
    return found
  })
}

it('in the Trash a first tap only focuses; a tap on a showing circle selects, then circles show on all', async () => {
  await renderLibrary({
    scenario: 'trash',
    search: '?folder=trash',
    waitForGrid: false,
  })
  await screen.findByRole('grid', { name: 'Trash' }, { timeout: 5000 })
  await waitFor(() => expect(cells('Trash')).toHaveLength(2))
  await waitFor(() =>
    expect(cells('Trash')[0]?.getAttribute('aria-label')).not.toBe('Loading'),
  )
  await settled()
  const [first, second] = cells('Trash') as [HTMLElement, HTMLElement]
  expect(opacity(check(first))).toBe('0')
  expect(opacity(check(second))).toBe('0')

  // The first tap, on the circle's corner of an unfocused tile, only focuses.
  await tap(check(first))
  await expect.poll(() => document.activeElement).toBe(first)
  expect(selectedIn('Trash')).toBe(0)
  await expect.poll(() => opacity(check(first))).toBe('1')
  expect(opacity(check(second))).toBe('0')

  // A tap on the focused tile's circle selects it; then every circle shows.
  // (The Trash opens nothing on a double tap, so no pause is needed.)
  await tap(check(first))
  await expect.poll(() => first.getAttribute('aria-selected')).toBe('true')
  await within(view()).findByText('1 selected')
  await expect.poll(() => opacity(check(second))).toBe('1')

  // A later tap on another tile's circle adds it.
  await tap(check(second))
  await expect.poll(() => selectedIn('Trash')).toBe(2)
  await within(view()).findByText('2 selected')

  // A tap on a picture still only moves the focus.
  await tap(first, { x: 60, y: 60 })
  await expect.poll(() => document.activeElement).toBe(first)
  expect(selectedIn('Trash')).toBe(2)

  // The bar's buttons take taps: Restore puts both back.
  await tap(within(view()).getByRole('button', { name: 'Restore' }))
  await toast('Restored 2 items')
  await within(view()).findByText('Trash is empty')
  await settled()
})

it('the Delete menu opens by tap from the selection bar in a folder, and Remove from works by tap', async () => {
  await renderLibrary({ search: '?folder=15' })
  await waitFor(() => expect(cells('Media')).toHaveLength(6))
  const [first, second] = cells('Media') as [HTMLElement, HTMLElement]
  await tap(first)
  await pastDoubleTap()
  await tap(check(first))
  await tap(check(second))
  await expect.poll(() => selectedIn('Media')).toBe(2)

  const bar = await screen.findByRole('group', { name: 'Selection' })
  await tap(within(bar).getByRole('button', { name: 'Delete' }))
  const menu = await screen.findByRole('menu', {}, { timeout: 5000 })
  await settled()
  expect(
    within(menu).getByRole('menuitem', { name: 'Delete permanently…' }),
  ).toBeTruthy()
  await tap(
    within(menu).getByRole('menuitem', { name: 'Remove from “Press kit”' }),
  )
  await waitFor(() => expect(menu.isConnected).toBe(false))
  await toast('Removed 2 items from “Press kit”')
  await waitFor(() => expect(cells('Media')).toHaveLength(4))
  expect(screen.queryByRole('region', { name: 'Detail' })).toBeNull()
  await settled()
})
