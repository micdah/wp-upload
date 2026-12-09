import type { Page } from '@playwright/test'
import {
  deletePermanentlyFlow,
  folderRow,
  LIBRARY,
  mediaTiles,
  tileById,
  trashAndRestoreFlow,
} from '../support/b3.ts'
import { expect, test } from '../support/fixtures.ts'
import { useVariant } from '../support/variants.ts'
import {
  deleteMedia,
  uniqueName,
  uploadImage,
  wpMedia,
} from '../support/wordpress.ts'

// Track B3 against the production image under /wp-upload/, logged in, on the
// stack's WordPress: a permanent delete with MEDIA_TRASH off, and Trash plus
// Restore with the dev stack's `trash=on` variant.
//
// The tests only delete images they upload themselves (straight to
// WordPress's REST API as the app user, so each upload has its id at once).
// afterEach deletes whatever they uploaded for good, and the variant goes
// back to the default whatever state a failure left.

let uploaded: number[] = []

test.beforeEach(() => {
  uploaded = []
})

test.afterEach(async ({ page }) => {
  for (const id of uploaded) {
    await deleteMedia(page.request, id)
  }
})

/** Uploads a test image as the app user; its id. */
async function upload(page: Page, name: string): Promise<number> {
  const id = await uploadImage(page.request, 'app', name)
  uploaded.push(id)
  return id
}

/** The library searched for one uploaded image, its tile hydrated. */
async function openUpload(page: Page, name: string, id: number) {
  await page.goto(`${LIBRARY}?q=${name}`)
  await expect(tileById(page, id)).toBeVisible({ timeout: 20_000 })
  await expect(mediaTiles(page)).toHaveCount(1)
  await expect(tileById(page, id)).toHaveAttribute('aria-label', `${name}.png`)
}

/** The number in the Trash row's name ("Trash , 3 files"). */
async function trashCount(page: Page): Promise<number> {
  const row = folderRow(page, 'Trash')
  await expect(row).toHaveAccessibleName(/^Trash\s*, \d+ files?$/)
  const snapshot = await row.ariaSnapshot()
  return Number(/Trash\s*, (\d+) files?/.exec(snapshot)?.[1])
}

test.describe('delete with the Trash off', () => {
  // Uploads and a variant switch take longer than the default.
  test.describe.configure({ timeout: 120_000 })
  useVariant({ trash: 'off' })

  test('with the Trash off, Delete says why and Shift+Delete asks first and deletes for good', async ({
    page,
  }, testInfo) => {
    const name = uniqueName('bthree')
    const id = await upload(page, name)

    await openUpload(page, name, id)
    const usage = await deletePermanentlyFlow(page, testInfo, { id })
    expect(usage).toMatch(/^Not used in any post or page we know of\./)
    expect(await wpMedia(page.request, id)).toBeNull()
  })
})

test.describe('delete with the Trash on', () => {
  test.describe.configure({ timeout: 120_000 })
  useVariant({ trash: 'on' })

  test('with the Trash on, Delete moves to the Trash after its confirm, and Restore brings it back', async ({
    page,
  }, testInfo) => {
    const name = uniqueName('bthree')
    const id = await upload(page, name)

    await openUpload(page, name, id)
    const before = await trashCount(page)
    const trashRowName = (count: number) =>
      new RegExp(`^Trash\\s*, ${count} files?$`)
    // Watched while the flow runs: the row counts the trashed item.
    const countedOneMore = expect(
      folderRow(page, 'Trash'),
    ).toHaveAccessibleName(trashRowName(before + 1), { timeout: 60_000 })
    await trashAndRestoreFlow(page, testInfo, { id })
    await countedOneMore
    await expect
      .poll(async () => (await wpMedia(page.request, id))?.status)
      .toBe('inherit')
    // After the restore, the row counts what WordPress holds in the Trash.
    await expect(folderRow(page, 'Trash')).toHaveAccessibleName(
      trashRowName(before),
    )
  })
})
