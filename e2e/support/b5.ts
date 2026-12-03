import type { Locator, Page, TestInfo } from '@playwright/test'
import { COLOR_SCHEMES, expectNoAxeViolations } from './axe.ts'
import { expect, test } from './fixtures.ts'

// Track B5's shortcut sheet (`?`) and command palette (Mod+K) end to end
// (system.md §4), shared by the mock and live projects. Every flow runs in
// both colour schemes, with axe on the open sheet and palette:
//
// - the sheet opens with `?`, lists the keymap, closes with Esc and gives
//   focus back to the tile;
// - the palette opens with Mod+K and runs an action (Larger thumbnails),
//   goes to a nested folder (its parent path as the hint), and opens a media
//   item the type filter hides (the filter is cleared, detail mode opens).
//
// Nothing here changes the library: the URL is the only state touched.

export type B5Options = {
  // Runs before each test, e.g. logging in for the live project.
  prepare?: (page: Page) => Promise<void>
  // Elements axe should skip (the mock's dev scenario switcher).
  axeExclude?: string[]
  // A folder two levels down, and its parent path as the palette shows it.
  nestedFolder: { name: string; path: string }
  // A PDF to search for while `?type=video` hides it.
  hiddenPdf: { query: string; name: RegExp }
}

const LIBRARY = './?view=library'

function tiles(page: Page): Locator {
  return page.getByRole('gridcell')
}

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

async function openLibrary(page: Page, query = ''): Promise<Locator> {
  await page.goto(`${LIBRARY}${query}`)
  const tile = tiles(page).first()
  await expect(tile).toBeVisible({ timeout: 20_000 })
  // A click focuses the tile (D75), so the keys reach the keymap.
  await tile.click()
  await expect(tile).toBeFocused()
  return tile
}

async function axe(
  page: Page,
  testInfo: TestInfo,
  options: B5Options,
  colorScheme: (typeof COLOR_SCHEMES)[number],
): Promise<void> {
  // Let the dialog's fade settle, so axe measures final colours.
  await page.waitForTimeout(400)
  await expectNoAxeViolations(page, testInfo, {
    colorScheme,
    exclude: options.axeExclude,
  })
}

function combobox(page: Page): Locator {
  return page.getByRole('combobox', {
    name: 'Search actions, folders and media',
  })
}

async function openPalette(page: Page): Promise<Locator> {
  await page.keyboard.press('ControlOrMeta+k')
  const input = combobox(page)
  await expect(input).toBeFocused()
  return input
}

/** The option the combobox points at (aria-activedescendant). */
async function expectActive(page: Page, option: Locator): Promise<void> {
  const id = await option.getAttribute('id')
  await expect(combobox(page)).toHaveAttribute(
    'aria-activedescendant',
    id ?? '',
  )
}

export function defineB5Tests(options: B5Options): void {
  for (const colorScheme of COLOR_SCHEMES) {
    test.describe(`shortcut sheet and palette (${colorScheme})`, () => {
      test.use({ colorScheme })

      test.beforeEach(async ({ page }) => {
        await options.prepare?.(page)
      })

      test('the ? sheet lists the keymap, closes with Esc and returns focus', async ({
        page,
      }, testInfo) => {
        const tile = await openLibrary(page)
        await page.keyboard.press('?')
        const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
        await expect(sheet).toBeVisible()
        const move = sheet
          .locator('div', {
            has: page.getByText('Move focus', { exact: true }),
          })
          .last()
        await expect(move.locator('kbd')).toHaveText(['←', '→', '↑', '↓'])
        await expect(sheet.getByText('(detail)').first()).toBeVisible()
        await expect(
          sheet.getByRole('heading', { name: 'Mouse' }),
        ).toBeVisible()
        await axe(page, testInfo, options, colorScheme)

        await page.keyboard.press('Escape')
        await expect(sheet).toBeHidden()
        await expect(tile).toBeFocused()
      })

      test('the palette runs an action after closing', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        const input = await openPalette(page)
        const dialog = page.getByRole('dialog', { name: 'Command palette' })
        await expect(dialog.getByRole('option').first()).toBeVisible()
        await axe(page, testInfo, options, colorScheme)

        await input.fill('larg')
        const larger = dialog.getByRole('option', {
          name: /^Larger thumbnails/,
        })
        await expectActive(page, larger)
        await page.keyboard.press('Enter')
        await expect(dialog).toBeHidden()
        await expect.poll(() => param(page, 'density')).toBe('3')
      })

      test('the palette goes to a folder by its name', async ({ page }) => {
        await openLibrary(page)
        const input = await openPalette(page)
        await input.fill(options.nestedFolder.name)
        const dialog = page.getByRole('dialog', { name: 'Command palette' })
        const folder = dialog.getByRole('option', {
          name: new RegExp(`^${options.nestedFolder.name}`),
        })
        await expect(folder).toContainText(options.nestedFolder.path)
        await expectActive(page, folder)
        await page.keyboard.press('Enter')
        await expect(dialog).toBeHidden()
        await expect.poll(() => param(page, 'folder')).toMatch(/^[1-9][0-9]*$/)
      })

      test('the palette opens a media item a filter hides', async ({
        page,
      }, testInfo) => {
        await openLibrary(page, '&type=video')
        const input = await openPalette(page)
        await input.fill(options.hiddenPdf.query)
        const dialog = page.getByRole('dialog', { name: 'Command palette' })
        const media = dialog.getByRole('option', {
          name: options.hiddenPdf.name,
        })
        await expect(media).toBeVisible({ timeout: 10_000 })
        await expect(dialog.getByText('Media', { exact: true })).toBeVisible()
        await axe(page, testInfo, options, colorScheme)
        await media.click()
        await expect(dialog).toBeHidden()
        await expect.poll(() => param(page, 'item')).toMatch(/^[1-9][0-9]*$/)
        expect(param(page, 'type')).toBeNull()
      })
    })
  }
}
