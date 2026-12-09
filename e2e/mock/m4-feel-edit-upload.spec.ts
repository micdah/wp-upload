import type { Locator, Page } from '@playwright/test'
import {
  canvas,
  openEditorOn,
  panelButton,
  saveButton,
  tile,
  toastWith,
} from '../support/b1.ts'
import { expectDone, pickFiles } from '../support/b2-upload.ts'
import { expect, test } from '../support/fixtures.ts'

// Editing an uploaded image in the mock (M4 feel review): the fake draws the
// edit into the uploaded file's bytes (mocks/fake/render.ts), so the tile
// and the peek show it after a save, and Undo and Restore original bring the
// earlier bytes back. The tile's `?v=<modifiedAt>` (D19) makes the browser
// load each new version.

const SAVED = /^Saved — \d+ sizes? regenerated/
const NAME = 'm4-feel-edit.png'

/** A 60 × 40 PNG, red on the left half and blue on the right. */
async function redBlue(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 60
    canvas.height = 40
    const context = canvas.getContext('2d') as CanvasRenderingContext2D
    context.fillStyle = '#f00'
    context.fillRect(0, 0, 30, 40)
    context.fillStyle = '#00f'
    context.fillRect(30, 0, 30, 40)
    return canvas.toDataURL('image/png').split(',')[1] ?? ''
  })
  return Buffer.from(base64, 'base64')
}

/**
 * What an image element shows: its size and the colours of its top-left and
 * top-right corners (`60x40 rb` as uploaded, `40x60 rr` turned right).
 */
async function shown(image: Locator): Promise<string> {
  return image.evaluate(async (element: HTMLImageElement) => {
    const probe = new Image()
    probe.src = element.currentSrc || element.src
    await probe.decode()
    const canvas = document.createElement('canvas')
    canvas.width = probe.naturalWidth
    canvas.height = probe.naturalHeight
    const context = canvas.getContext('2d') as CanvasRenderingContext2D
    context.drawImage(probe, 0, 0)
    const at = (x: number, y: number) => {
      const [red = 0, , blue = 0] = context.getImageData(x, y, 1, 1).data
      return red > blue ? 'r' : 'b'
    }
    const { width, height } = canvas
    return `${width}x${height} ${at(1, 1)}${at(width - 2, 1)}`
  })
}

async function expectTileShows(page: Page, id: number, text: string) {
  await expect
    .poll(() => shown(tile(page, id).locator('img')), { timeout: 15_000 })
    .toBe(text)
}

async function rotateRightAndSave(page: Page, id: number): Promise<void> {
  await openEditorOn(page, id)
  await panelButton(page, 'Rotate right').click()
  await saveButton(page).click()
  await expect(toastWith(page, SAVED)).toBeVisible({ timeout: 15_000 })
  await expect(canvas(page)).toBeHidden()
}

test('an uploaded image shows its edit; Undo and Restore original bring it back', async ({
  page,
}) => {
  await page.goto('./?view=library&mock-scenario=normal&mock-job-speed=0.1')
  await expect(page.locator('[data-mm-tile]').first()).toBeVisible({
    timeout: 20_000,
  })
  await pickFiles(page, [
    { name: NAME, mimeType: 'image/png', buffer: await redBlue(page) },
  ])
  await expectDone(page, 1)
  const uploaded = page.locator('[data-mm-tile]').first()
  const id = Number(await uploaded.getAttribute('data-mm-tile'))
  await expectTileShows(page, id, '60x40 rb')

  await rotateRightAndSave(page, id)
  await expectTileShows(page, id, '40x60 rr')
  // The peek shows the edited file too.
  await tile(page, id).focus()
  await page.keyboard.press('Space')
  const peek = page.getByRole('figure', { name: /^Quick peek: m4-feel-edit/ })
  await expect
    .poll(() => shown(peek.locator('img').first()), { timeout: 15_000 })
    .toBe('40x60 rr')
  await page.keyboard.press('Escape')
  await expect(peek).toBeHidden()

  await toastWith(page, SAVED).getByRole('button', { name: 'Undo' }).click()
  await expect(toastWith(page, 'Edit undone')).toBeVisible({ timeout: 15_000 })
  await expectTileShows(page, id, '60x40 rb')

  await rotateRightAndSave(page, id)
  await expectTileShows(page, id, '40x60 rr')
  await openEditorOn(page, id)
  await panelButton(page, 'Restore original').click()
  await page
    .getByRole('dialog', { name: 'Restore the original image?' })
    .getByRole('button', { name: 'Restore original' })
    .click()
  await expect(
    toastWith(page, 'Original restored — thumbnails regenerated'),
  ).toBeVisible({ timeout: 15_000 })
  await expectTileShows(page, id, '60x40 rb')
})
