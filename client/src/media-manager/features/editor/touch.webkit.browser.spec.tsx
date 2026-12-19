import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { clearEditorFaults } from '../../mocks/handlers/editor'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { input, type Point, pointIn, tap } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { afterFrames, finishAnimations, settled } from '../../test/settle'

// The image editor's crop box by touch on a touch tablet in WebKit: opened
// by taps, the box and a handle dragged with touch pointers, and neither
// text selection nor a page scroll left behind.
//
// Playwright's touchscreen only taps, and WebKit has no touch moves, so the
// drags are pointer events of a finger's shape (pointerType 'touch')
// dispatched on the crop box; they drive the canvas's own handlers. Whether
// iPadOS would pan instead is down to touch-action, which is checked on the
// box and its handles. A drag with the real mouse checks that the browser's
// own selection stays empty.

failOnReactWarnings()
afterEach(() => {
  clearEditorFaults()
  cleanupLibrary()
  // The inspector's tab outlives the app: Edit image would close the canvas.
  coreStore.setState({
    panels: { ...coreStore.getState().panels, inspectorTab: 'info' },
  })
})

const PORTRAIT = 1003

function canvas(): HTMLElement {
  return screen.getByRole('region', { name: /^Editing / })
}

function cropBox(): HTMLElement {
  return within(canvas()).getByRole('group', { name: /^Crop area/ })
}

function handle(which: string): HTMLElement {
  return cropBox().querySelector(`[data-handle="${which}"]`) as HTMLElement
}

function dims(): string {
  return screen.getByTestId('editor-dims').textContent ?? ''
}

function saveButton(): HTMLButtonElement {
  return screen.getByTestId('editor-save') as HTMLButtonElement
}

function boxOf(element: Element): DOMRect {
  return element.getBoundingClientRect()
}

/**
 * The crop box has come to rest: its transitions (and the layout's, which
 * a change can start a frame later) played out, and two reads agree.
 */
async function cropBoxSettled(): Promise<void> {
  const key = () => {
    const box = boxOf(cropBox())
    return [box.x, box.y, box.width, box.height].join(',')
  }
  let last = ''
  for (let attempt = 0; attempt < 60; attempt++) {
    await finishAnimations()
    const now = key()
    if (now === last) {
      return
    }
    last = now
  }
  throw new Error(`the crop box kept moving: ${last}`)
}

async function openByTouch(): Promise<void> {
  await renderLibrary({ search: '?q=portrait-cornelia' })
  const tile = document.querySelector(
    `[data-mm-tile="${PORTRAIT}"]`,
  ) as HTMLElement
  // A tap only focuses; the rail's Edit image opens the canvas.
  await tap(tile)
  await expect.poll(() => document.activeElement).toBe(tile)
  const rail = screen.getByRole('navigation', { name: 'Inspector panels' })
  await tap(within(rail).getByRole('button', { name: 'Edit image' }))
  await screen.findByRole('region', { name: /^Editing / }, { timeout: 10_000 })
  await waitFor(() => expect(dims()).toBe('1572 × 1179'))
  await cropBoxSettled()
  await settled()
}

/**
 * A one-finger drag from `from` by `by`, as touch pointer events on
 * `target` (they bubble to the crop box's handlers). Pointer id 1 is the
 * one WebKit always knows, so the canvas's setPointerCapture() accepts it.
 * Returns whether pointerdown came back cancelled (the canvas took it).
 */
async function touchDrag(
  target: HTMLElement,
  from: Point,
  by: Point,
): Promise<boolean> {
  const send = (type: string, x: number, y: number) => {
    const event = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      clientX: x,
      clientY: y,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1,
      width: 20,
      height: 20,
      pressure: type === 'pointerup' ? 0 : 0.5,
    })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  const taken = send('pointerdown', from.x, from.y)
  for (let step = 1; step <= 6; step += 1) {
    send('pointermove', from.x + (by.x * step) / 6, from.y + (by.y * step) / 6)
    await afterFrames(1)
  }
  send('pointerup', from.x + by.x, from.y + by.y)
  await afterFrames(1)
  return taken
}

/** Nothing selected and nothing scrolled. */
function expectNoSelectionOrScroll(): void {
  expect({
    selection: getSelection()?.toString() ?? '',
    scrollTop: document.scrollingElement?.scrollTop ?? 0,
    scrollY: window.scrollY,
    scrollX: window.scrollX,
  }).toEqual({ selection: '', scrollTop: 0, scrollY: 0, scrollX: 0 })
}

it('opened by taps, the crop box and a handle follow a finger; no selection, no scroll', async () => {
  await openByTouch()
  // What keeps iPadOS from panning the page under the finger.
  for (const target of [cropBox(), handle('se')]) {
    expect(getComputedStyle(target).touchAction).toBe('none')
  }

  // The bottom-right handle, up and left.
  const before = boxOf(cropBox())
  const taken = await touchDrag(handle('se'), pointIn(handle('se')), {
    x: -150,
    y: -90,
  })
  expect(taken, 'pointerdown cancelled by the canvas').toBe(true)
  await cropBoxSettled()
  const resized = boxOf(cropBox())
  expect(resized.width).toBeLessThan(before.width - 100)
  expect(resized.height).toBeLessThan(before.height - 50)
  expect(resized.x).toBeCloseTo(before.x, 0)
  expect(resized.y).toBeCloseTo(before.y, 0)
  expect(dims()).toMatch(/^1572 × 1179 → \d+ × \d+$/)
  expect(saveButton().disabled).toBe(false)
  expectNoSelectionOrScroll()

  // The box itself, right and down.
  await touchDrag(cropBox(), pointIn(cropBox()), { x: 80, y: 40 })
  await cropBoxSettled()
  const moved = boxOf(cropBox())
  expect(moved.x).toBeGreaterThan(resized.x + 40)
  expect(moved.y).toBeGreaterThan(resized.y + 20)
  expect(moved.width).toBeCloseTo(resized.width, 0)
  expectNoSelectionOrScroll()

  // The canvas's Undo steps back through both drags.
  const undo = within(canvas()).getByRole('button', { name: 'Undo' })
  await tap(undo)
  await tap(undo)
  await waitFor(() => expect(dims()).toBe('1572 × 1179'))
  expect(saveButton().disabled).toBe(true)
  expectNoSelectionOrScroll()
  await settled()
})

it('a pointer drag across the canvas’s text selects nothing (trusted input)', async () => {
  await openByTouch()
  const box = boxOf(cropBox())
  // From the handle, over the help text below the stage and back.
  const start = pointIn(handle('se'))
  const help = pointIn(within(canvas()).getByText(/^Drag the corners/))
  await input([
    { type: 'move', ...start },
    { type: 'down' },
    { type: 'move', ...help, steps: 6 },
    { type: 'move', x: start.x - 120, y: start.y - 80, steps: 6 },
    { type: 'up' },
  ])
  await cropBoxSettled()
  expect(boxOf(cropBox()).width).toBeLessThan(box.width - 80)
  expectNoSelectionOrScroll()
  await settled()
})
