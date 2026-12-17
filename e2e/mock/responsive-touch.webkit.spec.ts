import { devices, type Locator, type Page } from '@playwright/test'
import { animationsFinished } from '../support/animations.ts'
import { expect, test } from '../support/fixtures.ts'

// Responsive layouts on touch screens in WebKit, against the mock build like
// grid-touch.webkit.spec.ts (and for the same reasons it accepts the proxy's
// certificate): an iPad Pro 11 in portrait (834×1194, the tablet
// layout) and an iPhone (the phone layout). Taps on the toolbar, drawer,
// sheet and selection bar; the sheet's handle; the page never scrolls.
//
// Playwright's WebKit has no touch moves (no CDP), so the handle's drag is a
// mouse drag here (its pointer events are the same code path); a real
// finger drag is only checked by hand on an iPad.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const LIBRARY = './'
/** Longer than a double tap, which opens detail (core/ui/taps.ts). */
const OPEN_TAP_GAP_MS = 400

function app(page: Page): Locator {
  return page.locator('[data-mm-app]')
}

function tiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

function selected(page: Page): Locator {
  return page.locator('[data-mm-tile][aria-selected="true"]')
}

async function openLibrary(page: Page): Promise<void> {
  await page.goto(LIBRARY)
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  await expect(tiles(page).nth(2)).not.toHaveAttribute('aria-label', 'Loading')
}

/** Neither a script nor a gesture can scroll the document. */
async function expectNoPageScroll(page: Page): Promise<void> {
  const scrolled = await page.evaluate(() => {
    window.scrollTo(0, 500)
    const y = window.scrollY
    window.scrollTo(0, 0)
    return [document.documentElement.scrollHeight - window.innerHeight, y]
  })
  expect(scrolled).toEqual([0, 0])
}

/** Two items selected by taps on their circles (a first tap only focuses). */
async function selectTwoByTap(page: Page): Promise<void> {
  const [first, second] = [tiles(page).nth(0), tiles(page).nth(1)]
  await first.locator('[data-mm-check]').tap()
  await page.waitForTimeout(OPEN_TAP_GAP_MS)
  await first.locator('[data-mm-check]').tap()
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await second.locator('[data-mm-check]').tap()
  await expect(selected(page)).toHaveCount(2)
}

test.describe('iPad Pro 11, portrait', () => {
  const { defaultBrowserType: _ignored, ...iPad } = devices['iPad Pro 11']
  test.use(iPad)

  test('taps: a tile focuses; Folders opens the drawer and a folder closes it', async ({
    page,
  }) => {
    await openLibrary(page)
    await expect(app(page)).toHaveAttribute('data-viewport', 'narrow')
    await tiles(page).nth(1).tap()
    await expect(tiles(page).nth(1)).toBeFocused()
    await expect(selected(page)).toHaveCount(0)

    await page.getByRole('button', { name: 'Folders', exact: true }).tap()
    await expect(app(page)).toHaveAttribute('data-folders', 'open')
    const drawer = page.getByRole('complementary', { name: 'Folders' })
    await drawer.getByRole('treeitem', { name: /^Uncategorized/ }).tap()
    await expect(app(page)).toHaveAttribute('data-folders', 'closed')
    await expect
      .poll(() => new URL(page.url()).searchParams.get('folder'))
      .toBe('0')
    await expectNoPageScroll(page)
  })

  test('taps: search expands over the toolbar; the inspector sheet closes on its scrim', async ({
    page,
  }) => {
    await openLibrary(page)
    await page.getByRole('button', { name: 'Search', exact: true }).tap()
    const input = page.getByRole('searchbox', { name: 'Search media' })
    await expect(input).toBeFocused()
    await page.getByRole('button', { name: 'Close search' }).tap()
    await expect(input).toBeHidden()

    await page.getByRole('button', { name: 'Inspector' }).tap()
    await expect(app(page)).toHaveAttribute('data-inspector', 'open')
    // The scrim, left of the sheet.
    await page.touchscreen.tap(100, 600)
    await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
    await expectNoPageScroll(page)
  })

  test('the selection bar’s ✕ clears by tap', async ({ page }) => {
    await openLibrary(page)
    await selectTwoByTap(page)
    const bar = page.getByRole('group', { name: 'Selection' })
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Clear selection' }).tap()
    await expect(selected(page)).toHaveCount(0)
    await expect(bar).toBeHidden()
  })
})

test.describe('iPhone', () => {
  const { defaultBrowserType: _ignored, ...iPhone } = devices['iPhone 14']
  test.use(iPhone)

  test('taps: More, Show info, the sheet’s tabs and its handle', async ({
    page,
  }) => {
    await openLibrary(page)
    await expect(app(page)).toHaveAttribute('data-viewport', 'phone')
    await tiles(page).nth(1).tap()
    await page.getByRole('button', { name: 'More' }).tap()
    await page.getByRole('menuitem', { name: 'Show info' }).tap()
    await expect(app(page)).toHaveAttribute('data-inspector', 'open')
    const sheet = page.locator('aside[aria-label="Inspector"]')
    const tabs = sheet.getByRole('navigation', { name: 'Inspector panels' })
    await tabs.getByRole('button', { name: /^Usage/ }).tap()
    await expect(tabs.getByRole('button', { name: /^Usage/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const handle = sheet.getByRole('button', { name: 'Hide info' })
    expect(
      await handle.evaluate((element) => getComputedStyle(element).touchAction),
    ).toBe('none')
    expect(
      await handle.evaluate((element) => getComputedStyle(element).userSelect),
    ).not.toBe('none')
    await handle.tap()
    await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
    await expectNoPageScroll(page)
  })

  test('the sheet’s handle: a short drag snaps back, a long one closes', async ({
    page,
  }) => {
    await openLibrary(page)
    await page.getByRole('button', { name: 'More' }).tap()
    await page.getByRole('menuitem', { name: 'Show info' }).tap()
    const sheet = page.locator('aside[aria-label="Inspector"]')
    const handle = sheet.getByRole('button', { name: 'Hide info' })
    await expect(handle).toBeVisible()
    // Once it has slid up.
    await animationsFinished(page)
    const box = await handle.boundingBox()
    if (!box) throw new Error('no handle')
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 30, { steps: 10 })
    await page.mouse.up()
    await expect(app(page)).toHaveAttribute('data-inspector', 'open')
    // Back up before the next press.
    await animationsFinished(page)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 300, { steps: 10 })
    await page.mouse.up()
    await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
  })

  test('the selection bar: icon buttons, and ✕ clears by tap', async ({
    page,
  }) => {
    await openLibrary(page)
    await selectTwoByTap(page)
    const bar = page.getByRole('group', { name: 'Selection' })
    await expect(bar).toBeVisible()
    // The Delete menu button is a .barAction like the rest.
    for (const name of ['Edit details', 'Download', 'Delete']) {
      const box = await bar.getByRole('button', { name }).boundingBox()
      expect(box?.width, name).toBeLessThanOrEqual(36)
    }
    await bar.getByRole('button', { name: 'Clear selection' }).tap()
    await expect(selected(page)).toHaveCount(0)
    await expectNoPageScroll(page)
  })
})
