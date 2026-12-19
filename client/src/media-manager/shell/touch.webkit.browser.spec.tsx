import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { coreStore } from '../core/state'
import { failOnReactWarnings } from '../test/consoleErrors'
import { mouseDrag, pointIn, tap, tapAt } from '../test/input'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../test/renderLibrary'
import { finishAnimations, settled } from '../test/settle'
import { pastDoubleTap } from '../test/taps'

// Responsive layouts on touch screens in WebKit: a tablet in portrait
// (834×1194, the narrow layout) and a phone. Taps on the toolbar, drawer,
// sheet and selection bar; the sheet's handle; the page never scrolls.
//
// Playwright's WebKit has no touch moves, so the handle's drag is a mouse
// drag here (its pointer events are the same code path); a real finger
// drag is only checked by hand on an iPad.

failOnReactWarnings()
afterEach(async () => {
  cleanupLibrary()
  act(() => {
    coreStore.setState({
      compactInspectorOpen: false,
      compactFoldersOpen: false,
      // The inspector's tab outlives the app.
      panels: { ...coreStore.getState().panels, inspectorTab: 'info' },
    })
  })
  await page.viewport(1194, 834)
})

function app(): HTMLElement {
  return document.querySelector('[data-mm-app]') as HTMLElement
}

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

function check(cell: HTMLElement): HTMLElement {
  return cell.querySelector('[data-mm-check]') as HTMLElement
}

function selectedCount(): number {
  return document.querySelectorAll('[data-mm-tile][aria-selected="true"]')
    .length
}

function inspector(): HTMLElement {
  return document.querySelector('aside[aria-label="Inspector"]') as HTMLElement
}

async function renderAt(
  width: number,
  height: number,
  viewport: string,
): Promise<RenderedLibrary> {
  await page.viewport(width, height)
  const rendered = await renderLibrary()
  await expect.poll(() => app().getAttribute('data-viewport')).toBe(viewport)
  return rendered
}

/** Neither a script nor a gesture can scroll the document. */
function expectNoPageScroll(): void {
  window.scrollTo(0, 500)
  const y = window.scrollY
  window.scrollTo(0, 0)
  expect([
    document.documentElement.scrollHeight - window.innerHeight,
    y,
  ]).toEqual([0, 0])
}

/** Two items selected by taps on their circles (a first tap only focuses). */
async function selectTwoByTap(): Promise<HTMLElement> {
  await tap(check(tile(0)))
  await pastDoubleTap()
  await tap(check(tile(0)))
  await expect.poll(() => tile(0).getAttribute('aria-selected')).toBe('true')
  await tap(check(tile(1)))
  await expect.poll(selectedCount).toBe(2)
  return screen.findByRole('group', { name: 'Selection' })
}

describe('a tablet in portrait', () => {
  it('taps: a tile focuses; Folders opens the drawer and a folder closes it', async () => {
    const rendered = await renderAt(834, 1194, 'narrow')
    await tap(tile(1))
    await expect.poll(() => document.activeElement).toBe(tile(1))
    expect(selectedCount()).toBe(0)

    await tap(screen.getByRole('button', { name: 'Folders' }))
    await expect.poll(() => app().getAttribute('data-folders')).toBe('open')
    const drawer = screen.getByRole('complementary', { name: 'Folders' })
    const uncategorized = await within(drawer).findByRole(
      'treeitem',
      { name: /^Uncategorized/ },
      { timeout: 5000 },
    )
    await settled()
    await tap(uncategorized)
    await expect.poll(() => app().getAttribute('data-folders')).toBe('closed')
    await expect
      .poll(() => new URLSearchParams(rendered.search()).get('folder'))
      .toBe('0')
    await settled()
    expectNoPageScroll()
  })

  it('taps: search expands over the toolbar; the inspector sheet closes on its scrim', async () => {
    await renderAt(834, 1194, 'narrow')
    await tap(screen.getByRole('button', { name: 'Search' }))
    const field = screen.getByRole('searchbox', { name: 'Search media' })
    await expect.poll(() => document.activeElement).toBe(field)
    await tap(screen.getByRole('button', { name: 'Close search' }))
    await waitFor(() => expect(field.checkVisibility()).toBe(false))

    await tap(screen.getByRole('button', { name: 'Inspector' }))
    await expect.poll(() => app().getAttribute('data-inspector')).toBe('open')
    await finishAnimations()
    // The scrim, left of the sheet.
    await tapAt({ x: 100, y: 600 })
    await expect.poll(() => app().getAttribute('data-inspector')).toBe('closed')
    await settled()
    expectNoPageScroll()
  })

  it('the selection bar’s ✕ clears by tap', async () => {
    await renderAt(834, 1194, 'narrow')
    const bar = await selectTwoByTap()
    await tap(within(bar).getByRole('button', { name: 'Clear selection' }))
    await expect.poll(selectedCount).toBe(0)
    await waitFor(() => expect(bar.checkVisibility()).toBe(false))
    await settled()
  })
})

describe('a phone', () => {
  async function showInfo(): Promise<HTMLElement> {
    await tap(screen.getByRole('button', { name: 'More' }))
    const item = await screen.findByRole(
      'menuitem',
      { name: 'Show info' },
      { timeout: 5000 },
    )
    await settled()
    await tap(item)
    await expect.poll(() => app().getAttribute('data-inspector')).toBe('open')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await settled()
    return within(inspector()).findByRole('button', { name: 'Hide info' })
  }

  it('taps: More, Show info, the sheet’s tabs and its handle', async () => {
    await renderAt(390, 664, 'phone')
    await tap(tile(1))
    const handle = await showInfo()
    const tabs = within(inspector()).getByRole('navigation', {
      name: 'Inspector panels',
    })
    const usage = within(tabs).getByRole('button', { name: /^Usage/ })
    await tap(usage)
    await expect.poll(() => usage.getAttribute('aria-pressed')).toBe('true')
    expect(getComputedStyle(handle).touchAction).toBe('none')
    expect(getComputedStyle(handle).userSelect).not.toBe('none')
    await tap(handle)
    await expect.poll(() => app().getAttribute('data-inspector')).toBe('closed')
    await settled()
    expectNoPageScroll()
  })

  it('the sheet’s handle: a short drag snaps back, a long one closes', async () => {
    await renderAt(390, 664, 'phone')
    const handle = await showInfo()
    // Once it has slid up.
    await finishAnimations()
    const from = pointIn(handle)
    // Shorter than a flick needs, however fast the moves come.
    await mouseDrag(from, { x: from.x, y: from.y + 20 })
    await finishAnimations()
    expect(app().getAttribute('data-inspector')).toBe('open')
    await mouseDrag(from, { x: from.x, y: from.y + 300 })
    await expect.poll(() => app().getAttribute('data-inspector')).toBe('closed')
    await settled()
  })

  it('the selection bar: icon buttons, and ✕ clears by tap', async () => {
    await renderAt(390, 664, 'phone')
    const bar = await selectTwoByTap()
    // The Delete menu button is a .barAction like the rest.
    for (const name of ['Edit details', 'Download', 'Delete']) {
      const width = within(bar)
        .getByRole('button', { name })
        .getBoundingClientRect().width
      expect(width, name).toBeLessThanOrEqual(36)
    }
    await tap(within(bar).getByRole('button', { name: 'Clear selection' }))
    await expect.poll(selectedCount).toBe(0)
    await settled()
    expectNoPageScroll()
  })
})
