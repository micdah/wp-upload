import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { openLibrary } from '../support/settled.ts'
import {
  mediaTiles,
  openTrash,
  selectionBar,
  toast,
  trashTiles,
  trashView,
} from '../support/trash.ts'

// Delete and the Trash without a keyboard, on an iPad profile in WebKit, against the mock
// build like grid-touch.webkit.spec.ts (and for the same reasons it accepts
// the proxy's certificate). The Trash follows the grid's tap model: a tap
// only focuses, the check circle shows on the focused tile and
// on all of them while anything is selected, and a tap on a showing circle
// toggles its item. The Delete menu opens and works by tap.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

/** Longer than a double tap, which opens detail in the grid (core/ui/taps.ts). */
const OPEN_TAP_GAP_MS = 400

function check(tile: Locator): Locator {
  return tile.locator('[data-mm-check]')
}

function trashSelected(page: Page): Locator {
  return page
    .getByRole('grid', { name: 'Trash' })
    .locator('[aria-selected="true"]')
}

test('in the Trash a first tap only focuses; a tap on a showing circle selects, then circles show on all', async ({
  page,
}) => {
  await openTrash(page, '&mock-scenario=trash')
  expect(
    await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches),
    'the iPad profile has a coarse pointer',
  ).toBe(true)
  await expect(trashTiles(page)).toHaveCount(2)
  const [first, second] = [trashTiles(page).nth(0), trashTiles(page).nth(1)]
  await expect(check(first)).toHaveCSS('opacity', '0')
  await expect(check(second)).toHaveCSS('opacity', '0')

  // The first tap, on the circle's corner of an unfocused tile, only focuses.
  await check(first).tap()
  await expect(first).toBeFocused()
  await expect(trashSelected(page)).toHaveCount(0)
  await expect(check(first)).toHaveCSS('opacity', '1')
  await expect(check(second)).toHaveCSS('opacity', '0')

  // A tap on the focused tile's circle selects it; then every circle shows.
  // (The Trash opens nothing on a double tap, so no pause is needed.)
  await check(first).tap()
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await expect(trashView(page).getByText('1 selected')).toBeVisible()
  await expect(check(second)).toHaveCSS('opacity', '1')

  // A later tap on another tile's circle adds it.
  await check(second).tap()
  await expect(trashSelected(page)).toHaveCount(2)
  await expect(trashView(page).getByText('2 selected')).toBeVisible()

  // A tap on a picture still only moves the focus.
  await first.tap({ position: { x: 60, y: 60 } })
  await expect(first).toBeFocused()
  await expect(trashSelected(page)).toHaveCount(2)

  // The bar's buttons take taps: Restore puts both back.
  await trashView(page).getByRole('button', { name: 'Restore' }).tap()
  await expect(toast(page, 'Restored 2 items')).toBeVisible()
  await expect(trashView(page).getByText('Trash is empty')).toBeVisible()
})

test('the Delete menu opens by tap from the selection bar in a folder, and Remove from works by tap', async ({
  page,
}) => {
  await openLibrary(page, '&folder=15')
  await expect(mediaTiles(page)).toHaveCount(6)
  const [first, second] = [mediaTiles(page).nth(0), mediaTiles(page).nth(1)]
  await first.tap()
  // Two quick taps on one tile open detail.
  await page.waitForTimeout(OPEN_TAP_GAP_MS)
  await check(first).tap()
  await check(second).tap()
  await expect(
    page.getByRole('grid', { name: 'Media' }).locator('[aria-selected="true"]'),
  ).toHaveCount(2)

  await selectionBar(page).getByRole('button', { name: 'Delete' }).tap()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(
    menu.getByRole('menuitem', { name: 'Delete permanently…' }),
  ).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Remove from “Press kit”' }).tap()
  await expect(menu).toBeHidden()
  await expect(toast(page, 'Removed 2 items from “Press kit”')).toBeVisible()
  await expect(mediaTiles(page)).toHaveCount(4)
  await expect(page.getByRole('region', { name: 'Detail' })).toHaveCount(0)
})
