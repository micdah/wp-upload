import { readFile } from 'node:fs/promises'
import type { Download, Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openLibraryWithTree } from './settled.ts'
import { banner, scenarioUrl, screenTitle } from './system.ts'

// Every place the UI downloads from works in the mock: the
// plugin zip on the onboarding screen and the update banner (`<a download>`,
// which Chromium fetches past the service worker; mocks/downloads.ts),
// detail's Download link, and the inspector's Download (a hidden frame).
// Shared by system-plugin-download.spec.ts (Chromium) and its WebKit twin; not a
// spec itself.

async function downloaded(
  page: Page,
  click: () => Promise<void>,
): Promise<Download> {
  const download = page.waitForEvent('download')
  await click()
  return download
}

async function bytesOf(download: Download): Promise<Buffer> {
  return readFile(await download.path())
}

export function downloadFlows(): void {
  test('the plugin zip downloads from the onboarding screen', async ({
    page,
  }) => {
    await page.goto(scenarioUrl('no-plugin'))
    await expect(screenTitle(page)).toBeVisible({ timeout: 20_000 })
    const download = await downloaded(page, () =>
      page.getByRole('link', { name: 'Download plugin 1.0.0' }).click(),
    )
    expect(download.suggestedFilename()).toBe('wp-upload-companion-1.0.0.zip')
    // A zip archive's signature.
    expect((await bytesOf(download)).subarray(0, 2).toString()).toBe('PK')
    await expect(screenTitle(page)).toBeVisible()
  })

  test('the plugin zip downloads from the update banner', async ({ page }) => {
    await openLibraryWithTree(page, scenarioUrl('plugin-update-available'))
    const link = banner(page, 'Plugin update').getByRole('link', {
      name: /^Download plugin \d/,
    })
    const version = (await link.textContent())?.split(' ').at(-1)
    const download = await downloaded(page, () => link.click())
    expect(download.suggestedFilename()).toBe(
      `wp-upload-companion-${version}.zip`,
    )
  })

  test("an item downloads from detail's bar and the inspector", async ({
    page,
  }) => {
    await openLibraryWithTree(page, scenarioUrl('normal'))
    await page.locator('[data-mm-tile]').first().dblclick()
    const detail = page.getByRole('region', { name: 'Detail' })
    const bar = detail.getByRole('link', { name: 'Download' }).first()
    await expect(bar).toBeVisible()
    const fromBar = await downloaded(page, () => bar.click())
    expect(fromBar.suggestedFilename()).toMatch(/\.\w+$/)
    expect((await bytesOf(fromBar)).length).toBeGreaterThan(0)
    // Still on detail: the download didn't navigate the page away.
    await expect(bar).toBeVisible()

    const fromInspector = await downloaded(page, () =>
      page
        .getByTestId('item-actions')
        .getByRole('button', { name: 'Download' })
        .click(),
    )
    expect(fromInspector.suggestedFilename()).toBe(fromBar.suggestedFilename())
  })
}
