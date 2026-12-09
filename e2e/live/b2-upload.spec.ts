import type { Page } from '@playwright/test'
import { expectDone, pickFiles, png, trayRow } from '../support/b2-upload.ts'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { wpJson } from '../support/wordpress.ts'

// Track B2 (upload) against the production image under /wp-upload/ on the
// stack's WordPress (`small` seed): a picked file goes through the server's
// upload job into a FileBird folder or into Uncategorized. Every file this
// spec uploads has a unique `e2e-b2-` name and is deleted in afterEach,
// because other suites share the seed.

const LIBRARY = './'

let uploaded: string[] = []

async function openLibrary(page: Page, query = ''): Promise<void> {
  await page.goto(`${LIBRARY}?${query.replace(/^&/, '')}`)
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
}

/** A FileBird folder of the seed, by name. */
async function folderId(page: Page, name: string): Promise<number> {
  const response = await page.request.get('api/library/folders')
  expect(response.ok()).toBe(true)
  const tree = (await response.json()) as {
    folders: { id: number; name: string }[]
  }
  const folder = tree.folders.find((entry) => entry.name === name)
  expect(folder, `the seed has a "${name}" folder`).toBeTruthy()
  return folder?.id ?? 0
}

/** The ids of library items whose file name contains `text`. */
async function idsNamed(page: Page, text: string): Promise<number[]> {
  const response = await page.request.get(
    `api/library/collection?q=${encodeURIComponent(text)}`,
  )
  expect(response.ok()).toBe(true)
  const { rows } = (await response.json()) as { rows: number[] }
  const ids: number[] = []
  for (let index = 0; index < rows.length; index += 4) {
    ids.push(rows[index] as number)
  }
  return ids
}

async function folderOf(page: Page, id: number): Promise<number | null> {
  const response = await page.request.get(`api/library/items?ids=${id}`)
  expect(response.ok()).toBe(true)
  const { items } = (await response.json()) as {
    items: { id: number; folder: number | null }[]
  }
  return items.find((item) => item.id === id)?.folder ?? null
}

test.beforeEach(async ({ page }) => {
  uploaded = []
  await logIn(page)
})

test.afterEach(async ({ page }) => {
  for (const name of uploaded) {
    const ids = await idsNamed(page, name)
    if (ids.length > 0) {
      const response = await page.request.post('api/library/items/delete', {
        data: { ids, mode: 'delete' },
      })
      expect(response.ok(), 'delete what the test uploaded').toBe(true)
    }
    expect(await idsNamed(page, name)).toEqual([])
  }
})

test('a picked file is uploaded into the open folder', async ({ page }) => {
  const products = await folderId(page, 'Products')
  await openLibrary(page, `&folder=${products}`)
  const name = `e2e-b2-folder-${Date.now()}.png`
  uploaded.push(name.replace(/\.png$/, ''))
  await pickFiles(page, [png(name, 80, 50)])
  await expect(trayRow(page, name)).toBeVisible()
  await expectDone(page, 1, 60_000)
  const [id] = await idsNamed(page, name.replace(/\.png$/, ''))
  expect(id).toBeGreaterThan(0)
  expect(await folderOf(page, id as number)).toBe(products)
  await expect(page.locator(`[data-mm-tile="${id}"]`)).toBeVisible()
})

test('a picked file in All files goes to Uncategorized, with https file and size URLs behind the TLS proxy', async ({
  page,
}) => {
  // The stack serves WordPress through a TLS-terminating proxy, the way
  // many sites run: anything WordPress builds over plain http shows up here.
  // Chromium upgrades mixed-content images on its own and only warns, so the
  // warnings count as well as the requests.
  const insecure: string[] = []
  page.on('request', (request) => {
    if (request.url().startsWith('http:')) insecure.push(request.url())
  })
  page.on('console', (message) => {
    if (/mixed content/i.test(message.text())) insecure.push(message.text())
  })
  await openLibrary(page)
  const name = `e2e-b2-loose-${Date.now()}.png`
  uploaded.push(name.replace(/\.png$/, ''))
  // Big enough for WordPress to make sub-sizes.
  await pickFiles(page, [png(name, 800, 600)])
  await expectDone(page, 1, 60_000)
  const [id] = await idsNamed(page, name.replace(/\.png$/, ''))
  expect(id).toBeGreaterThan(0)
  expect(await folderOf(page, id as number)).toBe(0)

  const media = await wpJson<{
    source_url: string
    media_details: { sizes: Record<string, { source_url: string }> }
  }>(page.request, 'admin', 'GET', `wp/v2/media/${id}`)
  const sizes = Object.values(media.media_details.sizes)
  expect(sizes.length, 'WordPress made sub-sizes').toBeGreaterThan(1)
  for (const url of [media.source_url, ...sizes.map((s) => s.source_url)]) {
    expect(url).toMatch(/^https:\/\//)
  }
  const tile = page.locator(`[data-mm-tile="${id}"]`)
  await expect(tile).toBeVisible()
  const image = tile.locator('img')
  await expect(image).toHaveJSProperty('complete', true)
  expect(await image.getAttribute('src')).toMatch(/^https:\/\//)
  expect((await image.getAttribute('srcset')) ?? '').not.toContain('http:')
  expect(insecure, 'requests over plain http').toEqual([])
})
