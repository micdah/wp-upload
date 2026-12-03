import type { Page, TestInfo } from '@playwright/test'
import { COLOR_SCHEMES, expectNoAxeViolations } from '../support/axe.ts'
import {
  dragFilesOver,
  dropFiles,
  expectDone,
  file,
  pendingTiles,
  pickFiles,
  png,
  tray,
  trayRow,
} from '../support/b2-upload.ts'
import { expect, test } from '../support/fixtures.ts'

// Track B2 (upload) against the mock build under /wp-upload-mock/: drop and
// the picker, pending tiles, the tray (Retry, cancel, the parallel-uploads
// setting), processing, rejections and duplicates (system.md §1, D63, D76,
// D77, D84, D85), in both colour schemes with axe. The mock's upload
// handlers fail or slow a file by a marker in its name (mocks/handlers/
// upload.ts).

const LIBRARY = './?view=library'
/** Spring campaign: a FileBird folder of the prototype's tree. */
const SPRING = 7

async function openLibrary(page: Page, query = ''): Promise<void> {
  await page.goto(`${LIBRARY}${query}`)
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
}

async function axe(
  page: Page,
  testInfo: TestInfo,
  colorScheme: (typeof COLOR_SCHEMES)[number],
): Promise<void> {
  await page.waitForTimeout(400)
  await expectNoAxeViolations(page, testInfo, {
    colorScheme,
    exclude: ['[data-mock-devtools]'],
  })
}

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`upload (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('a drop names the destination, shows pending tiles, then the real tiles', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, `&folder=${SPRING}`)
      const files = [png('b2-wide.png', 120, 40), png('b2-tall.png', 30, 90)]
      await dragFilesOver(page, files)
      const overlay = page.locator('[data-mm-drop-overlay]')
      await expect(overlay).toContainText('Drop to upload to “Spring campaign”')
      await expect(overlay).toContainText('up to 64 MB each')
      // The overlay ends once the dragovers stop (the drag left the window).
      await expect(overlay).toHaveCount(0, { timeout: 2000 })

      const before = await page.getByRole('gridcell').count()
      await dropFiles(page, files)
      await expect(tray(page)).toBeVisible()
      await expect(trayRow(page, 'b2-wide.png')).toBeVisible()
      await expect(tray(page)).toContainText('to “Spring campaign”')
      await axe(page, testInfo, colorScheme)
      await expectDone(page, 2)
      await expect(page.getByRole('gridcell')).toHaveCount(before + 2)
      // A done row's name reveals and focuses its tile.
      await trayRow(page, 'b2-tall.png')
        .getByRole('button', { name: 'b2-tall.png' })
        .click()
      await expect(page.locator('[data-mm-tile]:focus')).toHaveAttribute(
        'aria-label',
        'b2-tall.png',
      )
      // Everything succeeded: the tray hides after 4 s.
      await page.mouse.move(5, 5)
      await expect(tray(page)).toHaveCount(0, { timeout: 8000 })
    })

    test('the Upload button and U open the picker, limited to the site’s types', async ({
      page,
    }) => {
      await openLibrary(page)
      await pickFiles(page, [png('b2-picked.png')])
      await expect(trayRow(page, 'b2-picked.png')).toBeVisible()
      await expect(
        page.locator('input[data-mm-upload-picker]'),
      ).toHaveAttribute('accept', /\.jpg/)
      await expectDone(page, 1)
      await page.getByRole('gridcell').first().click()
      await pickFiles(page, [png('b2-keyed.png')], () =>
        page.keyboard.press('u'),
      )
      await expectDone(page, 2)
    })

    test('the parallel-uploads setting holds uploads back', async ({
      page,
    }) => {
      await page.addInitScript(() =>
        localStorage.setItem('wp-upload.concurrency', '1'),
      )
      await openLibrary(page, '&mock-job-speed=2')
      await dropFiles(page, [
        png('b2-one.png'),
        png('b2-two.png'),
        png('b2-three.png'),
      ])
      await expect(tray(page)).toBeVisible()
      const busy = tray(page).locator(
        '[data-status="uploading"], [data-status="waiting"], [data-status="processing"]',
      )
      let most = 0
      for (let sample = 0; sample < 20; sample++) {
        most = Math.max(most, await busy.count())
        await page.waitForTimeout(150)
      }
      expect(most).toBe(1)
      await tray(page).getByRole('button', { name: 'Upload settings' }).click()
      await expect(page.getByRole('menu')).toContainText('Parallel uploads: 1')
      await expect(page.getByRole('menu')).toContainText(
        'The server allows up to 8 at once',
      )
      await page.getByRole('menuitem', { name: '3 at a time' }).click()
      await expectDone(page, 3, 30_000)
      expect(
        await page.evaluate(() =>
          localStorage.getItem('wp-upload.concurrency'),
        ),
      ).toBe('3')
    })

    test('processing says when it takes long; cancel drops the upload', async ({
      page,
    }) => {
      await openLibrary(page)
      await dropFiles(page, [png('b2-mock-slow.png')])
      const row = trayRow(page, 'b2-mock-slow.png')
      await expect(row).toContainText('Processing · generating thumbnail sizes')
      await expect(pendingTiles(page)).toHaveCount(1)
      await expect(row).toContainText(
        'Still processing — busy sites can take a few minutes',
        { timeout: 12_000 },
      )
      await row.getByRole('button', { name: 'Cancel b2-mock-slow.png' }).click()
      await expect(row).toHaveCount(0)
      await expect(pendingTiles(page)).toHaveCount(0)
    })

    test('a failed upload is retried by keyboard from the tray', async ({
      page,
    }, testInfo) => {
      await openLibrary(page)
      await dropFiles(page, [png('b2-mock-fail.png')])
      const retry = trayRow(page, 'b2-mock-fail.png').getByRole('button', {
        name: 'Retry b2-mock-fail.png',
      })
      await expect(retry).toBeVisible({ timeout: 10_000 })
      await expect(trayRow(page, 'b2-mock-fail.png')).toContainText(
        'WordPress could not create the image sizes.',
      )
      await expect(tray(page)).toContainText('1 upload failed')
      // The failed pending tile has its pointer Retry; it never takes focus.
      await expect(pendingTiles(page)).toHaveCount(1)
      await axe(page, testInfo, colorScheme)
      await retry.focus()
      await page.keyboard.press('Enter')
      await expectDone(page, 1)
    })

    test('files the site doesn’t take are rejected without a tile', async ({
      page,
    }) => {
      await openLibrary(page)
      await dropFiles(page, [
        file('setup.exe', 'application/x-msdownload'),
        png('b2-fine.png'),
      ])
      const row = trayRow(page, 'setup.exe')
      await expect(row).toContainText('.exe files aren’t allowed on this site')
      await expect(row.getByRole('button', { name: /^Retry/ })).toHaveCount(0)
      await expect(tray(page)).toContainText('1 uploaded · 1 failed', {
        timeout: 20_000,
      })
      await expect(pendingTiles(page)).toHaveCount(0)
      // Close clears what is done or failed.
      await tray(page).getByRole('button', { name: 'Close uploads' }).click()
      await expect(tray(page)).toHaveCount(0)
    })

    test('likely duplicates wait for a choice by keyboard while others upload', async ({
      page,
    }, testInfo) => {
      await openLibrary(page)
      await dropFiles(page, [
        png('portrait-cornelia-bu-chse-337.jpg'),
        png('landscape-erik-heddema-522.jpg'),
        png('b2-new.png'),
      ])
      const first = trayRow(page, 'portrait-cornelia-bu-chse-337.jpg')
      await expect(first).toContainText('is already in the library')
      await expect(tray(page)).toContainText(
        'Apply to all remaining duplicates',
      )
      // The new file uploads meanwhile.
      await expect(
        trayRow(page, 'b2-new.png').locator('[title="Uploaded"]'),
      ).toBeVisible({ timeout: 20_000 })
      await axe(page, testInfo, colorScheme)
      await first.getByRole('button', { name: 'Upload anyway' }).focus()
      await page.keyboard.press('Enter')
      // The pressed button is gone; the keyboard stays in the tray.
      await expect(tray(page).locator(':focus')).toHaveCount(1)
      await expect(
        trayRow(page, 'landscape-erik-heddema-522.jpg').getByRole('button', {
          name: 'Skip',
        }),
      ).toBeVisible()
      await trayRow(page, 'landscape-erik-heddema-522.jpg')
        .getByRole('button', { name: 'Skip' })
        .focus()
      await page.keyboard.press('Enter')
      await expect(
        trayRow(page, 'landscape-erik-heddema-522.jpg'),
      ).toContainText('Skipped (already in the library)')
      await expectDone(page, 2)
      await tray(page).getByRole('button', { name: 'Close uploads' }).click()
      await expect(tray(page)).toHaveCount(0)

      // A batch of duplicates answered at once, while its other file
      // uploads.
      await dropFiles(page, [
        png('portrait-cornelia-bu-chse-337.jpg'),
        png('landscape-erik-heddema-522.jpg'),
        png('b2-other.png'),
      ])
      const skipAll = tray(page)
        .getByText('Apply to all remaining duplicates')
        .locator('..')
        .getByRole('button', { name: 'Skip' })
      await skipAll.focus()
      await page.keyboard.press('Enter')
      await expect(
        tray(page).getByText('Skipped (already in the library)'),
      ).toHaveCount(2)
      await expect(tray(page)).toContainText('Done · 1 uploaded', {
        timeout: 20_000,
      })
      await expect(pendingTiles(page)).toHaveCount(0)
    })
  })
}
