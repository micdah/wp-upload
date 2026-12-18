import type { Page, TestInfo } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { openLibrary } from '../support/settled.ts'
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
} from '../support/upload.ts'

// Upload against the mock build under /wp-upload-mock/: drop and
// the picker, pending tiles, the tray (Retry, cancel, the parallel-uploads
// setting), processing, rejections and duplicates, with axe in both colour schemes. Retry by keyboard is in
// features/upload/upload.browser.spec.tsx; its axe check (a failed upload)
// is in axe-sweep.spec.ts. The mock's upload handlers fail or slow a file
// by a marker in its name (mocks/handlers/upload.ts).

/** Spring campaign: a FileBird folder of the sample data's tree. */
const SPRING = 7

/** Tray rows holding a slot of the parallel-uploads setting. */
const BUSY =
  '[data-status="uploading"], [data-status="waiting"], [data-status="processing"]'

/** Records the most busy tray rows at any one time, from every change on. */
async function recordMostBusy(page: Page): Promise<void> {
  await page.evaluate((busy) => {
    const record = { most: 0 }
    Reflect.set(window, '__mostBusy', record)
    new MutationObserver(() => {
      const now = document.querySelectorAll(busy).length
      record.most = Math.max(record.most, now)
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-status'],
    })
  }, BUSY)
}

async function mostBusy(page: Page): Promise<number> {
  return page.evaluate(
    () => (Reflect.get(window, '__mostBusy') as { most: number }).most,
  )
}

async function axe(page: Page, testInfo: TestInfo): Promise<void> {
  await expectNoAxeViolationsInBothSchemes(page, testInfo, {
    exclude: ['[data-mock-devtools]'],
  })
}

/**
 * Times the drop overlay in the page: resolves with how long after the last
 * dragover it went, measured when each happened rather than when a test
 * step noticed.
 */
