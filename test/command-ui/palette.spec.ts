import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { openLibrary } from '../support/settled.ts'

// The command palette's media search goes to the server, which searches the
// whole library: it finds the `small` seed's "Annual report" PDF while the
// grid's type filter hides it, and opening it clears that filter.

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

function combobox(page: Page): Locator {
  return page.getByRole('combobox', {
    name: 'Search actions, folders and media',
  })
}

test.beforeEach(async ({ page }) => {
  await logIn(page)
})

test('the palette opens a media item a filter hides', async ({ page }) => {
  await openLibrary(page, 'type=video')
  const tile = page.getByRole('gridcell').first()
  // A click focuses the tile, so the keys reach the keymap.
  await tile.click()
  await expect(tile).toBeFocused()
  await page.keyboard.press('ControlOrMeta+k')
  const input = combobox(page)
  await expect(input).toBeFocused()

  await input.fill('annual report')
  const dialog = page.getByRole('dialog', { name: 'Command palette' })
  const media = dialog.getByRole('option', { name: /^annual.report/i })
  await expect(media).toBeVisible({ timeout: 10_000 })
  await expect(dialog.getByText('Media', { exact: true })).toBeVisible()
  await media.click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => param(page, 'item')).toMatch(/^[1-9][0-9]*$/)
  expect(param(page, 'type')).toBeNull()
})
