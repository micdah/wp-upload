import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { appSettled, openLibrary } from '../support/settled.ts'
import { inspector, mediaTiles } from '../support/trash.ts'

// An item's file, downloaded through the app server (`items/:id/download`) from detail's bar
// and from the inspector: the real file arrives under its original name.

type Item = {
  id: number
  filename: string
  url: string
  filesize: number | null
}

async function itemOf(page: Page, id: number): Promise<Item> {
  const response = await page.request.get(`api/library/items?ids=${id}`)
  expect(response.ok(), `read item ${id}`).toBe(true)
  const { items } = (await response.json()) as { items: Item[] }
  const item = items.find((entry) => entry.id === id)
  expect(item, `item ${id}`).toBeTruthy()
  return item as Item
}

async function downloaded(
  page: Page,
  click: () => Promise<void>,
): Promise<Download> {
  const download = page.waitForEvent('download')
  await click()
  return download
}

async function expectFileOf(download: Download, item: Item): Promise<void> {
  expect(download.suggestedFilename()).toBe(item.filename)
  const bytes = await readFile(await download.path())
  expect(bytes.length).toBe(item.filesize)
}

test.beforeEach(async ({ page }) => {
  await logIn(page)
})

test("an item downloads from detail's bar and the inspector under its original name", async ({
  page,
}) => {
  // Images: a known size. The first tile isn't a `-scaled` big image, whose file has another name.
  await openLibrary(page, 'type=image')
  const tile = mediaTiles(page).first()
  const item = await itemOf(
    page,
    Number(await tile.getAttribute('data-mm-tile')),
  )
  expect(item.url.endsWith(`/${item.filename}`), 'not a -scaled image').toBe(
    true,
  )
  expect(item.filesize).toBeGreaterThan(0)

  await tile.dblclick()
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail.locator('[data-mm-stage-media]')).toBeVisible()
  await appSettled(page)

  const bar = detail.getByRole('link', { name: 'Download' }).first()
  await expectFileOf(await downloaded(page, () => bar.click()), item)
  // Still on detail: the download didn't navigate the page away.
  await expect(bar).toBeVisible()

  const fromInspector = inspector(page)
    .getByTestId('item-actions')
    .getByRole('button', { name: 'Download' })
  await expectFileOf(await downloaded(page, () => fromInspector.click()), item)
})
