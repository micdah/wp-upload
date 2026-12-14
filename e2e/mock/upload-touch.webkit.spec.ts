import { devices, type Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import {
  dropFiles,
  expectDone,
  pendingTiles,
  pickFiles,
  png,
  tray,
  trayRow,
  uploadButton,
} from '../support/upload.ts'

// Upload on an iPad profile in WebKit, against the mock build like
// grid-touch.webkit.spec.ts (and for the same reasons it accepts the proxy's
// certificate): the Upload button by tap, the tray by tap, and pending
// tiles that never take focus (the tray is the keyboard surface), not even
// through their Retry.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

async function openLibrary(page: Page): Promise<void> {
  await page.goto('./')
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
}

/** Whether keyboard focus is inside a pending tile. */
function focusInPending(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    Boolean(document.activeElement?.closest('[data-mm-pending]')),
  )
}

test('the Upload button opens the picker by tap', async ({ page }) => {
  await openLibrary(page)
  await pickFiles(page, [png('upload-tapped.png')], () =>
    uploadButton(page).tap(),
  )
  await expect(trayRow(page, 'upload-tapped.png')).toBeVisible()
  await expectDone(page, 1)
})

test('the tray works by tap, and its controls stay selectable chrome', async ({
  page,
}) => {
  await openLibrary(page)
  await dropFiles(page, [png('upload-tray-mock-slow.png')])
  const collapse = tray(page).getByRole('button', { name: 'Collapse uploads' })
  await collapse.tap()
  await expect(tray(page).getByRole('list')).toHaveCount(0)
  await tray(page).getByRole('button', { name: 'Expand uploads' }).tap()
  await expect(trayRow(page, 'upload-tray-mock-slow.png')).toBeVisible()
  // iPad lesson: no user-select: none on anything clickable or focusable.
  expect(
    await collapse.evaluate((element) => getComputedStyle(element).userSelect),
  ).not.toBe('none')
  await trayRow(page, 'upload-tray-mock-slow.png')
    .getByRole('button', { name: 'Cancel upload-tray-mock-slow.png' })
    .tap()
  await expect(pendingTiles(page)).toHaveCount(0)
})

test('pending tiles never take focus, not even through their Retry', async ({
  page,
}) => {
  await openLibrary(page)
  await dropFiles(page, [png('upload-touch-mock-fail.png')])
  const tile = pendingTiles(page).first()
  await expect(tile).toBeVisible()
  await tile.tap()
  expect(await focusInPending(page)).toBe(false)
  // Outside the accessibility tree (aria-hidden): the tray is its keyboard path.
  const retry = tile.locator('button[aria-label="Retry upload"]')
  await expect(retry).toBeVisible({ timeout: 10_000 })
  await retry.tap()
  expect(await focusInPending(page)).toBe(false)
  await expectDone(page, 1)
})
