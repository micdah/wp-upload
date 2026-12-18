import type { Page } from '@playwright/test'
import {
  axe,
  boxOf,
  canvas,
  expectCanvasOpen,
  openEditorOn,
  panelButton,
  saveButton,
  tile,
} from '../support/editor.ts'
import { expect, test } from '../support/fixtures.ts'
import { openLibrary } from '../support/settled.ts'

// The editor's unsaved-edits guard against the mock build: with unsaved
// edits, another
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

async function editRotated(page: Page): Promise<void> {
  await panelButton(page, 'Rotate right').click()
  await expect(saveButton(page)).toBeEnabled()
}

function discardPrompt(page: Page) {
  return page.getByRole('dialog', { name: 'Discard your edits?' })
}

test.describe('editor and URL changes', () => {
  test('going to another folder asks first: Keep editing stays, Discard goes', async ({
    page,
  }, testInfo) => {
    await openLibrary(page, 'q=portrait-cornelia')
    await openEditorOn(page, PORTRAIT)

    // The canvas covers the filter bar; the folder tree is inert.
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
      // Enter runs the active option, once the results have settled on it.
      await expect(
        page.getByRole('option', { name: /^Spring campaign/ }),
      ).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('Enter')
    }

    await goToSpring()
    await expect(discardPrompt(page)).toBeVisible()
    await axe(page, testInfo, AXE_EXCLUDE)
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
    await openLibrary(page, 'q=portrait-cornelia')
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
