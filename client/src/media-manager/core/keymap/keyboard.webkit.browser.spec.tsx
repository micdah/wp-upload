import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { input, mouseDrag, pointIn, tap } from '../../test/input'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../../test/renderLibrary'
import { settled } from '../../test/settle'

// The core flow's keyboard path in WebKit: a touch tablet with a hardware
// keyboard (taps), and a mouse. Shortcuts can stop working on an iPad
// without anything failing in Chromium, so this covers the WebKit side:
// focus after a tap or click, keys that land on <body>, detail's ←/→ after
// a tap on Next, and focus returning to the right tile after Esc.
//
// And the selection side: no text selection from a drag over the grid or
// rapid presses on Next, and a selection that a gesture sets without
// `selectstart` (what iPadOS's trackpad gestures do) is dropped again, with
// focus and keys intact. Whether Safari hands the keyboard to the page at
// all only shows on an iPad: see the selection guard in core/ui/noSelect.ts.

failOnReactWarnings()
afterEach(cleanupLibrary)

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function tile(index: number): HTMLElement {
  const found = tiles()[index]
  if (!found) throw new Error(`no tile ${index}`)
  return found
}

function idOf(index: number): string {
  return tile(index).dataset.mmTile ?? ''
}

function detail(): HTMLElement | null {
  return screen.queryByRole('region', { name: 'Detail' })
}

async function openDetail(): Promise<HTMLElement> {
  await userEvent.keyboard('{Enter}')
  const region = await screen.findByRole(
    'region',
    { name: 'Detail' },
    { timeout: 5000 },
  )
  await settled()
  return region
}

function nextButton(): HTMLElement {
  return within(detail() as HTMLElement).getByRole('button', {
    name: 'Next item',
  })
}

function app(): HTMLElement {
  return document.querySelector('[data-mm-app]') as HTMLElement
}

function focusedTile(): string | null {
  return (document.activeElement as HTMLElement | null)?.dataset.mmTile ?? null
}

function selectedTiles(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[data-mm-tile][aria-selected="true"]',
    ),
  ].map((element) => element.dataset.mmTile ?? '')
}

function selectionIsEmpty(): boolean {
  const selection = getSelection()
  return (
    !selection ||
    selection.rangeCount === 0 ||
    (selection.isCollapsed && selection.toString() === '')
  )
}

function itemIn(rendered: RenderedLibrary): string | null {
  return new URLSearchParams(rendered.search()).get('item')
}

/** F and I toggle the panels whatever has focus. */
async function expectPanelKeys(): Promise<void> {
  for (const [key, attribute] of [
    ['f', 'data-folders'],
    ['i', 'data-inspector'],
  ] as const) {
    const before = app().getAttribute(attribute)
    await userEvent.keyboard(key)
    await expect.poll(() => app().getAttribute(attribute)).not.toBe(before)
    await userEvent.keyboard(key)
    await expect.poll(() => app().getAttribute(attribute)).toBe(before)
  }
  await settled()
}

type Press = (target: HTMLElement) => Promise<void>

function defineKeyboardFlow(press: Press): void {
  it('keys work on a fresh page, before anything is pressed', async () => {
    await renderLibrary()
    expect(document.activeElement?.tagName).toBe('BODY')
    const [first, second] = [idOf(0), idOf(1)]
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focusedTile).toBe(first)
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focusedTile).toBe(second)
    // Arrows move the focus only.
    expect(selectedTiles()).toEqual([])
    await expectPanelKeys()
  })

  it('a press on a tile, then arrows, Enter, ←/→ in detail, Esc, F and I', async () => {
    const rendered = await renderLibrary()
    const ids = [idOf(1), idOf(2), idOf(3)]
    await press(tile(1))
    await expect.poll(focusedTile).toBe(ids[0])
    // A press focuses only; X selects.
    expect(tile(1).getAttribute('aria-selected')).toBe('false')
    await userEvent.keyboard('x')
    await expect.poll(() => tile(1).getAttribute('aria-selected')).toBe('true')

    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focusedTile).toBe(ids[1])
    expect(selectedTiles()).toEqual([ids[0]])
    await expectPanelKeys()

    const region = await openDetail()
    expect(itemIn(rendered)).toBe(ids[1])
    // Detail focuses itself, so ←/→ work at once.
    expect(region.contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[2])
    await userEvent.keyboard('{ArrowLeft}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[1])
    await expectPanelKeys()

    await userEvent.keyboard('{Escape}')
    await expect.poll(detail).toBeNull()
    await expect.poll(focusedTile).toBe(ids[1])
    // Leaving changed nothing: the selection is the pressed tile.
    expect(selectedTiles()).toEqual([ids[0]])
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focusedTile).toBe(ids[2])
    expect(selectedTiles()).toEqual([ids[0]])
    await settled()
  })

  it('a press on Next leaves ←/→ and Esc working', async () => {
    const rendered = await renderLibrary()
    const ids = [idOf(0), idOf(1), idOf(2)]
    await press(tile(0))
    await openDetail()
    await press(nextButton())
    await expect.poll(() => itemIn(rendered)).toBe(ids[1])
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[2])
    await userEvent.keyboard('{ArrowLeft}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[1])
    await userEvent.keyboard('{Escape}')
    await expect.poll(detail).toBeNull()
    await expect.poll(focusedTile).toBe(ids[1])
    await settled()
  })

  it('an arrow right after Esc moves on from the returned tile', async () => {
    const rendered = await renderLibrary()
    const ids = [idOf(0), idOf(1), idOf(2)]
    await press(tile(0))
    await openDetail()
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[1])
    // No waiting for the morph back: the arrow moves on from the returned
    // tile; arrows don't select, and neither does leaving.
    await userEvent.keyboard('{Escape}{ArrowRight}')
    await expect.poll(focusedTile).toBe(ids[2])
    // A late focus change would come as the morph finishes.
    await settled()
    expect(focusedTile()).toBe(ids[2])
    expect(selectedTiles()).toEqual([])
  })

  it('a selection a gesture sets over the grid is dropped; keys stay', async () => {
    await renderLibrary()
    const ids = [idOf(0), idOf(1)]
    await press(tile(0))
    await expect.poll(focusedTile).toBe(ids[0])
    // What a trackpad drag does on the iPad: WebKit sets the selection
    // itself, with no selectstart to cancel.
    const from = tile(0)
    const to = tile(3)
    getSelection()?.setBaseAndExtent(from, 0, to, to.childNodes.length)
    await expect.poll(selectionIsEmpty).toBe(true)
    expect(focusedTile()).toBe(ids[0])
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focusedTile).toBe(ids[1])
    await settled()
  })
}

