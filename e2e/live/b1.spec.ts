import type { Page } from '@playwright/test'
import { COLOR_SCHEMES } from '../support/axe.ts'
import {
  axe,
  canvas,
  dims,
  expectCanvasOpen,
  openEditorOn,
  panel,
  panelButton,
  saveButton,
  tile,
  tiles,
  toastWith,
} from '../support/b1.ts'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'

// Track B1 (image editor) against the production image under /wp-upload/,
// logged in as the Editor app user, on the stack's WordPress (the `small`
// seed): a rotation saved in place, the toast's Undo, a crop saved, and
// Restore original, each checked through the app's own API.
//
// Other suites share the seed, so afterEach restores the original image
// (`POST items/:id/restore`, waiting for its job) whatever the test left.

/** WordPress regenerates every size on each save; give it time. */
const JOB_TIMEOUT = 90_000

type Item = {
  id: number
  mime: string
  title: string
  width: number
  height: number
  modifiedAt: string
  sizesPending: boolean
  trash: unknown
  perms: { edit: boolean }
  restorable: boolean
  edited: boolean
}

type Job = { state: string; error?: { code: string } | null }

async function items(page: Page, ids: number[]): Promise<Item[]> {
  const response = await page.request.get(
    `api/library/items?ids=${ids.join(',')}&view=full`,
  )
  expect(response.status()).toBe(200)
  return ((await response.json()) as { items: Item[] }).items
}

async function item(page: Page, id: number): Promise<Item> {
  const [found] = await items(page, [id])
  expect(found, `item ${id}`).toBeTruthy()
  return found as Item
}

/** A JPEG among the tiles on screen that the Editor user may edit. */
async function pickJpeg(page: Page): Promise<Item> {
  const ids: number[] = []
  for (const cell of (await tiles(page).all()).slice(0, 24)) {
    ids.push(Number(await cell.getAttribute('data-mm-tile')))
  }
  const candidates = await items(page, ids)
  // Visible tiles, in grid order.
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  const picked = ids
    .map((id) => byId.get(id))
    .find(
      (candidate) =>
        candidate !== undefined &&
        candidate.mime === 'image/jpeg' &&
        candidate.perms.edit &&
        !candidate.trash &&
        !candidate.sizesPending &&
        !candidate.restorable &&
        candidate.width >= 300 &&
        candidate.height >= 300 &&
        candidate.width !== candidate.height,
    )
  expect(picked, 'an editable JPEG among the first tiles').toBeTruthy()
  return picked as Item
}

async function waitForJob(page: Page, jobId: string): Promise<Job> {
  let last: Job = { state: 'unknown' }
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `api/library/jobs?ids=${encodeURIComponent(jobId)}`,
        )
        const body = (await response.json()) as { jobs: Job[] }
        last = body.jobs[0] ?? { state: 'not_found' }
        return ['queued', 'running'].includes(last.state)
      },
      { timeout: JOB_TIMEOUT, intervals: [1000] },
    )
    .toBe(false)
  return last
}

/** Puts the original image back; "nothing to restore" is fine too. */
async function restoreThroughApi(page: Page, id: number): Promise<void> {
  const current = await item(page, id)
  const response = await page.request.post(`api/library/items/${id}/restore`, {
    data: { expectedModified: current.modifiedAt },
  })
  const body = (await response.json()) as {
    jobId?: string
    code?: string
    error?: { code: string }
  }
  if (response.status() !== 202 || !body.jobId) {
    const code = body.code ?? body.error?.code
    expect(code, `restore item ${id}: ${JSON.stringify(body)}`).toBe(
      'wpu_not_edited',
    )
    return
  }
  const job = await waitForJob(page, body.jobId)
  if (job.state !== 'succeeded') {
    expect(job.error?.code, `restore job: ${JSON.stringify(job)}`).toBe(
      'wpu_not_edited',
    )
  }
}

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`image editor (${colorScheme})`, () => {
    test.use({ colorScheme })
    // Several WordPress jobs, each regenerating every size.
    test.setTimeout(240_000)

    let touched: number | null = null

    test.beforeEach(async ({ page }) => {
      touched = null
      await logIn(page)
    })

    test.afterEach(async ({ page }) => {
      if (touched !== null) {
        await restoreThroughApi(page, touched)
      }
    })

    test('rotate and save in place, Undo from the toast, crop and save, then Restore original', async ({
      page,
    }, testInfo) => {
      await page.goto('./?view=library&type=image')
      await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
      const image = await pickJpeg(page)
      touched = image.id
      const { width, height } = image

      await openEditorOn(page, image.id)
      await expect(dims(page)).toHaveText(`${width} × ${height}`)
      await axe(page, testInfo, colorScheme)

      // Rotate and save: WordPress writes the same file.
      await panelButton(page, 'Rotate right').click()
      await expect(dims(page)).toHaveText(
        `${width} × ${height} → ${height} × ${width}`,
      )
      await saveButton(page).click()
      const saved = toastWith(page, /^Saved — \d+ sizes? regenerated/)
      await expect(saved).toBeVisible({ timeout: JOB_TIMEOUT })
      await expect(canvas(page)).toBeHidden()
      const rotated = await item(page, image.id)
      expect([rotated.width, rotated.height]).toEqual([height, width])
      expect(rotated.edited).toBe(true)

      // The toast's Undo reverts that save.
      await saved.getByRole('button', { name: 'Undo' }).click()
      await expect(toastWith(page, 'Edit undone')).toBeVisible({
        timeout: JOB_TIMEOUT,
      })
      await expect
        .poll(async () => {
          const undone = await item(page, image.id)
          return [undone.width, undone.height]
        })
        .toEqual([width, height])

      // Crop to half the width and save.
      await openEditorOn(page, image.id)
      await expect(dims(page)).toHaveText(`${width} × ${height}`)
      const half = Math.round(width / 2)
      const cropWidth = panel(page).getByRole('textbox', {
        name: 'Crop width in pixels',
      })
      await cropWidth.fill(String(half))
      await cropWidth.press('Enter')
      await expect(dims(page)).toHaveText(
        `${width} × ${height} → ${half} × ${height}`,
      )
      await saveButton(page).click()
      await expect(
        toastWith(page, /^Saved — \d+ sizes? regenerated/).last(),
      ).toBeVisible({ timeout: JOB_TIMEOUT })
      await expect(canvas(page)).toBeHidden()
      await expect
        .poll(async () => (await item(page, image.id)).width)
        .toBe(half)

      // Restore original, from the Edit panel's File section.
      await tile(page, image.id).click()
      await page.keyboard.press('e')
      await expectCanvasOpen(page)
      await expect(dims(page)).toHaveText(`${half} × ${height}`)
      await panelButton(page, 'Restore original').click()
      const confirm = page.getByRole('dialog', {
        name: 'Restore the original image?',
      })
      await confirm.getByRole('button', { name: 'Restore original' }).click()
      await expect(
        toastWith(page, 'Original restored — thumbnails regenerated'),
      ).toBeVisible({ timeout: JOB_TIMEOUT })
      // The unchanged session follows the restored image.
      await expect(dims(page)).toHaveText(`${width} × ${height}`)
      await expect(panelButton(page, 'Restore original')).toHaveCount(0)
      const restored = await item(page, image.id)
      expect([restored.width, restored.height]).toEqual([width, height])
      expect(restored.restorable).toBe(false)
    })
  })
}
