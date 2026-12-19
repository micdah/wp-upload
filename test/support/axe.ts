import AxeBuilder from '@axe-core/playwright'
import type { Page, TestInfo } from '@playwright/test'
import { animationsFinished } from './animations.ts'
import { expect } from './fixtures.ts'
import { appSettled, overlaysOpaque } from './settled.ts'

// Axe for the accessibility sweep (a11y/axe-sweep.spec.ts): every screen is checked in both
// colour schemes. The sweep runs in the light scheme (Playwright's default), and each
// checkpoint checks both:
//
//   await expectNoAxeViolationsInBothSchemes(page, testInfo)
//
// The full results are attached to the test report as JSON either way.

export const COLOR_SCHEMES = ['light', 'dark'] as const
export type ColorScheme = (typeof COLOR_SCHEMES)[number]

// WCAG 2.0, 2.1 and 2.2 rules at levels A and AA.
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

export type AxeOptions = {
  colorScheme?: ColorScheme
  // CSS selectors to leave out, e.g. a third-party widget the app can't fix.
  exclude?: string[]
  // Axe rule ids to skip, each with a reason in the calling spec.
  disableRules?: string[]
}

export function makeAxeBuilder(page: Page, options: AxeOptions = {}) {
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS)
  for (const selector of options.exclude ?? []) {
    builder = builder.exclude(selector)
  }
  if (options.disableRules?.length) {
    builder = builder.disableRules(options.disableRules)
  }
  return builder
}

// Switches the page to the colour scheme (prefers-color-scheme), runs axe and
// fails on any violation. The app follows the system scheme by default, so the
// emulated media query selects the theme.
export async function expectNoAxeViolations(
  page: Page,
  testInfo: TestInfo,
  options: AxeOptions = {},
): Promise<void> {
  const colorScheme = options.colorScheme ?? 'light'
  await page.emulateMedia({ colorScheme })
  const results = await withReducedMotion(page, () =>
    makeAxeBuilder(page, options).analyze(),
  )
  await testInfo.attach(`axe-${colorScheme}.json`, {
    body: JSON.stringify(results, null, 2),
    contentType: 'application/json',
  })
  const summary = results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact,
    targets: violation.nodes.map((node) => node.target.join(' ')),
  }))
  expect(summary, `axe violations (${colorScheme})`).toEqual([])
}

// Runs `check` with prefers-reduced-motion: reduce, then restores what the
// page had. Axe must measure final colours, but a hover tooltip (openDelay
// 400 ms, then a fade) can start opening while axe runs, and a half-faded
// tooltip fails color-contrast. With reduced motion, Mantine's
// transitions (theme.respectReducedMotion) have no duration, so a tooltip that
// opens shows its final colours at once. The app's reduced-motion rules only
// shorten or stop motion; the colours axe checks stay the same.
async function withReducedMotion<T>(
  page: Page,
  check: () => Promise<T>,
): Promise<T> {
  const reducedBefore = await page.evaluate(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  try {
    return await check()
  } finally {
    await page.emulateMedia({ reducedMotion: reducedBefore ? 'reduce' : null })
  }
}

// Axe in each scheme, then back to light, the scheme every flow runs in. The
// app settles first (settled.ts), and the fade or transition the last step
// started and the theme switch finish, so axe measures final colours.
export async function expectNoAxeViolationsInBothSchemes(
  page: Page,
  testInfo: TestInfo,
  options: Omit<AxeOptions, 'colorScheme'> = {},
): Promise<void> {
  await appSettled(page)
  await withReducedMotion(page, async () => {
    await animationsFinished(page)
    await overlaysOpaque(page)
    for (const colorScheme of COLOR_SCHEMES) {
      if (colorScheme !== 'light') {
        await page.emulateMedia({ colorScheme })
        await expect(page.locator('html')).toHaveAttribute(
          'data-mantine-color-scheme',
          colorScheme,
        )
        await animationsFinished(page)
        await overlaysOpaque(page)
      }
      await expectNoAxeViolations(page, testInfo, { ...options, colorScheme })
    }
  })
  await page.emulateMedia({ colorScheme: 'light' })
}
