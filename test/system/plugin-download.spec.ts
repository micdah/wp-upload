import { readFile } from 'node:fs/promises'
import type { Download, Locator, Page } from '@playwright/test'
import {
  pluginMissing,
  pluginUpdateAvailable,
  stubBootstrap,
} from '../support/bootstrap-stub.ts'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { appSettled, openLibraryWithTree } from '../support/settled.ts'

// The companion plugin zip the app bundles, downloaded from the places the UI offers it: the
// onboarding screen and the update banner. The stack's plugin is current, so bootstrap is
// stubbed into those states; the zip itself comes from the real app.

test.beforeEach(async ({ page }) => {
  await logIn(page)
})

/** Clicks the link and checks that a zip of the version the link names arrives. */
async function expectZipDownload(page: Page, link: Locator): Promise<void> {
  const version = (await link.textContent())?.trim().split(' ').at(-1)
  expect(version, 'the link names a version').toMatch(/^\d+\.\d+\.\d+/)
  const downloading = page.waitForEvent('download')
  await link.click()
  const download: Download = await downloading
  expect(download.suggestedFilename()).toBe(
    `wp-upload-companion-${version}.zip`,
  )
  const bytes = await readFile(await download.path())
  // A zip archive's signature.
  expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK')
}

test('the plugin zip downloads from the onboarding screen', async ({
  page,
}) => {
  await stubBootstrap(page, pluginMissing)
  await page.goto('./')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Install the companion plugin to use the media manager',
    { timeout: 20_000 },
  )
  await appSettled(page)

  await expectZipDownload(
    page,
    page.getByRole('link', { name: /^Download plugin / }),
  )
  // The download didn't navigate the page away.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('the plugin zip downloads from the update banner', async ({ page }) => {
  await stubBootstrap(page, pluginUpdateAvailable)
  await openLibraryWithTree(page)
  const banner = page.getByRole('region', { name: 'Plugin update' })

  await expectZipDownload(
    page,
    banner.getByRole('link', { name: /^Download plugin / }),
  )
  await expect(banner).toBeVisible()
})
