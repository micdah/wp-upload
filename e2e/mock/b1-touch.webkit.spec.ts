import { devices, type Locator, type Page } from '@playwright/test'
import {
  boxOf,
  canvas,
  centreOf,
  cropBox,
  dims,
  handle,
  rail,
  saveButton,
  tile,
  tiles,
  waitForStableBox,
} from '../support/b1.ts'
import { expect, test } from '../support/fixtures.ts'

// The image editor's crop box by touch on an iPad profile in WebKit, against
// the mock build (and, like keyboard.webkit.spec.ts, accepting the proxy's
// certificate): opened by taps, the box and a handle dragged with touch
// pointers, and neither text selection nor a page scroll left behind.
//
// Playwright's touchscreen only taps, and WebKit has no CDP for touch
// moves, so the drags are pointer events of a finger's shape
// (pointerType 'touch') dispatched on the crop box; they drive the canvas's
// own handlers. Whether iPadOS would pan instead is down to touch-action,
// which is checked on the box and its handles. A drag with Playwright's
// mouse (trusted input) checks that the browser's own selection stays
// empty.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

const PORTRAIT = 1003

async function openByTouch(page: Page): Promise<void> {
  await page.goto('./?view=library&q=portrait-cornelia')
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  await expect(tile(page, PORTRAIT)).not.toHaveAttribute(
    'aria-label',
    'Loading',
  )
  // A tap only focuses (D75); the rail's Edit image opens the canvas.
  await tile(page, PORTRAIT).tap()
  await expect(tile(page, PORTRAIT)).toBeFocused()
  await rail(page).getByRole('button', { name: 'Edit image' }).tap()
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 })
  await expect(dims(page)).toHaveText('1572 × 1179')
  await waitForStableBox(cropBox(page))
}

/**
 * A one-finger drag from `from` by `by`, as touch pointer events on
 * `target` (they bubble to the crop box's handlers). Pointer id 1 is the
 * one WebKit always knows, so the canvas's setPointerCapture() accepts it.
 * Returns whether pointerdown came back cancelled (the canvas took it).
 */
function touchDrag(
  target: Locator,
  from: { x: number; y: number },
  by: { x: number; y: number },
): Promise<boolean> {
  return target.evaluate(
    (element, { from, by }) => {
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
        element.dispatchEvent(event)
        return event.defaultPrevented
      }
      const frame = () =>
        new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
      const run = async () => {
        const taken = send('pointerdown', from.x, from.y)
        for (let step = 1; step <= 6; step += 1) {
          send(
            'pointermove',
            from.x + (by.x * step) / 6,
            from.y + (by.y * step) / 6,
          )
          await frame()
        }
        send('pointerup', from.x + by.x, from.y + by.y)
        await frame()
        return taken
      }
      return run()
    },
    { from, by },
  )
}

/** Nothing selected and nothing scrolled. */
async function expectNoSelectionOrScroll(page: Page): Promise<void> {
  const state = await page.evaluate(() => ({
    selection: getSelection()?.toString() ?? '',
    scrollTop: document.scrollingElement?.scrollTop ?? 0,
    scrollY: window.scrollY,
    scrollX: window.scrollX,
  }))
  expect(state).toEqual({
    selection: '',
    scrollTop: 0,
    scrollY: 0,
    scrollX: 0,
  })
}

test('opened by taps, the crop box and a handle follow a finger; no selection, no scroll', async ({
  page,
}) => {
  await openByTouch(page)
  // What keeps iPadOS from panning the page under the finger.
  for (const target of [cropBox(page), handle(page, 'se')]) {
    expect(
      await target.evaluate((element) => getComputedStyle(element).touchAction),
    ).toBe('none')
  }

  // The bottom-right handle, up and left.
  const before = await boxOf(cropBox(page))
  const taken = await touchDrag(
    handle(page, 'se'),
    await centreOf(handle(page, 'se')),
    { x: -150, y: -90 },
  )
  expect(taken, 'pointerdown cancelled by the canvas').toBe(true)
  await waitForStableBox(cropBox(page))
  const resized = await boxOf(cropBox(page))
  expect(resized.width).toBeLessThan(before.width - 100)
  expect(resized.height).toBeLessThan(before.height - 50)
  expect(resized.x).toBeCloseTo(before.x, 0)
  expect(resized.y).toBeCloseTo(before.y, 0)
  await expect(dims(page)).toHaveText(/^1572 × 1179 → \d+ × \d+$/)
  await expect(saveButton(page)).toBeEnabled()
  await expectNoSelectionOrScroll(page)

  // The box itself, right and down.
  await touchDrag(cropBox(page), await centreOf(cropBox(page)), {
    x: 80,
    y: 40,
  })
  await waitForStableBox(cropBox(page))
  const moved = await boxOf(cropBox(page))
  expect(moved.x).toBeGreaterThan(resized.x + 40)
  expect(moved.y).toBeGreaterThan(resized.y + 20)
  expect(moved.width).toBeCloseTo(resized.width, 0)
  await expectNoSelectionOrScroll(page)

  // The canvas's Undo steps back through both drags.
  const undo = canvas(page).getByRole('button', { name: 'Undo' })
  await undo.tap()
  await undo.tap()
  await expect(dims(page)).toHaveText('1572 × 1179')
  await expect(saveButton(page)).toBeDisabled()
  await expectNoSelectionOrScroll(page)
})

test('a pointer drag across the canvas’s text selects nothing (trusted input)', async ({
  page,
}) => {
  await openByTouch(page)
  const box = await boxOf(cropBox(page))
  // From the handle, over the help text below the stage and back.
  const start = await centreOf(handle(page, 'se'))
  const help = await boxOf(canvas(page).getByText(/^Drag the corners/))
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(help.x + help.width / 2, help.y + help.height / 2, {
    steps: 6,
  })
  await page.mouse.move(start.x - 120, start.y - 80, { steps: 6 })
  await page.mouse.up()
  await waitForStableBox(cropBox(page))
  expect((await boxOf(cropBox(page))).width).toBeLessThan(box.width - 80)
  await expectNoSelectionOrScroll(page)
})
