import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { openLibrary } from '../support/settled.ts'
import { expectDone, pickFiles, png, tray, trayRow } from '../support/upload.ts'

// The sheet and the palette on an iPad profile in WebKit (a Magic Keyboard
// opens them; a finger picks), against the mock build like
// grid-touch.webkit.spec.ts, and on a phone width: one column, options at
// least 44 px tall, nothing clickable `user-select: none`, and the palette's
// field at 16 px so iOS doesn't zoom the page when it takes focus.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

function tiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

/** The library with its first tile focused by a tap, as an iPad user starts. */
async function openByTap(page: Page): Promise<void> {
  await openLibrary(page)
  await tiles(page).first().tap()
  await expect(tiles(page).first()).toBeFocused()
}

function combobox(page: Page): Locator {
  return page.getByRole('combobox', {
    name: 'Search actions, folders and media',
  })
}

test('a tap on a palette option runs it; options stay selectable for WebKit', async ({
  page,
}) => {
  await openByTap(page)
  await page.keyboard.press('Meta+k')
  await expect(combobox(page)).toBeFocused()
  expect(
    await combobox(page).evaluate((input) => getComputedStyle(input).fontSize),
  ).toBe('16px')
  await combobox(page).fill('larg')
  const option = page.getByRole('option', { name: /^Larger thumbnails/ })
  expect(
    await option.evaluate((element) => [
      getComputedStyle(element).userSelect,
      getComputedStyle(element).touchAction,
    ]),
  ).toEqual(['auto', 'manipulation'])
  await option.tap()
  await expect(combobox(page)).toBeHidden()
  await expect.poll(() => param(page, 'density')).toBe('3')
})

// WebKit opens a file picker only inside the key's or tap's user gesture,
// so the palette runs its choice in a microtask, not a frame (dialog.ts).
test('"Upload files" from the palette opens the file picker, by Enter and by tap', async ({
  page,
}) => {
  await openByTap(page)
  const uploadFiles = page.getByRole('option', { name: /^Upload files/ })

  await page.keyboard.press('Meta+k')
  await expect(combobox(page)).toBeFocused()
  await combobox(page).fill('upload files')
  await expect(uploadFiles).toHaveAttribute('aria-selected', 'true')
  await pickFiles(page, [png('palette-enter.png')], () =>
    page.keyboard.press('Enter'),
  )
  await expect(trayRow(page, 'palette-enter.png')).toBeVisible()
  await expectDone(page, 1)
  // Closed now, so the next upload starts its own tray: left open, it would
  // hide 4 s after this one finished, which a slow run can pass mid-step.
  await tray(page).getByRole('button', { name: 'Close uploads' }).tap()
  await expect(tray(page)).toHaveCount(0)

  await page.keyboard.press('Meta+k')
  await expect(combobox(page)).toBeFocused()
  await combobox(page).fill('upload files')
  await pickFiles(page, [png('palette-tap.png')], () => uploadFiles.tap())
  await expect(trayRow(page, 'palette-tap.png')).toBeVisible()
  await expectDone(page, 1)
})

test('on a phone, the sheet is one column and the palette fills the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openByTap(page)
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  const body = sheet.locator('[data-mm-sheet-columns]')
  expect(
    await body.evaluate((element) => getComputedStyle(element).columnCount),
  ).toBe('1')
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()

  await page.keyboard.press('Meta+k')
  await expect(combobox(page)).toBeFocused()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  expect((await palette.boundingBox())?.width).toBe(390)
  // The palette's own options (the mock's scenario <select> has some too).
  const option = palette.getByRole('option').first()
  await expect(option).toBeVisible()
  expect((await option.boundingBox())?.height).toBeGreaterThanOrEqual(44)
})
