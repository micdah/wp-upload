import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { openLibrary as openSettled } from '../support/settled.ts'

// The grid's filters, sort and search against the server and the stack's
// WordPress (the `small` seed: landscape images, some without alt text, at
// least one video and one PDF). Every choice lands in the URL, and the grid
// shows what the server answers for it.

function tiles(page: Page): Locator {
  return page.getByRole('gridcell')
}

function filterBar(page: Page): Locator {
  return page.getByRole('group', { name: 'Filters' })
}

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

// The type filter is one radio group.
function typeSegment(page: Page, name: RegExp): Locator {
  return filterBar(page)
    .getByRole('radiogroup', { name: 'Type' })
    .getByRole('radio', { name })
}

async function openLibrary(page: Page): Promise<void> {
  await openSettled(page)
  // The type segments show once the folder's counts are in.
  await expect(typeSegment(page, /^All/)).toBeVisible({ timeout: 20_000 })
}

test.beforeEach(async ({ page }) => {
  await logIn(page)
})

test('the grid shows WordPress’s thumbnails and sums up the library', async ({
  page,
}) => {
  await openLibrary(page)
  await expect(
    page.locator('[data-mm-tile] img[data-loaded]').first(),
  ).toBeAttached({ timeout: 15_000 })
  await expect(page.locator('[data-mm-summary]')).toHaveText(
    /^[\d,]+ items? · [\d.]+ (B|kB|MB|GB)$/,
  )
})

test('filters by type, missing alt, the + Filter menu, sort and search, all in the URL', async ({
  page,
}) => {
  await openLibrary(page)
  const bar = filterBar(page)

  // Type segments: Video narrows the grid to videos (duration badges).
  const video = typeSegment(page, /^Video/)
  await video.click()
  await expect.poll(() => param(page, 'type')).toBe('video')
  await expect(video).toHaveAttribute('aria-checked', 'true')
  await expect(
    tiles(page).first().locator('[data-badge="duration"]'),
  ).toBeVisible()

  // Documents replaces it: the PDF shows its page count.
  await typeSegment(page, /^Documents/).click()
  await expect.poll(() => param(page, 'type')).toBe('document')
  await expect(video).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('[data-badge="pages"]').first()).toBeVisible()
  // Arrows move within the group (Documents is the last segment).
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => param(page, 'type')).toBeNull()
  await expect(typeSegment(page, /^All/)).toBeFocused()

  // Missing alt: every tile then has the Alt badge.
  const missing = bar.getByRole('button', { name: /^Missing alt/ })
  await missing.click()
  await expect.poll(() => param(page, 'alt')).toBe('missing')
  await expect(tiles(page).first().locator('[data-badge="alt"]')).toBeVisible()
  await missing.click()
  await expect.poll(() => param(page, 'alt')).toBeNull()

  // Clear all: only with a filter on; clears them all at once.
  const clearAll = bar.getByRole('button', { name: 'Clear all filters' })
  await expect(clearAll).toBeHidden()
  await typeSegment(page, /^Images/).click()
  await missing.click()
  await expect.poll(() => param(page, 'alt')).toBe('missing')
  await expect(clearAll).toBeVisible()
  await clearAll.click()
  await expect.poll(() => param(page, 'type')).toBeNull()
  expect(param(page, 'alt')).toBeNull()
  await expect(clearAll).toBeHidden()

  // + Filter: orientation, as a removable chip.
  await bar.getByRole('button', { name: /^Filter$/ }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Landscape' }).click()
  await expect.poll(() => param(page, 'orient')).toBe('landscape')
  const chip = bar.getByRole('button', { name: 'Remove filter: Landscape' })
  await expect(chip).toBeVisible()
  await chip.click()
  await expect.poll(() => param(page, 'orient')).toBeNull()

  // Sort.
  await page.getByRole('button', { name: 'Sort: Newest' }).click()
  await page.getByRole('menuitem', { name: 'Oldest' }).click()
  await expect.poll(() => param(page, 'sort')).toBe('date-asc')
  await expect(page.getByRole('button', { name: 'Sort: Oldest' })).toBeVisible()

  // Search, debounced; nothing matches → Clear filters.
  const search = page.getByRole('searchbox', { name: 'Search media' })
  await search.fill('zz-nothing-matches-this-zz')
  await expect.poll(() => param(page, 'q')).toBe('zz-nothing-matches-this-zz')
  await expect(
    page.getByRole('heading', { name: 'No media matches' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect.poll(() => param(page, 'q')).toBeNull()
  await expect(search).toHaveValue('')
  await expect(tiles(page).first()).toBeVisible()
  // Sort isn't a filter: it stays.
  expect(param(page, 'sort')).toBe('date-asc')

  // The ✕ in the box clears the search and keeps focus there.
  await search.fill('a')
  await expect.poll(() => param(page, 'q')).toBe('a')
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect.poll(() => param(page, 'q')).toBeNull()
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
})
