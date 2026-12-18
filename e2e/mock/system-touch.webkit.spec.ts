import { devices } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { openLibraryWithTree } from '../support/settled.ts'
import {
  banner,
  checkStatus,
  scenarioUrl,
  screenTitle,
} from '../support/system.ts'

// The system states' controls by touch on an iPad profile in WebKit, against the
// mock build like grid-touch.webkit.spec.ts (and for the same reasons it
// accepts the proxy's certificate): Check again and a banner's dismiss work
// with a tap, nothing in them is `user-select: none` (it would cut the iPad
// off from its keyboard), and the onboarding scrolls inside itself, never
// the page.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

test('onboarding: a tap checks again; the screen scrolls, not the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 500 })
  await page.goto(scenarioUrl('no-plugin'))
  await expect(screenTitle(page)).toBeFocused()

  const check = page.getByRole('button', { name: 'Check again' })
  expect(
    await check.evaluate((element) => getComputedStyle(element).userSelect),
  ).not.toBe('none')
  await check.tap()
  await expect(checkStatus(page)).toHaveText(/still not found/)

  const screen = page.locator('[data-mm-system-screen]')
  const scroll = await screen.evaluate((element) => ({
    overflow: element.scrollHeight > element.clientHeight,
    page: document.scrollingElement?.scrollHeight ?? 0,
    viewport: window.innerHeight,
  }))
  expect(scroll.overflow, 'the card is taller than this window').toBe(true)
  expect(scroll.page).toBeLessThanOrEqual(scroll.viewport)
})

test('banners: a tap dismisses, and the next banner takes focus', async ({
  page,
}) => {
  await openLibraryWithTree(page, scenarioUrl('author,plugin-update-available'))
  const update = banner(page, 'Plugin update')
  const dismiss = update.getByRole('button', {
    name: 'Dismiss the plugin update notice',
  })
  expect(
    await dismiss.evaluate((element) => getComputedStyle(element).userSelect),
  ).not.toBe('none')
  await dismiss.tap()
  await expect(update).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: 'Dismiss for this session' }),
  ).toBeFocused()
  await page.getByRole('button', { name: 'Dismiss for this session' }).tap()
  await expect(banner(page, 'Your access')).toHaveCount(0)
})
