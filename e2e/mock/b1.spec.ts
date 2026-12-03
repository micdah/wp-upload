import type { Page } from '@playwright/test'
import { COLOR_SCHEMES } from '../support/axe.ts'
import {
  axe,
  boxOf,
  canvas,
  centreOf,
  cropBox,
  dims,
  expectCanvasOpen,
  handle,
  imageBytes,
  mouseDrag,
  openEditorOn,
  panel,
  panelButton,
  rail,
  saveButton,
  tile,
  tiles,
  toastWith,
} from '../support/b1.ts'
import { expect, test } from '../support/fixtures.ts'

// Track B1 (image editor) against the mock build under /wp-upload-mock/ (the
// fake library): crop, rotate, flip, scale, save with Undo, Restore
// original, Regenerate (one and several), Replace, the discard guard and
// the save errors, in both colour schemes with axe on the open canvas and
// other states. Each test loads its own page, so the fake library starts
// from the seed. Jobs run at a tenth of their mock duration; polling is the
// real 1.5 s.

/** portrait-cornelia-bu-chse-337.jpg, 1572 × 1179, used in two places. */
const PORTRAIT = 1003
const PORTRAIT_TITLE = 'portrait-cornelia-bu-chse-337'
/** Edited in place before: restorable. */
const EDITED = 1009

const FAST_JOBS = 'mock-job-speed=0.1'
const AXE_EXCLUDE = ['[data-mock-devtools]']

const SAVED = /^Saved — \d+ sizes? regenerated/

async function openLibrary(page: Page, query: string): Promise<void> {
  await page.goto(`./?view=library&${query}&${FAST_JOBS}`)
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
}

async function openPortrait(page: Page): Promise<void> {
  await openLibrary(page, 'q=portrait-cornelia')
  await openEditorOn(page, PORTRAIT)
  await expect(dims(page)).toHaveText('1572 × 1179')
}

/** Queues a fault for the next image job of `route` (mocks/handlers/editor.ts). */
async function failNext(
  page: Page,
  fault: 'stale' | 'error' | 'slow',
  route: 'edit' | 'restore' | 'regenerate' | 'replace',
  slowMs?: number,
): Promise<void> {
  await page.evaluate(
    ({ fault, route, slowMs }) => {
      const mock = Reflect.get(window, 'wpuMockEditor') as {
        failNext(fault: string, route: string): void
        setSlowMs(ms: number): void
      }
      if (slowMs !== undefined) {
        mock.setSlowMs(slowMs)
      }
      mock.failNext(fault, route)
    },
    { fault, route, slowMs },
  )
}

