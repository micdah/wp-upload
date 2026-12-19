import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.ts'
import { appSettled } from './settled.ts'

// Locators and steps for the image editor specs. Selectors follow
// features/editor (Canvas.tsx, Panel.tsx).

export function tiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

export function tile(page: Page, id: number): Locator {
  return page.locator(`[data-mm-tile="${id}"]`)
}

/**
 * A toast with this text. The live region repeats what toasts say, so
 * page-wide text queries match twice; this looks in notifications only.
 */
export function toastWith(page: Page, text: string | RegExp): Locator {
  return page.locator('.mantine-Notification-root').filter({ hasText: text })
}

export function panel(page: Page): Locator {
  return page.getByTestId('inspector-panel')
}

export function rail(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Inspector panels' })
}

export function canvas(page: Page): Locator {
  return page.getByRole('region', { name: /^Editing / })
}

export function cropBox(page: Page): Locator {
  return canvas(page).getByRole('group', { name: /^Crop area/ })
}

export function handle(page: Page, which: string): Locator {
  return cropBox(page).locator(`[data-handle="${which}"]`)
}

export function saveButton(page: Page): Locator {
  return page.getByTestId('editor-save')
}

export function dims(page: Page): Locator {
  return page.getByTestId('editor-dims')
}

export function panelButton(page: Page, name: string | RegExp): Locator {
  return panel(page).getByRole('button', {
    name,
    exact: typeof name === 'string',
  })
}

/**
 * Waits until the canvas shows, with the crop box focused
 * and laid out: the stage settles as the panels around it do, and the box
 * follows with a transition.
 */
export async function expectCanvasOpen(page: Page): Promise<void> {
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 })
  await expect(cropBox(page)).toBeFocused()
  await expect(saveButton(page)).toBeDisabled()
  await waitForStableBox(cropBox(page))
}

/**
 * Polls until the canvas runs no transitions and two reads of the element's
 * box, 150 ms apart, agree. Headless WebKit can hold a transition between
 * frames while the page is idle, so equal reads alone aren't enough.
 */
export async function waitForStableBox(target: Locator): Promise<void> {
  let last = ''
  await expect
    .poll(
      async () => {
        const running = await target.evaluate(
          (element) =>
            element
              .closest('[data-mm-editor]')
              ?.getAnimations({ subtree: true })
              .filter((animation) => animation.playState === 'running')
              .length ?? 0,
        )
        const box = await target.boundingBox()
        const now = box
          ? [box.x, box.y, box.width, box.height].map(Math.round).join(',')
          : 'none'
        const stable =
          running === 0 && now === last && box !== null && box.width > 50
        last = now
        return stable
      },
      { intervals: [150], timeout: 10_000 },
    )
    .toBe(true)
}

/** A click on a tile only focuses it; `e` opens the Edit tab. */
export async function openEditorOn(page: Page, id: number): Promise<void> {
  const target = tile(page, id)
  await expect(target).toBeVisible({ timeout: 20_000 })
  await target.click()
  await expect(target).toBeFocused()
  await page.keyboard.press('e')
  await expectCanvasOpen(page)
  await appSettled(page)
}
