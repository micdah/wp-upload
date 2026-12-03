import type { Page } from '@playwright/test'
import { COLOR_SCHEMES } from '../support/axe.ts'
import {
  axe,
  boxOf,
  canvas,
  expectCanvasOpen,
  openEditorOn,
  panelButton,
  saveButton,
  tile,
  tiles,
} from '../support/b1.ts'
import { expect, test } from '../support/fixtures.ts'

// M4 fixes D86 and D87 against the mock build: with unsaved edits, another
// folder (the palette's Go to folder; the tree is inert under the canvas)
// and the browser's Back ask "Discard your edits?" first. Keep editing
// stays put, Discard goes. The canvas covers the filter bar.

/** portrait-cornelia-bu-chse-337.jpg, 1572 × 1179. */
const PORTRAIT = 1003
/** "Spring campaign" (Blog / 2026). */
const SPRING = '7'
const AXE_EXCLUDE = ['[data-mock-devtools]']

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

async function openLibrary(page: Page): Promise<void> {
  await page.goto('./?view=library&q=portrait-cornelia')
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
}

async function editRotated(page: Page): Promise<void> {
  await panelButton(page, 'Rotate right').click()
  await expect(saveButton(page)).toBeEnabled()
}

function discardPrompt(page: Page) {
  return page.getByRole('dialog', { name: 'Discard your edits?' })
}

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`editor and URL changes (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('going to another folder asks first: Keep editing stays, Discard goes', async ({
      page,
    }, testInfo) => {
      await openLibrary(page)
      await openEditorOn(page, PORTRAIT)

      // D87: the canvas covers the filter bar; the folder tree is inert.
      const filters = await boxOf(page.getByRole('group', { name: 'Filters' }))
      const editor = await boxOf(canvas(page))
      expect(editor.y).toBeLessThanOrEqual(filters.y + 1)
      await expect(
        page.getByRole('complementary', { name: 'Folders' }),
      ).toHaveAttribute('inert')

      await editRotated(page)
      const goToSpring = async () => {
        await page.keyboard.press('ControlOrMeta+k')
        const input = page.getByRole('combobox', {
          name: 'Search actions, folders and media',
        })
        await expect(input).toBeFocused()
        await input.fill('spring')
        await expect(
          page.getByRole('option', { name: /^Spring campaign/ }),
        ).toBeVisible()
        await page.keyboard.press('Enter')
      }

      await goToSpring()
      await expect(discardPrompt(page)).toBeVisible()
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)
      await discardPrompt(page)
        .getByRole('button', { name: 'Keep editing' })
        .click()
      await expect(discardPrompt(page)).toBeHidden()
      expect(param(page, 'folder')).toBeNull()
      await expect(canvas(page)).toBeVisible()
      await expect(saveButton(page)).toBeEnabled()

      await goToSpring()
      await discardPrompt(page)
        .getByRole('button', { name: 'Discard edits' })
        .click()
      await expect.poll(() => param(page, 'folder')).toBe(SPRING)
      await expect(canvas(page)).toBeHidden()
    })

    test('Back out of detail asks first: Keep editing stays in detail, Discard goes back', async ({
      page,
    }) => {
      await openLibrary(page)
      await tile(page, PORTRAIT).dblclick()
      await expect.poll(() => param(page, 'item')).toBe(String(PORTRAIT))
      await page.keyboard.press('e')
      await expectCanvasOpen(page)
      await editRotated(page)

      await page.goBack()
      await expect(discardPrompt(page)).toBeVisible()
      await discardPrompt(page)
        .getByRole('button', { name: 'Keep editing' })
        .click()
      await expect(discardPrompt(page)).toBeHidden()
      expect(param(page, 'item')).toBe(String(PORTRAIT))
      await expect(canvas(page)).toBeVisible()
      await expect(saveButton(page)).toBeEnabled()

      await page.goBack()
      await discardPrompt(page)
        .getByRole('button', { name: 'Discard edits' })
        .click()
      await expect.poll(() => param(page, 'item')).toBeNull()
      await expect(canvas(page)).toBeHidden()
      await expect(page.locator('[data-mm-detail]')).toBeHidden()
      // One Back left detail: the grid entry is where it was.
      expect(param(page, 'q')).toBe('portrait-cornelia')
    })
  })
}
