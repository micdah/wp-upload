import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { openLibraryWithTree } from '../support/settled.ts'
import { axe, banner, scenarioUrl } from '../support/system.ts'

// The plugin update icon in the built app: axe on the popover and on the
// phone's
// More entry and dialog in both schemes, the icon outliving a dismissed
// banner, and the tablet toolbar's fit. The behaviour (content, Esc, focus,
// keys) is in features/system/updateIcon.browser.spec.tsx.

const LABEL = 'Plugin update available'

function updateButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: LABEL })
}

test.describe('plugin update icon', () => {
  test('stays after the banner is dismissed; the popover passes axe', async ({
    page,
  }, testInfo) => {
    await openLibraryWithTree(page, scenarioUrl('plugin-update-available'))
    const button = updateButton(page)
    // After the theme toggle, where the account menu follows when signed in.
    expect(
      await button.evaluate(
        (element) => element.previousElementSibling?.ariaLabel,
      ),
    ).toMatch(/^(Light|Dark) theme$/)
    await banner(page, 'Plugin update')
      .getByRole('button', { name: 'Dismiss the plugin update notice' })
      .click()
    await expect(button).toBeVisible()

    await button.click()
    await expect(
      page
        .getByRole('dialog', { name: LABEL })
        .getByRole('button', { name: 'Close' }),
    ).toBeFocused()
    await axe(page, testInfo)
  })

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('the More entry and its dialog pass axe', async ({
      page,
    }, testInfo) => {
      await openLibraryWithTree(page, scenarioUrl('plugin-update-available'))
      await page.getByRole('button', { name: 'More' }).click()
      const item = page.getByRole('menuitem', { name: `${LABEL}…` })
      await expect(item).toBeVisible()
      await axe(page, testInfo)

      await item.click()
      await expect(page.getByRole('dialog', { name: LABEL })).toContainText(
        'Companion plugin 1.0.1 is available.',
      )
      await axe(page, testInfo)
    })
  })
})

test('the tablet toolbar keeps the icon on one row', async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1194 })
  await openLibraryWithTree(page, scenarioUrl('plugin-update-available'))
  await expect(updateButton(page)).toBeVisible()
  const overflow = await page
    .getByRole('banner')
    .evaluate((toolbar) => toolbar.scrollWidth - toolbar.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})
