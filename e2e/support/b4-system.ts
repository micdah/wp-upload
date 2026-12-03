import type { Locator, Page, TestInfo } from '@playwright/test'
import { type ColorScheme, expectNoAxeViolations } from './axe.ts'
import { expect } from './fixtures.ts'

// Helpers for track B4's system states (onboarding, plugin-state screens,
// banners) in the mock and live projects.

export const LIBRARY = './?view=library'

/** The library with these `?mock-scenario=` ids (mock project). */
export function scenarioUrl(scenario: string): string {
  return `${LIBRARY}&mock-scenario=${scenario}`
}

export function tiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

/**
 * The library with its grid and folder tree loaded: a test that then takes
 * WordPress away gets one failed probe, not also the column's tree request
 * (which would start the offline banner a back-off step later).
 */
export async function openLibrary(page: Page, url = LIBRARY): Promise<void> {
  await page.goto(url)
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('tree', { name: 'Folders' })).toBeVisible()
}

/** A system screen's title (the page's one h1). */
export function screenTitle(page: Page): Locator {
  return page.getByRole('heading', { level: 1 })
}

export function banner(page: Page, name: string): Locator {
  return page.getByRole('region', { name })
}

/** The banners in the row, top to bottom, by kind. */
export async function bannerKinds(page: Page): Promise<string[]> {
  return page
    .locator('[data-mm-banner]')
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-mm-banner') ?? ''),
    )
}

export function liveRegion(page: Page): Locator {
  return page.locator('[data-mm-live-region]')
}

export function checkStatus(page: Page): Locator {
  return page.locator('[data-mm-check-status]')
}

/**
 * Makes TanStack Query refetch on "focus" now, so the rev poll probes at
 * once instead of in 15 s (it listens for `visibilitychange` on window).
 */
export async function pollRevNow(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
}

/** Axe after fades settle, without the mock's own scenario switcher. */
export async function axe(
  page: Page,
  testInfo: TestInfo,
  colorScheme: ColorScheme,
): Promise<void> {
  await page.waitForTimeout(400)
  await expectNoAxeViolations(page, testInfo, {
    colorScheme,
    exclude: ['[data-mock-devtools]'],
  })
}
