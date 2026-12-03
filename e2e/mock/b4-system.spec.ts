import { COLOR_SCHEMES, expectNoAxeViolations } from '../support/axe.ts'
import {
  axe,
  banner,
  bannerKinds,
  checkStatus,
  liveRegion,
  openLibrary,
  pollRevNow,
  scenarioUrl,
  screenTitle,
  tiles,
} from '../support/b4-system.ts'
import { expect, test } from '../support/fixtures.ts'

// Track B4 (system states, wave B) against the mock build under
// /wp-upload-mock/: the onboarding and the plugin-state screens with focus
// on load and Check again, the offline banner's countdown and Retry now,
// the rejected app password, the plugin update and Author banners with
// their dismissals (D83), their order, and the loading hairline, in both
// colour schemes with axe on each screen.

// Offline, the app's requests answer 502 and the browser logs each one.
const FAILED_REQUESTS = [
  /Failed to load resource: the server responded with a status of 502/,
]

const ZIP_URL = 'api/library/plugin/download'

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`system states (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('onboarding: focus on the title, the zip, Check again', async ({
      page,
    }, testInfo) => {
      await page.goto(scenarioUrl('no-plugin'))
      const title = screenTitle(page)
      await expect(title).toHaveText(
        'Install the companion plugin to use the media manager',
      )
      await expect(title).toBeFocused()
      await expect(page.locator('[data-mm-keymap-suspended]')).toHaveCount(1)
      // One link, the zip; none to the old upload page (D1c).
      await expect(page.getByRole('link')).toHaveCount(1)
      const zip = page.getByRole('link', { name: 'Download plugin 1.0.0' })
      await expect(zip).toHaveAttribute('href', ZIP_URL)
      const answer = await page.evaluate(async (url) => {
        const response = await fetch(url)
        return {
          status: response.status,
          type: response.headers.get('content-type'),
          disposition: response.headers.get('content-disposition'),
        }
      }, ZIP_URL)
      expect(answer).toEqual({
        status: 200,
        type: 'application/zip',
        disposition: 'attachment; filename="wp-upload-companion-1.0.0.zip"',
      })
      await axe(page, testInfo, colorScheme)

      const check = page.getByRole('button', { name: 'Check again' })
      await check.click()
      await expect(checkStatus(page)).toHaveText(
        /^Checked at \d\d:\d\d · still not found\. Is it in mu-plugins, or activated\?$/,
      )
      await expect(liveRegion(page)).toHaveText(/still not found/)
      await expect(check).toBeFocused()
      await axe(page, testInfo, colorScheme)
    })

    test('outdated: versions, zip and change list, Check again', async ({
      page,
    }, testInfo) => {
      await page.goto(scenarioUrl('plugin-outdated'))
      await expect(screenTitle(page)).toHaveText('Update the companion plugin')
      await expect(screenTitle(page)).toBeFocused()
      await expect(page.getByRole('main')).toContainText('API 1.1 or newer')
      await expect(
        page.getByRole('link', { name: 'Download plugin 1.1.0' }),
      ).toHaveAttribute('href', ZIP_URL)
      await expect(
        page.getByRole('region', { name: 'What’s new' }),
      ).toContainText('Fixes a permission check on folder assignment')
      await axe(page, testInfo, colorScheme)
      await page.getByRole('button', { name: 'Check again' }).click()
      await expect(checkStatus(page)).toHaveText(
        /^Checked at \d\d:\d\d · still version 1\.0\.3\.$/,
      )
    })

    test('too-new and forbidden block with their own screens', async ({
      page,
    }, testInfo) => {
      await page.goto(scenarioUrl('plugin-too-new'))
      await expect(screenTitle(page)).toHaveText('Update this app')
      await expect(screenTitle(page)).toBeFocused()
      await expect(page.getByRole('link')).toHaveCount(0)
      await axe(page, testInfo, colorScheme)

      await page.goto(scenarioUrl('plugin-forbidden'))
      await expect(screenTitle(page)).toHaveText(
        'This app needs a WordPress Editor account',
      )
      await expect(screenTitle(page)).toBeFocused()
      await expect(page.getByRole('main')).toContainText('Editor role')
      await axe(page, testInfo, colorScheme)
    })

    test('WordPress unreachable and the rejected app password at start', async ({
      page,
    }, testInfo) => {
      await page.goto(scenarioUrl('wp-unreachable'))
      await expect(screenTitle(page)).toHaveText('WordPress is unreachable')
      await axe(page, testInfo, colorScheme)
      await page.goto(scenarioUrl('wp-auth-failed'))
      await expect(screenTitle(page)).toHaveText(
        'WordPress rejected the app password',
      )
      await axe(page, testInfo, colorScheme)
    })

    test('the update notice stays dismissed until the bundled version changes', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, scenarioUrl('plugin-update-available'))
      await expect.poll(() => bannerKinds(page)).toEqual(['update'])
      const notice = banner(page, 'Plugin update')
      await expect(notice).toContainText(
        'Companion plugin 1.0.1 is available. This site has 1.0.0.',
      )
      const toggle = notice.getByRole('button', { name: 'What’s new' })
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(notice).toContainText(
        'Faster Uncategorized counts on large libraries.',
      )
      await axe(page, testInfo, colorScheme)

      await notice
        .getByRole('button', { name: 'Dismiss the plugin update notice' })
        .click()
      await expect(notice).toHaveCount(0)
      await expect(page.locator('[role="gridcell"]:focus')).toHaveCount(1)
      await page.reload()
      await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
      await expect(notice).toHaveCount(0)
      // An older dismissal doesn't hide a newer bundle.
      await page.evaluate(() =>
        localStorage.setItem('wpu-mm-plugin-update-dismissed', '1.0.0'),
      )
      await page.reload()
      await expect(notice).toBeVisible({ timeout: 20_000 })
    })

    test('an older plugin without faceted counts gets the notice too', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, scenarioUrl('no-facets-controls'))
      await expect(banner(page, 'Plugin update')).toContainText(
        'The companion plugin lacks features this app can use (filter counts that follow the other active filters).',
      )
      await axe(page, testInfo, colorScheme)
    })

    test('the Author banner stays dismissed for the session', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, scenarioUrl('author'))
      const author = banner(page, 'Your access')
      await expect(author).toContainText('You’re signed in as an Author.')
      await axe(page, testInfo, colorScheme)
      await author
        .getByRole('button', { name: 'Dismiss for this session' })
        .click()
      await expect(author).toHaveCount(0)
      await page.reload()
      await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
      await expect(author).toHaveCount(0)
    })

    test.describe('offline', () => {
      test.use({ allowedConsoleErrors: FAILED_REQUESTS })

      test('counts down, retries now, and goes when WordPress is back', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        await page.evaluate(() => window.__wpuMock?.goOffline())
        await pollRevNow(page)
        const offline = banner(page, 'Connection problem')
        await expect(offline).toContainText(
          'Can’t reach WordPress. You’re browsing the copy loaded earlier; uploads and edits are paused until the connection is back',
        )
        await expect(liveRegion(page)).toHaveText(
          'Can’t reach WordPress. Uploads and edits are paused.',
        )
        const label = page.locator('[data-mm-retry-label]')
        await expect(label).toHaveText(/^Retrying in 1[45] s$/)
        const first = Number(/\d+/.exec((await label.textContent()) ?? '')?.[0])
        await expect(label).toHaveText(`Retrying in ${first - 1} s`)
        await axe(page, testInfo, colorScheme)

        const retry = offline.getByRole('button', { name: 'Retry now' })
        await retry.click()
        await expect(label).toHaveText(
          /^Still offline · retrying in (29|30) s$/,
        )
        await expect(liveRegion(page)).toHaveText('Still offline')
        // The cached grid keeps working.
        await expect(tiles(page).first()).toBeVisible()

        await page.evaluate(() => window.__wpuMock?.goOnline())
        await retry.click()
        await expect(offline).toHaveCount(0)
        await expect(liveRegion(page)).toHaveText(
          'Connected to WordPress again',
        )
      })

      test('a rejected app password mid-session has its own wording', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        await page.evaluate(() =>
          window.__wpuMockSystem?.rejectAppPassword(true),
        )
        await pollRevNow(page)
        const offline = banner(page, 'Connection problem')
        await expect(offline).toContainText(
          'WordPress rejected the app password.',
        )
        await expect(offline).toContainText('Ask an administrator')
        await expect(liveRegion(page)).toHaveText(
          'WordPress rejected the app password. Uploads and edits are paused.',
        )
        await axe(page, testInfo, colorScheme)
      })

      test('banners stack offline, update, Author; a dismiss hands focus on', async ({
        page,
      }, testInfo) => {
        await openLibrary(page, scenarioUrl('author,plugin-update-available'))
        await page.evaluate(() => window.__wpuMock?.goOffline())
        await pollRevNow(page)
        await expect(banner(page, 'Connection problem')).toBeVisible()
        expect(await bannerKinds(page)).toEqual(['offline', 'update', 'author'])
        await axe(page, testInfo, colorScheme)
        await page
          .getByRole('button', { name: 'Dismiss the plugin update notice' })
          .click()
        await expect(
          page.getByRole('button', { name: 'Dismiss for this session' }),
        ).toBeFocused()
        expect(await bannerKinds(page)).toEqual(['offline', 'author'])
      })
    })

    test('the hairline shows while a view first loads, static under reduced motion', async ({
      page,
    }, testInfo) => {
      await page.goto(scenarioUrl('loading'))
      const hairline = page.getByRole('progressbar', {
        name: 'Loading this view',
      })
      await expect(hairline).toBeVisible({ timeout: 20_000 })
      await expectNoAxeViolations(page, testInfo, {
        colorScheme,
        exclude: ['[data-mock-devtools]'],
      })
      await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
      await expect(hairline).toHaveCount(0, { timeout: 10_000 })
      // No spinner in the content.
      await expect(page.locator('.mantine-Loader-root')).toHaveCount(0)

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page
        .getByRole('radiogroup', { name: 'Type' })
        .getByRole('radio', { name: /^Video/ })
        .click()
      await expect(hairline).toBeVisible()
      const animation = await hairline
        .locator('div')
        .evaluate((bar) => getComputedStyle(bar).animationName)
      expect(animation).toBe('none')
      await expect(hairline).toHaveCount(0, { timeout: 10_000 })
    })
  })
}

declare global {
  interface Window {
    __wpuMock?: { goOffline(): void; goOnline(): void }
    __wpuMockSystem?: { rejectAppPassword(rejected: boolean): void }
  }
}
