import type { Locator, Page } from '@playwright/test'
import { animationsFinished } from '../support/animations.ts'
import { expect, test } from '../support/fixtures.ts'
import { appSettled, openLibrary } from '../support/settled.ts'

// A trackpad pinch in Chromium (also Edge, and Chrome on a Mac): the browser
// sends wheel events with ctrlKey, here as real input. The stage cancels
// them and zooms continuously around the pointer. And the
// mock's `?mock-gesturelog` diagnostic shows what arrived.

function detailOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Detail' })
}

function zoomButton(page: Page): Locator {
  return detailOf(page).getByRole('button', { name: /^Zoom/ })
}

/** Detail on the first image, at Fit, its layout final (the stage's size). */
async function openImage(page: Page, query = ''): Promise<Locator> {
  await openLibrary(page, `type=image${query}`)
  await page.getByRole('gridcell').first().dblclick()
  const media = detailOf(page).locator('[data-mm-stage-media]')
  await expect(media).toBeVisible()
  await expect(zoomButton(page)).toContainText('Fit')
  await animationsFinished(page)
  await appSettled(page)
  return media
}

/** A trackpad pinch: Ctrl held, many small wheel deltas at the pointer. */
async function pinch(
  page: Page,
  at: { x: number; y: number },
  deltaY: number,
  events: number,
): Promise<void> {
  await page.mouse.move(at.x, at.y)
  await page.keyboard.down('Control')
  for (let step = 0; step < events; step += 1) {
    await page.mouse.wheel(0, deltaY)
  }
  await page.keyboard.up('Control')
}

test('ctrl+wheel zooms the stage continuously around the pointer, not the page', async ({
  page,
}) => {
  const media = await openImage(page)
  const box = await media.boundingBox()
  expect(box).not.toBeNull()
  const fitWidth = box?.width ?? 0
  const at = {
    x: (box?.x ?? 0) + fitWidth * 0.7,
    y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
  }
  // 30 px of pinch: e^0.3 ≈ 1.35×; a pinch this small must not settle back
  // on Fit.
  await pinch(page, at, -10, 3)
  await expect(zoomButton(page)).not.toContainText('Fit')
  // Within 5 % (a pinch that ends near 50, 100 or 200 % snaps to it).
  await expect
    .poll(async () => ((await media.boundingBox())?.width ?? 0) / fitWidth)
    .toBeGreaterThan(Math.exp(0.3) / 1.06)
  expect(((await media.boundingBox())?.width ?? 0) / fitWidth).toBeLessThan(
    Math.exp(0.3) * 1.06,
  )
  // The point under the pointer stayed there.
  const after = await media.boundingBox()
  expect((at.x - (after?.x ?? 0)) / (after?.width ?? 1)).toBeCloseTo(0.7, 1)
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)

  // Pinching in past Fit goes back to Fit.
  await pinch(page, at, 25, 6)
  await expect(zoomButton(page)).toContainText('Fit')
})

test('Cmd+wheel (Cmd and a two-finger scroll) zooms like ctrl+wheel; a double-click toggles 100 %', async ({
  page,
}) => {
  const media = await openImage(page)
  const box = await media.boundingBox()
  const fitWidth = box?.width ?? 0
  const at = {
    x: (box?.x ?? 0) + fitWidth * 0.3,
    y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
  }
  await page.mouse.move(at.x, at.y)
  await page.keyboard.down('Meta')
  for (let step = 0; step < 3; step += 1) {
    await page.mouse.wheel(0, -10)
  }
  await page.keyboard.up('Meta')
  await expect(zoomButton(page)).not.toContainText('Fit')
  await expect
    .poll(async () => ((await media.boundingBox())?.width ?? 0) / fitWidth)
    .toBeGreaterThan(Math.exp(0.3) / 1.06)
  const zoomed = await media.boundingBox()
  expect((at.x - (zoomed?.x ?? 0)) / (zoomed?.width ?? 1)).toBeCloseTo(0.3, 1)

  // A double-click goes back to Fit, and another one to 100 % around it.
  await page.mouse.dblclick(at.x, at.y)
  await expect(zoomButton(page)).toContainText('Fit')
  const fitted = await media.boundingBox()
  const point = {
    x: (fitted?.x ?? 0) + (fitted?.width ?? 0) * 0.6,
    y: (fitted?.y ?? 0) + (fitted?.height ?? 0) / 2,
  }
  await page.mouse.dblclick(point.x, point.y)
  await expect(zoomButton(page)).toContainText('100 %')
  const after = await media.boundingBox()
  expect((point.x - (after?.x ?? 0)) / (after?.width ?? 1)).toBeCloseTo(0.6, 1)
})

test('the page never overscrolls; in detail a plain wheel pans a zoomed picture natively', async ({
  page,
}) => {
  const media = await openImage(page)
  const pageState = () =>
    page.evaluate(() => {
      const root = document.documentElement
      return {
        overscroll: getComputedStyle(root).overscrollBehaviorY,
        bodyOverscroll: getComputedStyle(document.body).overscrollBehaviorY,
        // A real guard: the document has nothing to scroll.
        overflows: root.scrollHeight > root.clientHeight,
      }
    })
  expect(await pageState()).toEqual({
    overscroll: 'none',
    bodyOverscroll: 'none',
    overflows: false,
  })
  // Zoomed: the wheel pans the picture, with the browser's own scroll.
  await page.keyboard.press('z')
  await expect(zoomButton(page)).toContainText('100 %')
  const stage = page.locator('[data-mm-stage]')
  const box = await media.boundingBox()
  await page.mouse.move(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  )
  const before = await stage.evaluate((element) => element.scrollTop)
  await page.mouse.wheel(0, 120)
  await expect
    .poll(() => stage.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(before)
  // Back in the grid the page still never overscrolls.
  await page.keyboard.press('Escape')
  await expect(detailOf(page)).toBeHidden()
  expect(await pageState()).toEqual({
    overscroll: 'none',
    bodyOverscroll: 'none',
    overflows: false,
  })
})

test('?mock-gesturelog lists the pinch’s events over the stage', async ({
  page,
}) => {
  const media = await openImage(page, '&mock-gesturelog')
  const log = page.locator('#wpu-mock-gesture-log')
  await expect(log).toContainText('page zoom 1')
  const box = await media.boundingBox()
  await pinch(
    page,
    {
      x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    },
    -10,
    3,
  )
  await expect(log).toContainText(
    /wheel deltaY=-10 mode=0 ctrl=y .*→ cancelled ×3/,
  )
  // The dblclick that opened detail is listed as a click.
  await expect(log).toContainText('click →')
  // A pan of the zoomed picture: frame times, and the stage's own scrolls.
  // From wherever the pinch settled, step up to 200 %.
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('+')
  await expect(zoomButton(page)).toContainText('200 %')
  for (let step = 0; step < 6; step += 1) {
    await page.mouse.wheel(0, 40)
  }
  await expect(log).toContainText(/frames \(main thread\): \d+ at/)
  await expect(log).toContainText(/stage scrolls: \d+, typical gap/)
})

test('without ?mock-gesturelog there is no log', async ({ page }) => {
  await openImage(page)
  await expect(page.locator('#wpu-mock-gesture-log')).toHaveCount(0)
})
