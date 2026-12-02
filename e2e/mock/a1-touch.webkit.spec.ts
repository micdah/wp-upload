import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'

// Selecting without a keyboard (D75) on an iPad profile in WebKit, against
// the mock build like keyboard.webkit.spec.ts (and for the same reasons it
// accepts the proxy's certificate). A tap only focuses; the check circle
// shows on the focused tile (the stage cell in the filmstrip) and on all of
// them while anything is selected, and a tap on a showing circle toggles
// its item.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

/** Longer than a double tap, which opens detail (core/ui/taps.ts). */
const OPEN_TAP_GAP_MS = 400

function tiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

function selected(page: Page): Locator {
  return page.locator('[data-mm-tile][aria-selected="true"]')
}

async function openLibrary(page: Page): Promise<void> {
  await page.goto('./?view=library')
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  // A tile is labelled "Loading" until its chunk has hydrated.
  await expect(tiles(page).nth(2)).not.toHaveAttribute('aria-label', 'Loading')
}

test('the circle shows on the focused tile, then on all while selecting; a first tap only focuses', async ({
  page,
}) => {
  await openLibrary(page)
  expect(
    await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches),
    'the iPad profile has a coarse pointer',
  ).toBe(true)
  const [first, second, third] = [
    tiles(page).nth(0),
    tiles(page).nth(1),
    tiles(page).nth(2),
  ]
  const check = second.locator('[data-mm-check]')
  await expect(check).toHaveCSS('opacity', '0')
  expect(
    await check.evaluate((element) => getComputedStyle(element).userSelect),
  ).not.toBe('none')

  // The first tap on the circle's corner of an unfocused tile only focuses.
  await check.tap()
  await expect(second).toBeFocused()
  await expect(selected(page)).toHaveCount(0)
  await expect(check).toHaveCSS('opacity', '1')
  await expect(third.locator('[data-mm-check]')).toHaveCSS('opacity', '0')

  // The focused tile's circle selects it (a later tap: two quick ones open
  // detail); then every circle shows.
  await page.waitForTimeout(OPEN_TAP_GAP_MS)
  await check.tap()
  await expect(second).toHaveAttribute('aria-selected', 'true')
  await expect(third.locator('[data-mm-check]')).toHaveCSS('opacity', '1')
  await third.locator('[data-mm-check]').tap()
  await expect(selected(page)).toHaveCount(2)
  // A tap on a picture still only moves the focus.
  await first.tap()
  await expect(first).toBeFocused()
  await expect(selected(page)).toHaveCount(2)
  await check.tap()
  await third.locator('[data-mm-check]').tap()
  await expect(selected(page)).toHaveCount(0)
  // Nothing selected: back to the focused tile only (the last toggled).
  await expect(third).toBeFocused()
  await expect(first.locator('[data-mm-check]')).toHaveCSS('opacity', '0')
  await expect(third.locator('[data-mm-check]')).toHaveCSS('opacity', '1')
  await expect(page.getByRole('region', { name: 'Detail' })).toHaveCount(0)
})

test('in the filmstrip a tap steps without selecting; the circles follow the grid’s rule', async ({
  page,
}) => {
  await openLibrary(page)
  // A tap focuses; Enter (the iPad's keyboard) opens detail.
  await tiles(page).nth(1).tap()
  await page.keyboard.press('Enter')
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail).toBeVisible()
  const strip = page.getByRole('grid', { name: 'Filmstrip' })
  // Fixed by id: a locator relative to aria-current would move with a step.
  const cellAfter = async (cell: Locator) => {
    const id = await cell
      .locator('xpath=following-sibling::*[1]')
      .getAttribute('data-mm-film')
    return { id, cell: strip.locator(`[data-mm-film="${id}"]`) }
  }
  const { id: nextId, cell: next } = await cellAfter(
    strip.locator('[aria-current="true"]'),
  )
  // WebKit aims this tap's click at the cell's check circle (touch
  // adjustment); the press shows the picture was tapped (pressTarget.ts).
  await next.tap()
  await expect
    .poll(() => new URL(page.url()).searchParams.get('item'))
    .toBe(nextId)
  await expect(strip.locator('[aria-selected="true"]')).toHaveCount(0)

  const { cell: other } = await cellAfter(next)
  const check = other.locator('[data-mm-film-check]')
  // The stage cell's circle shows; the others don't until something is
  // selected.
  await expect(check).toHaveCSS('opacity', '0')
  await next.locator('[data-mm-film-check]').tap()
  await expect(next).toHaveAttribute('aria-selected', 'true')
  await expect(check).toHaveCSS('opacity', '1')
  await check.tap()
  await expect(other).toHaveAttribute('aria-selected', 'true')
  expect(new URL(page.url()).searchParams.get('item')).toBe(nextId)
})

test('a tap on the selection bar’s ✕ clears the selection; its other buttons take taps', async ({
  page,
}) => {
  await openLibrary(page)
  const [first, second] = [tiles(page).nth(0), tiles(page).nth(1)]
  const selectBoth = async () => {
    await first.tap()
    // Two quick taps on one tile open detail.
    await page.waitForTimeout(OPEN_TAP_GAP_MS)
    await first.locator('[data-mm-check]').tap()
    await second.locator('[data-mm-check]').tap()
    await expect(selected(page)).toHaveCount(2)
  }
  const bar = page.getByRole('group', { name: 'Selection' })

  await selectBoth()
  await bar.getByRole('button', { name: 'Clear selection' }).tap()
  await expect(selected(page)).toHaveCount(0)
  await expect(bar).toBeHidden()

  // Another bar button: Move to folder opens its dialog on a tap.
  await selectBoth()
  await bar.getByRole('button', { name: 'Move to folder' }).tap()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(selected(page)).toHaveCount(2)

  await bar.getByRole('button', { name: 'Clear selection' }).tap()
  await expect(selected(page)).toHaveCount(0)
})

test('the page never overscrolls; at Fit a vertical scroll over the stage is cancelled', async ({
  page,
}) => {
  await openLibrary(page)
  const pageState = () =>
    page.evaluate(() => {
      const root = document.documentElement
      return {
        overscroll: getComputedStyle(root).overscrollBehaviorY,
        overflows: root.scrollHeight > root.clientHeight,
      }
    })
  expect(await pageState()).toEqual({ overscroll: 'none', overflows: false })
  expect(
    await page
      .locator('[data-mm-grid-scroll]')
      .evaluate((element) => getComputedStyle(element).overscrollBehaviorY),
  ).toBe('contain')
  await tiles(page).nth(1).tap()
  await page.keyboard.press('Enter')
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail).toBeVisible()
  expect(await pageState()).toEqual({ overscroll: 'none', overflows: false })
  const stage = page.locator('[data-mm-stage]')
  const box = await stage.boundingBox()
  // Mobile WebKit has no mouse wheel in Playwright: a trackpad's scroll is
  // dispatched as the wheel events iPadOS sends.
  const prevented = await stage.evaluate(
    (element, at) =>
      [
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
        element.dispatchEvent(event)
        return event.defaultPrevented
      }),
    {
      x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    },
  )
  // Vertical ones are cancelled; a horizontal one is left for swipe back.
  expect(prevented).toEqual([true, true, false])
})