/** The canvas closed and the inspector is back on Info. */
async function expectBackOnInfo(page: Page): Promise<void> {
  await expect(canvas(page)).toBeHidden()
  await expect(rail(page).locator('[data-tab="info"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
}

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`image editor (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('crop by dragging a handle and by typing a size, save, then Undo from the toast', async ({
      page,
    }, testInfo) => {
      await openPortrait(page)
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)

      // The bottom-right handle, up and left.
      const before = await boxOf(cropBox(page))
      await mouseDrag(page, await centreOf(handle(page, 'se')), {
        x: -120,
        y: -60,
      })
      await expect
        .poll(async () => (await boxOf(cropBox(page))).width)
        .toBeLessThan(before.width - 100)
      const after = await boxOf(cropBox(page))
      expect(after.x).toBeCloseTo(before.x, 0)
      expect(after.y).toBeCloseTo(before.y, 0)
      await expect(dims(page)).toHaveText(/^1572 × 1179 → \d+ × \d+$/)
      await expect(cropBox(page)).toHaveAttribute(
        'aria-label',
        /^Crop area, \d+ × \d+ pixels$/,
      )
      await expect(saveButton(page)).toBeEnabled()
      await expect(panel(page).getByText('Unsaved changes')).toBeVisible()

      // A typed size applies on Enter (free ratio: the height stays).
      const width = panel(page).getByRole('textbox', {
        name: 'Crop width in pixels',
      })
      const height = await panel(page)
        .getByRole('textbox', { name: 'Crop height in pixels' })
        .inputValue()
      await width.fill('800')
      await width.press('Enter')
      await expect(dims(page)).toHaveText(`1572 × 1179 → 800 × ${height}`)

      // Undo and Redo inside the session.
      await canvas(page).getByRole('button', { name: 'Undo' }).click()
      await expect(dims(page)).not.toHaveText(`1572 × 1179 → 800 × ${height}`)
      await canvas(page).getByRole('button', { name: 'Redo' }).click()
      await expect(dims(page)).toHaveText(`1572 × 1179 → 800 × ${height}`)

      await saveButton(page).click()
      await expect(toastWith(page, SAVED)).toBeVisible({ timeout: 15_000 })
      await expectBackOnInfo(page)
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)

      await toastWith(page, SAVED).getByRole('button', { name: 'Undo' }).click()
      await expect(toastWith(page, 'Edit undone')).toBeVisible({
        timeout: 15_000,
      })
      // The image is whole again.
      await tile(page, PORTRAIT).click()
      await page.keyboard.press('e')
      await expectCanvasOpen(page)
      await expect(dims(page)).toHaveText('1572 × 1179')
    })

    test('rotate, flip and scale, save with Enter, then Ctrl/Cmd+Z undoes the save', async ({
      page,
    }, testInfo) => {
      await openPortrait(page)
      await panelButton(page, 'Rotate right').click()
      await expect(dims(page)).toHaveText('1572 × 1179 → 1179 × 1572')
      const flip = panelButton(page, 'Flip H (horizontal)')
      await flip.click()
      await expect(flip).toHaveAttribute('aria-pressed', 'true')

      // Scale down: proportional, applied on blur too.
      const outWidth = panel(page).getByRole('textbox', {
        name: 'Output width in pixels',
      })
      await outWidth.fill('600')
      await outWidth.press('Tab')
      await expect(dims(page)).toHaveText('1572 × 1179 → 600 × 800')
      await expect(
        panel(page).getByRole('textbox', { name: 'Output height in pixels' }),
      ).toHaveValue('800')
      await expect(panel(page).getByText('Unsaved changes')).toBeVisible()
      await expect(
        rail(page).getByRole('button', { name: 'Edit image (unsaved edits)' }),
      ).toBeVisible()
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)

      // Enter on the crop box saves.
      await cropBox(page).focus()
      await page.keyboard.press('Enter')
      await expect(toastWith(page, SAVED)).toBeVisible({ timeout: 15_000 })
      await expectBackOnInfo(page)
      // Focus went back to the tile; Mod+Z is the toast's Undo now.
      await expect(tile(page, PORTRAIT)).toBeFocused()
      await page.keyboard.press('ControlOrMeta+z')
      await expect(toastWith(page, 'Edit undone')).toBeVisible({
        timeout: 15_000,
      })
    })

    test('arrow keys move and resize the crop box; Esc with edits asks, Keep editing, then Discard', async ({
      page,
    }, testInfo) => {
      await openPortrait(page)
      const before = await boxOf(cropBox(page))
      // Mod+Shift+arrows resize from the bottom-right; Shift+arrows move.
      await page.keyboard.press('ControlOrMeta+Shift+ArrowLeft')
      await page.keyboard.press('ControlOrMeta+Shift+ArrowUp')
      await page.keyboard.press('Shift+ArrowRight')
      await expect
        .poll(async () => (await boxOf(cropBox(page))).x)
        .toBeGreaterThan(before.x + 5)
      await expect(saveButton(page)).toBeEnabled()

      await page.keyboard.press('Escape')
      const discard = page.getByRole('dialog', { name: 'Discard your edits?' })
      await expect(discard).toBeVisible()
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)
      await discard.getByRole('button', { name: 'Keep editing' }).click()
      await expect(discard).toBeHidden()
      await expect(canvas(page)).toBeVisible()
      await expect(saveButton(page)).toBeEnabled()

      await cropBox(page).focus()
      await page.keyboard.press('Escape')
      await expect(discard).toBeVisible()
      await discard.getByRole('button', { name: 'Discard edits' }).click()
      await expectBackOnInfo(page)

      // Nothing was saved; an unchanged session closes without asking.
      await tile(page, PORTRAIT).click()
      await page.keyboard.press('e')
      await expectCanvasOpen(page)
      await expect(dims(page)).toHaveText('1572 × 1179')
      await page.keyboard.press('Escape')
      await expectBackOnInfo(page)
      await expect(discard).toBeHidden()
    })

    test('a save that meets a changed image: “The image changed elsewhere”, Start over', async ({
      page,
    }, testInfo) => {
      await openPortrait(page)
      await failNext(page, 'stale', 'edit')
      await panelButton(page, 'Rotate left').click()
      await saveButton(page).click()
      const card = canvas(page).getByText('The image changed elsewhere')
      await expect(card).toBeVisible({ timeout: 15_000 })
      await expect(
        canvas(page).getByRole('button', { name: 'Start over' }),
      ).toBeFocused()
      await expect(
        canvas(page).getByRole('button', { name: 'Keep editing' }),
      ).toBeVisible()
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)

      await canvas(page).getByRole('button', { name: 'Start over' }).click()
      await expect(card).toBeHidden()
      await expect(dims(page)).toHaveText('1572 × 1179')
      await expect(saveButton(page)).toBeDisabled()
      await expect(canvas(page)).toBeVisible()
    })

    test('a failed save keeps the edits: Keep editing, then Retry saves', async ({
      page,
    }) => {
      await openPortrait(page)
      await failNext(page, 'error', 'edit')
      await panelButton(page, 'Flip V (vertical)').click()
      await saveButton(page).click()
      const card = canvas(page).getByText('Couldn’t save your edits')
      await expect(card).toBeVisible({ timeout: 15_000 })
      await canvas(page).getByRole('button', { name: 'Keep editing' }).click()
      await expect(card).toBeHidden()
      await expect(cropBox(page)).toBeFocused()
      await expect(saveButton(page)).toBeEnabled()

      await failNext(page, 'error', 'edit')
      await saveButton(page).click()
      await expect(card).toBeVisible({ timeout: 15_000 })
      await canvas(page).getByRole('button', { name: 'Retry' }).click()
      await expect(toastWith(page, SAVED)).toBeVisible({ timeout: 15_000 })
      await expectBackOnInfo(page)
    })

    test('Restore original on an edited image, with progress in place', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, 'q=travel-fre-sonneveld')
      await openEditorOn(page, EDITED)
      await failNext(page, 'slow', 'restore', 2000)
      await panelButton(page, 'Restore original').click()
      const confirm = page.getByRole('dialog', {
        name: 'Restore the original image?',
      })
      await expect(confirm).toBeVisible()
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)
      await confirm.getByRole('button', { name: 'Restore original' }).click()
      await expect(panel(page).getByTestId('editor-task')).toBeVisible()
      await expect(
        toastWith(page, 'Original restored — thumbnails regenerated'),
      ).toBeVisible({ timeout: 15_000 })
      await expect(panel(page).getByTestId('editor-task')).toBeHidden()
      await expect(panelButton(page, 'Restore original')).toHaveCount(0)
    })

    test('Regenerate thumbnails of one image from the Edit panel', async ({
      page,
    }) => {
      await openPortrait(page)
      await panelButton(page, 'Regenerate thumbnails').click()
      await expect(
        toastWith(page, /^Thumbnails regenerated \(\d+ sizes?\)/),
      ).toBeVisible({ timeout: 15_000 })
      // The canvas stays, unchanged.
      await expect(canvas(page)).toBeVisible()
      await expect(saveButton(page)).toBeDisabled()
    })

    test('several selected (X, Ctrl/Cmd+click): one image at a time, Regenerate all', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, 'type=image')
      const first = tiles(page).nth(0)
      const second = tiles(page).nth(1)
      await first.click()
      await page.keyboard.press('x')
      await expect(first).toHaveAttribute('aria-selected', 'true')
      await second.click({ modifiers: ['ControlOrMeta'] })
      await expect(second).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('e')
      await expect(
        panel(page).getByText(
          'Crop, rotate and flip work on one image at a time.',
        ),
      ).toBeVisible()
      await expect(canvas(page)).toHaveCount(0)
      await expect(panelButton(page, /^Edit “.+”$/)).toBeVisible()
      await axe(page, testInfo, colorScheme, AXE_EXCLUDE)

      await failNext(page, 'slow', 'regenerate', 3000)
      await panelButton(page, 'Regenerate thumbnails (2)').click()
      await expect(panel(page).getByTestId('editor-task')).toContainText(
        /Regenerating thumbnails…\s*\d+ \/ 2/,
      )
      await expect(
        toastWith(page, 'Thumbnails regenerated for 2 images'),
      ).toBeVisible({ timeout: 15_000 })

      // “Edit …” narrows the selection to the first image and opens it.
      await panelButton(page, /^Edit “.+”$/).click()
      await expectCanvasOpen(page)
      await expect(
        page.locator('[data-mm-tile][aria-selected="true"]'),
      ).toHaveCount(1)
    })

    test('Replace file: a PNG for a JPEG is refused, a JPEG replaces it', async ({
      page,
    }) => {
      await openPortrait(page)
      const input = panel(page).getByTestId('replace-input')
      await expect(panel(page).getByTestId('replace-zone')).toHaveAttribute(
        'data-mm-drop-zone',
        '',
      )

      await input.setInputFiles({
        name: 'new.png',
        mimeType: 'image/png',
        buffer: await imageBytes(page, 'image/png', 64, 48),
      })
      await expect(
        toastWith(page, /That’s a PNG file\. Choose a JPEG file/),
      ).toBeVisible()
      await expect(
        page.getByRole('dialog', { name: /^Replace “/ }),
      ).toHaveCount(0)

      await input.setInputFiles({
        name: 'new.jpg',
        mimeType: 'image/jpeg',
        buffer: await imageBytes(page, 'image/jpeg', 640, 480),
      })
      const confirm = page.getByRole('dialog', {
        name: `Replace “${PORTRAIT_TITLE}”?`,
      })
      await expect(confirm).toBeVisible()
      await expect(confirm).toContainText('new.jpg')
      await confirm.getByRole('button', { name: 'Replace file' }).click()
      await expect(
        toastWith(page, 'File replaced — thumbnails regenerated'),
      ).toBeVisible({ timeout: 15_000 })
      // The unchanged session follows the new file.
      await expect(dims(page)).toHaveText('640 × 480')
    })
  })
}
