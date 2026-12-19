import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { type RenderedLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'
import { cleanupFolders } from '../folders/test/cleanup'

// The item menu on a touch tablet in WebKit: a right button click, which is
// what a two-finger trackpad click sends, opens the menu; on an unselected
// tile it acts on that tile and leaves the selection alone.

failOnReactWarnings()
afterEach(cleanupFolders)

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

function selectedCount(): number {
  return document.querySelectorAll('[data-mm-tile][aria-selected="true"]')
    .length
}

function itemIn(rendered: RenderedLibrary): string | null {
  return new URLSearchParams(rendered.search()).get('item')
}

it('a right button click opens the item menu and keeps the selection', async () => {
  await renderLibrary()
  // Two selected by keys: X, then Shift+→.
  await userEvent.click(tile(0))
  await userEvent.keyboard('x{Shift>}{ArrowRight}{/Shift}')
  await expect.poll(selectedCount).toBe(2)

  const other = tile(3)
  const name = other.getAttribute('aria-label')
  await userEvent.click(other, { button: 'right' })
  const menu = await screen.findByRole(
    'menu',
    { name: `Item ${name}` },
    { timeout: 5000 },
  )
  expect(other.hasAttribute('data-focused')).toBe(true)
  expect(selectedCount()).toBe(2)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(menu.isConnected).toBe(false))
  await expect.poll(() => document.activeElement).toBe(other)
  expect(selectedCount()).toBe(2)

  // On a selected tile it acts on the selection.
  await userEvent.click(tile(1), { button: 'right' })
  await screen.findByRole('menu', { name: '2 items' })
  expect(selectedCount()).toBe(2)
  await settled()
})

it('a right button click on a filmstrip cell opens its menu and moves nothing', async () => {
  const rendered = await renderLibrary()
  await userEvent.click(tile(1))
  await userEvent.keyboard('{Enter}')
  const detail = await screen.findByRole(
    'region',
    { name: 'Detail' },
    { timeout: 5000 },
  )
  await settled()
  const stage = itemIn(rendered)
  const strip = screen.getByRole('grid', { name: 'Filmstrip' })
  const other = await waitFor(() => {
    const cell = strip.querySelector<HTMLElement>(
      '[data-mm-film]:not([aria-current])',
    )
    if (!cell || cell.getAttribute('aria-label') === 'Loading') {
      throw new Error('no loaded filmstrip cell yet')
    }
    return cell
  })
  const id = other.dataset.mmFilm
  await userEvent.click(other, { button: 'right' })
  const menu = await screen.findByRole('menu', { name: /^Item / })
  // The stage's rows: no Open or Quick look.
  expect(
    within(menu).getByRole('menuitem', { name: /^Edit details/ }),
  ).toBeTruthy()
  expect(within(menu).queryByRole('menuitem', { name: /^Quick look/ })).toBe(
    null,
  )
  expect(itemIn(rendered)).toBe(stage)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(menu.isConnected).toBe(false))
  expect(detail.isConnected).toBe(true)
  expect(itemIn(rendered)).toBe(stage)
  expect(id).not.toBe(stage)
  await settled()
})