async function recordOverlayEnd(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const times = { dragover: 0, shown: false, gone: 0 }
    Reflect.set(window, '__overlayTimes', times)
    window.addEventListener(
      'dragover',
      () => {
        times.dragover = performance.now()
      },
      true,
    )
    new MutationObserver(() => {
      const present = document.querySelector('[data-mm-drop-overlay]') !== null
      if (present) {
        times.shown = true
      } else if (times.shown && times.gone === 0) {
        times.gone = performance.now()
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  return () =>
    page.evaluate(() => {
      const times = Reflect.get(window, '__overlayTimes') as {
        dragover: number
        gone: number
      }
      return times.gone === 0 ? Number.NaN : times.gone - times.dragover
    })
}

test.describe('upload', () => {
  test('a drop names the destination, shows pending tiles, then the real tiles', async ({
    page,
  }, testInfo) => {
    await openLibrary(page, `&folder=${SPRING}`)
    const files = [
      png('upload-wide.png', 120, 40),
      png('upload-tall.png', 30, 90),
    ]
    const overlayEnd = await recordOverlayEnd(page)
    await dragFilesOver(page, files)
    const overlay = page.locator('[data-mm-drop-overlay]')
    await expect(overlay).toContainText('Drop to upload to “Spring campaign”')
    await expect(overlay).toContainText('up to 64 MB each')
    // The overlay ends about a second after the dragovers stop (the drag
    // left the window).
    await expect(overlay).toHaveCount(0)
    expect(await overlayEnd()).toBeLessThan(2000)

    const before = await page.getByRole('gridcell').count()
    await dropFiles(page, files)
    await expect(tray(page)).toBeVisible()
    await expect(trayRow(page, 'upload-wide.png')).toBeVisible()
    await expect(tray(page)).toContainText('to “Spring campaign”')
    // The pointer holds the tray open (away from its buttons' tooltips): it
    // hides 4 s after the uploads finish, which can be before the row's
    // click below.
    await tray(page)
      .locator('header')
      .hover({ position: { x: 4, y: 4 } })
    await axe(page, testInfo)
    await expectDone(page, 2)
    await expect(page.getByRole('gridcell')).toHaveCount(before + 2)
    // A done row's name reveals and focuses its tile.
    await trayRow(page, 'upload-tall.png')
      .getByRole('button', { name: 'upload-tall.png' })
      .click()
    await expect(page.locator('[data-mm-tile]:focus')).toHaveAttribute(
      'aria-label',
      'upload-tall.png',
    )
    // Everything succeeded: the tray hides after 4 s.
    await page.mouse.move(5, 5)
    await expect(tray(page)).toHaveCount(0, { timeout: 8000 })
  })

  test('the Upload button and U open the picker, limited to the site’s types', async ({
    page,
  }) => {
    await openLibrary(page)
    await pickFiles(page, [png('upload-picked.png')])
    await expect(trayRow(page, 'upload-picked.png')).toBeVisible()
    await expect(page.locator('input[data-mm-upload-picker]')).toHaveAttribute(
      'accept',
      /\.jpg/,
    )
    await expectDone(page, 1)
    // Closed now, so the next upload starts its own tray: left open, it would
    // hide 4 s after this one finished, which a slow run can pass mid-step.
    await tray(page).getByRole('button', { name: 'Close uploads' }).click()
    await expect(tray(page)).toHaveCount(0)
    await page.getByRole('gridcell').first().click()
    await pickFiles(page, [png('upload-keyed.png')], () =>
      page.keyboard.press('u'),
    )
    await expect(trayRow(page, 'upload-keyed.png')).toBeVisible()
    await expectDone(page, 1)
  })

  test('the parallel-uploads setting holds uploads back', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('wp-upload.concurrency', '1'),
    )
    await openLibrary(page, '&mock-job-speed=2')
    await recordMostBusy(page)
    await dropFiles(page, [
      png('upload-one.png'),
      png('upload-two.png'),
      png('upload-three.png'),
    ])
    await expect(tray(page)).toBeVisible()
    // Through the first hand-over: one upload done, the next one running.
    await expect(tray(page).locator('[data-status="success"]')).toHaveCount(1, {
      timeout: 30_000,
    })
    await expect(tray(page).locator(BUSY)).toHaveCount(1)
    expect(await mostBusy(page)).toBe(1)
    await tray(page).getByRole('button', { name: 'Upload settings' }).click()
    await expect(page.getByRole('menu')).toContainText('Parallel uploads: 1')
    await expect(page.getByRole('menu')).toContainText(
      'The server allows up to 8 at once',
    )
    await page.getByRole('menuitem', { name: '3 at a time' }).click()
    await expectDone(page, 3, 30_000)
    expect(
      await page.evaluate(() => localStorage.getItem('wp-upload.concurrency')),
    ).toBe('3')
  })

  test('processing says when it takes long; cancel drops the upload', async ({
    page,
  }) => {
    // Slow real jobs: the scripted 12 s of processing would otherwise end
    // soon after the message shows, racing the Cancel below.
    await openLibrary(page, '&mock-job-speed=60')
    await dropFiles(page, [png('upload-mock-slow.png')])
    const row = trayRow(page, 'upload-mock-slow.png')
    await expect(row).toContainText('Processing · generating thumbnail sizes')
    await expect(pendingTiles(page)).toHaveCount(1)
    await expect(row).toContainText(
      'Still processing — busy sites can take a few minutes',
      { timeout: 15_000 },
    )
    await row
      .getByRole('button', { name: 'Cancel upload-mock-slow.png' })
      .click()
    await expect(row).toHaveCount(0)
    await expect(pendingTiles(page)).toHaveCount(0)
  })

  test('files the site doesn’t take are rejected without a tile', async ({
    page,
  }) => {
    await openLibrary(page)
    await dropFiles(page, [
      file('setup.exe', 'application/x-msdownload'),
      png('upload-fine.png'),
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
      png('upload-new.png'),
    ])
    const first = trayRow(page, 'portrait-cornelia-bu-chse-337.jpg')
    await expect(first).toContainText('is already in the library')
    await expect(tray(page)).toContainText('Apply to all remaining duplicates')
    // The new file uploads meanwhile.
    await expect(
      trayRow(page, 'upload-new.png').locator('[title="Uploaded"]'),
    ).toBeVisible({ timeout: 20_000 })
    await axe(page, testInfo)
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
    await expect(trayRow(page, 'landscape-erik-heddema-522.jpg')).toContainText(
      'Skipped (already in the library)',
    )
    await expectDone(page, 2)
    await tray(page).getByRole('button', { name: 'Close uploads' }).click()
    await expect(tray(page)).toHaveCount(0)

    // A batch of duplicates answered at once, while its other file
    // uploads.
    await dropFiles(page, [
      png('portrait-cornelia-bu-chse-337.jpg'),
      png('landscape-erik-heddema-522.jpg'),
      png('upload-other.png'),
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