describe('a touch tablet with a hardware keyboard', () => {
  defineKeyboardFlow((target) => tap(target))

  it('six rapid taps on Next step six times and select no text', async () => {
    const rendered = await renderLibrary()
    const ids = [0, 1, 2, 3, 4, 5, 6].map(idOf)
    await tap(tile(0))
    await openDetail()
    const at = pointIn(nextButton())
    await input(Array.from({ length: 6 }, () => ({ type: 'tap', ...at })))
    await expect.poll(() => itemIn(rendered)).toBe(ids[6])
    expect(selectionIsEmpty()).toBe(true)
    await userEvent.keyboard('{ArrowLeft}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[5])
    await settled()
  })
})

describe('a mouse', () => {
  defineKeyboardFlow((target) => userEvent.click(target))

  it('double- and triple-clicks on the chrome select no text', async () => {
    const rendered = await renderLibrary()
    const ids = [0, 1, 2, 3, 4, 5].map(idOf)
    await userEvent.click(tile(0))
    const region = await openDetail()
    // WebKit selects the word under a double-click unless the selection
    // guard cancels it (`user-select: none` would cut the iPad off from its
    // keyboard).
    await userEvent.dblClick(within(region).getByRole('heading'))
    expect(getSelection()?.toString() ?? '').toBe('')
    await userEvent.dblClick(nextButton())
    await userEvent.tripleClick(nextButton())
    await expect.poll(() => itemIn(rendered)).toBe(ids[5])
    expect(getSelection()?.toString() ?? '').toBe('')
    // And the keys still work afterwards.
    await userEvent.keyboard('{ArrowLeft}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[4])
    await settled()
  })

  it('a mouse drag across several tiles selects no text', async () => {
    await renderLibrary()
    const ids = [idOf(0), idOf(1), idOf(2)]
    const start = pointIn(tile(0))
    const end = pointIn(tile(3))
    await mouseDrag(start, { x: end.x, y: end.y + 40 }, 12)
    expect(selectionIsEmpty()).toBe(true)
    // A click and the keys still work as before.
    await userEvent.click(tile(1))
    await expect.poll(focusedTile).toBe(ids[1])
    await userEvent.keyboard('{ArrowRight}')
    await expect.poll(focusedTile).toBe(ids[2])
    expect(selectionIsEmpty()).toBe(true)
    await settled()
  })

  it('six rapid clicks on Next step six times and select no text', async () => {
    const rendered = await renderLibrary()
    const ids = [0, 1, 2, 3, 4, 5, 6].map(idOf)
    await userEvent.click(tile(0))
    await openDetail()
    const at = pointIn(nextButton())
    // Two bursts of three: the browser counts them as double and triple
    // clicks, which select a word unless something stops it.
    await input([
      { type: 'click', ...at, clickCount: 3 },
      { type: 'click', ...at, clickCount: 3 },
    ])
    await expect.poll(() => itemIn(rendered)).toBe(ids[6])
    expect(selectionIsEmpty()).toBe(true)
    await userEvent.keyboard('{ArrowLeft}')
    await expect.poll(() => itemIn(rendered)).toBe(ids[5])
    await settled()
  })
})
