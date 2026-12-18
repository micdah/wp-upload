import type { APIRequestContext } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import {
  breadcrumbSegments,
  folderColumn,
  openLibraryAt,
  typeCount,
} from '../support/library.ts'
import { mediaTiles, tileById, toast } from '../support/trash.ts'
import {
  expectDone,
  forgetServerUploads,
  pickFiles,
  png,
} from '../support/upload.ts'
import { useVariant } from '../support/variants.ts'
import {
  deleteMediaNamed,
  leaveApp,
  mediaNamed,
  uniqueName,
  wp,
} from '../support/wordpress.ts'

// The app on a site where FileBird is installed but not active (the stack
// hides it from the active plugins; its data stays). The plugin then reports
// no folders and refuses folder routes, so the app shows none, and counts and
// uploads work without FileBird's tables.

type TypeCounts = {
  All: number
  Images: number
  Video: number
  Audio: number
  Documents: number
}

/**
 * Every attachment WordPress lists, counted by the top-level type of its
 * MIME type. (WordPress's own `media_type` filter only knows the types the
 * site allows uploading, which leaves out the seed's SVGs.)
 */
async function wordpressTypeCounts(
  request: APIRequestContext,
): Promise<TypeCounts> {
  const counts: TypeCounts = {
    All: 0,
    Images: 0,
    Video: 0,
    Audio: 0,
    Documents: 0,
  }
  for (let page = 1; ; page++) {
    const response = await wp(
      request,
      'admin',
      'GET',
      `wp/v2/media?per_page=100&page=${page}&status=inherit,private&_fields=mime_type`,
    )
    expect(response.ok()).toBe(true)
    for (const { mime_type } of (await response.json()) as {
      mime_type: string
    }[]) {
      const kind = mime_type.split('/')[0]
      counts.All++
      if (kind === 'image') counts.Images++
      else if (kind === 'video') counts.Video++
      else if (kind === 'audio') counts.Audio++
      else counts.Documents++
    }
    if (page >= Number(response.headers()['x-wp-totalpages'])) {
      return counts
    }
  }
}

// Variant switches and an upload take longer than the default.
test.describe.configure({ timeout: 120_000 })

test.describe('without FileBird', () => {
  useVariant({ filebird: 'off' })

  test('shows no folders, says why M can’t move, and counts what WordPress counts', async ({
    page,
  }, testInfo) => {
    await openLibraryAt(page, '')
    await expect(folderColumn(page)).toHaveCount(0)
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Folders' }),
    ).toHaveCount(0)
    await expect(breadcrumbSegments(page)).toHaveText(['All files'])

    const expected = await wordpressTypeCounts(page.request)
    const shown: Partial<TypeCounts> = {}
    for (const label of Object.keys(expected) as (keyof TypeCounts)[]) {
      shown[label] = await typeCount(page, label)
    }
    expect(shown).toEqual(expected)
    await expectNoAxeViolationsInBothSchemes(page, testInfo)

    const tile = mediaTiles(page).first()
    await tile.click()
    await expect(tile).toBeFocused()
    await page.keyboard.press('m')
    await expect(
      toast(page, 'Folders need the FileBird plugin on your WordPress site.'),
    ).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('an upload lands in the library, in no folder', async ({ page }) => {
    const name = uniqueName('nofilebird')
    try {
      await openLibraryAt(page, '')
      await pickFiles(page, [png(`${name}.png`, 80, 50)])
      await expectDone(page, 1, 60_000)
      const [id] = await mediaNamed(page.request, name)
      expect(id, 'WordPress has the upload').toBeGreaterThan(0)
      await expect(tileById(page, id as number)).toBeVisible()
      const response = await page.request.get(`api/library/items?ids=${id}`)
      const { items } = (await response.json()) as {
        items: { folder: number | null }[]
      }
      expect(items[0]?.folder).toBeNull()
    } finally {
      await leaveApp(page)
      await forgetServerUploads(page.request)
      await deleteMediaNamed(page.request, name)
    }
  })
})
