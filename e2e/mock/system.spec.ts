import { animationsFinished } from '../support/animations.ts'
import { expectNoAxeViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { scenarioUrl, tiles } from '../support/system.ts'

// The system states against the mock build under
// /wp-upload-mock/: the loading hairline, which only a real browser shows
// under reduced motion. The screens and banners are in
// features/system/*.browser.spec.tsx and app/boot/Boot.browser.spec.tsx;
// their axe checks are in axe-sweep.spec.ts.

const AXE_EXCLUDE = ['[data-mock-devtools]']

test('the hairline shows while a view first loads, static under reduced motion', async ({
  page,
}, testInfo) => {
  // Each load shows the hairline for the scenario's 2.5 s read latency, too
  // short for axe in both schemes: the first load is checked in dark, the
  // second in light.
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(scenarioUrl('loading'))
  const hairline = page.getByRole('progressbar', {
    name: 'Loading this view',
  })
  await expect(hairline).toBeVisible({ timeout: 20_000 })
  await expectNoAxeViolations(page, testInfo, {
    colorScheme: 'dark',
    exclude: AXE_EXCLUDE,
  })
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  await expect(hairline).toHaveCount(0, { timeout: 10_000 })
  // No spinner in the content.
  await expect(page.locator('.mantine-Loader-root')).toHaveCount(0)

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  // Let the theme switch settle before the next load starts.
  await expect(page.locator('html')).toHaveAttribute(
    'data-mantine-color-scheme',
    'light',
  )
  await animationsFinished(page)
  await page
    .getByRole('radiogroup', { name: 'Type' })
    .getByRole('radio', { name: /^Video/ })
    .click()
  await expect(hairline).toBeVisible()
  const animation = await hairline
    .locator('div')
    .evaluate((bar) => getComputedStyle(bar).animationName)
  expect(animation).toBe('none')
  await expectNoAxeViolations(page, testInfo, {
    colorScheme: 'light',
    exclude: AXE_EXCLUDE,
  })
  await expect(hairline).toHaveCount(0, { timeout: 10_000 })
})
