import type { Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import {
  expectFocusOn,
  expectFocusWithin,
  firstStopsByLandmark,
  focusPageStart,
  landmarkOrder,
  tabUntil,
  walkTabOrder,
} from '../support/focus.ts'

// Tab order and focus return in WebKit, whose focus rules differ from
// Chromium's (Safari only tabs to buttons and links with "Press Tab to
// highlight each item" on, which the iPad review turns on; Playwright's
// WebKit always does). Every stop shows a focus indicator and nothing
// covers it, as in Chromium. WebKit doesn't read the runner's NSS database,
// so this file accepts the proxy's certificate; the mock needs nothing else.

test.use({
  browserName: 'webkit',
  ignoreHTTPSErrors: true,
  viewport: { width: 1194, height: 834 },
})

async function waitForGrid(page: Page): Promise<void> {
  const tile = page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
  await expect(tile.first()).not.toHaveAttribute('aria-label', 'Loading', {
    timeout: 20_000,
  })
}

test('the grid at iPad landscape width: toolbar, folders, centre, inspector', async ({
  page,
}) => {
  await page.goto('./')
  await waitForGrid(page)
  await expect(page.getByRole('tree', { name: 'Folders' })).toBeVisible()
  // The inspector starts collapsed below 1200 px; I opens it.
  await page.keyboard.press('i')
  const stops = await walkTabOrder(page)
  expect(landmarkOrder(stops)).toEqual([
    'banner',
    'complementary "Folders"',
    // The column's resizer sits between the two.
    'page',
    'main "Media"',
    'complementary "Inspector"',
  ])
  expect(firstStopsByLandmark(stops, 2)).toMatchObject({
    banner: ['searchbox "Search media"', 'button "Sort: Newest"'],
    'complementary "Folders"': [
      'button "New folder"',
      'button "Folder options"',
    ],
    'main "Media"': ['radio "All 93"', 'button "Missing alt 19"'],
  })
})

test('focus returns to the opener after a dialog, a menu and detail', async ({
  page,
}) => {
  await page.goto('./')
  await waitForGrid(page)
  await page.keyboard.press('ArrowRight')
  const tile = page.locator('[data-mm-tile="1085"]')
  await expect(tile).toBeFocused()

  await page.keyboard.press('m')
  const move = page.getByRole('dialog', { name: /^Move “/ })
  await expectFocusWithin(move, 10_000)
  await page.keyboard.press('Escape')
  await expect(move).toBeHidden()
  await expect(tile).toBeFocused()

  await focusPageStart(page)
  await tabUntil(page, /^button "Sort: /)
  await page.keyboard.press('Enter')
  await expectFocusWithin(page.getByRole('menu'))
  await page.keyboard.press('Escape')
  await expectFocusOn(page, /^button "Sort: /)
  await expect(page.getByRole('menu')).toBeHidden()

  await tile.focus()
  await page.keyboard.press('Enter')
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await expect(page.locator('[data-mm-tile]:focus')).not.toHaveAttribute(
    'data-mm-tile',
    '1085',
  )
})
