import type { Locator, Page, TestInfo } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from './axe.ts'
import { expect } from './fixtures.ts'

// Track B3 (delete, Trash and download; system.md §2) end to end: locators,
// helpers and the two flows both projects run.
//
// - mock: e2e/mock/trash.spec.ts (the fake library, `?mock-scenario=trash` for
//   MEDIA_TRASH) and trash-touch.webkit.spec.ts (the iPad profile).
// - live: e2e/live/trash.spec.ts on the production image, against items the
//   spec uploads itself (the `trash=on` variant for MEDIA_TRASH).
//
// The flows take an item id whose tile shows in the grid, so each project
// picks its own items.

export type TrashOptions = {
  // Elements axe should skip (the mock's dev scenario switcher).
  axeExclude?: string[]
}

export const LIBRARY = './'

/** The library grid's tiles (not the Trash's). */
export function mediaTiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

export function tileById(page: Page, id: number): Locator {
  return page
    .getByRole('grid', { name: 'Media' })
    .locator(`[data-mm-tile="${id}"]`)
}

/** The Trash view: its bar, notice and grid. */
export function trashView(page: Page): Locator {
  return page.getByRole('region', { name: 'Trash' })
}

export function trashTiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Trash' }).getByRole('gridcell')
}

export function trashTileById(page: Page, id: number): Locator {
  return page
    .getByRole('grid', { name: 'Trash' })
    .locator(`[data-mm-tile="${id}"]`)
}

export function selectionBar(page: Page): Locator {
  return page.getByRole('group', { name: 'Selection' })
}

export function inspector(page: Page): Locator {
  return page.getByTestId('inspector-panel')
}

export function folderRow(page: Page, name: string): Locator {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page
    .getByRole('tree', { name: 'Folders' })
    .getByRole('treeitem', { name: new RegExp(`^${escaped}\\s*(,|$)`) })
}

/** The Trash row's count ("Trash, 3 files"). */
export async function expectTrashCount(
  page: Page,
  count: number,
): Promise<void> {
  await expect(folderRow(page, 'Trash')).toHaveAccessibleName(
    new RegExp(`^Trash\\s*, ${count} files?$`),
  )
}

/** A toast (Mantine notification), not the live region's copy of it. */
export function toast(page: Page, text: string | RegExp): Locator {
  return page.locator('.mantine-Notification-root').filter({ hasText: text })
}

export function confirmDialog(page: Page): Locator {
  return page.getByRole('dialog')
}

/** The dialog's Cancel button (its ✕ has the same name but no text). */
export function cancelButton(dialog: Locator): Locator {
  return dialog.getByRole('button', { name: 'Cancel' }).filter({
    hasText: 'Cancel',
  })
}

export async function idOf(tile: Locator): Promise<number> {
  return Number(await tile.getAttribute('data-mm-tile'))
}

/** Opens the library (`query` starts with `&`) once its tiles have hydrated. */
export async function openLibrary(page: Page, query = ''): Promise<void> {
  await page.goto(`${LIBRARY}?${query.replace(/^&/, '')}`)
  await expect(mediaTiles(page).first()).toBeVisible({ timeout: 20_000 })
  // A tile is labelled "Loading" until its chunk has hydrated.
  await expect(mediaTiles(page).first()).not.toHaveAttribute(
    'aria-label',
    'Loading',
  )
}

/** Opens the Trash view straight from the URL, hydrated. */
export async function openTrash(page: Page, query = ''): Promise<void> {
  await page.goto(`${LIBRARY}?folder=trash${query}`)
  await expect(trashView(page)).toBeVisible({ timeout: 20_000 })
  await expect(trashTiles(page).first()).toBeVisible()
  await expect(trashTiles(page).first()).not.toHaveAttribute(
    'aria-label',
    'Loading',
  )
}

export async function axe(
  page: Page,
  testInfo: TestInfo,
  options: TrashOptions,
): Promise<void> {
  await expectNoAxeViolationsInBothSchemes(page, testInfo, {
    exclude: options.axeExclude,
  })
}

/** Adds tiles to the selection with Cmd/Ctrl-click (a plain click focuses, D75). */
export async function ctrlClick(tiles: Locator[]): Promise<void> {
  for (const tile of tiles) {
    await tile.click({ modifiers: ['ControlOrMeta'] })
    await expect(tile).toHaveAttribute('aria-selected', 'true')
  }
}

/** The buttons' text in an actions row (the inspector's Info actions). */
export async function buttonTexts(row: Locator): Promise<string[]> {
  return (await row.getByRole('button').allTextContents()).map((text) =>
    text.trim(),
  )
}

/**
 * The where-used notice once it has stopped checking: "Used in N places…"
 * or "Not used in any post or page we know of".
 */
export async function usageNotice(dialog: Locator): Promise<string> {
  const notice = dialog.getByTestId('usage-notice')
  await expect(notice).toBeVisible()
  await expect(notice).not.toContainText('Checking', { timeout: 10_000 })
  return (await notice.textContent()) ?? ''
}

/**
 * D79: a focused trashed item's inspector is read-only, says why, and only
 * offers Restore and Delete permanently.
 */
export async function expectReadOnlyTrashInspector(page: Page): Promise<void> {
  const panel = inspector(page)
  await expect(panel.getByTestId('trash-notice')).toHaveText(
    /^In the Trash · .+\. Restore it to edit it\.$/,
  )
  const title = panel.getByRole('textbox', { name: 'Title', exact: true })
  await expect(title).toBeVisible()
  for (const field of await panel.getByRole('textbox').all()) {
    await expect(field).not.toBeEditable()
  }
  const actions = panel.getByTestId('item-actions')
  await expect(actions.getByRole('button')).toHaveCount(2)
  expect(await buttonTexts(actions)).toEqual(['Restore', 'Delete permanently'])
  // Detail mode is the library's (D79): no Open on the preview.
  await expect(panel.getByRole('button', { name: 'Open' })).toHaveCount(0)
}

// ---- Flows both projects run ------------------------------------------------------------

export type FlowOptions = TrashOptions & {
  /** The item to delete; its tile shows in the library grid. */
  id: number
}

/**
 * MEDIA_TRASH off (D93): Delete only says to use Shift+Delete, which asks
 * first (where-used, focus on Cancel, Esc cancels), then deletes for good.
 * Returns the where-used notice's text.
 */
export async function deletePermanentlyFlow(
  page: Page,
  testInfo: TestInfo,
  options: FlowOptions,
): Promise<string> {
  const tile = tileById(page, options.id)
  await tile.click()
  await expect(tile).toBeFocused()
  await page.keyboard.press('Delete')
  await expect(
    toast(page, 'Trash is off — use Shift+Delete to delete permanently'),
  ).toBeVisible()
  await expect(confirmDialog(page)).toHaveCount(0)

  await page.keyboard.press('Shift+Delete')
  const dialog = confirmDialog(page)
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole('heading', { name: /^Delete “.+” permanently\?$/ }),
  ).toBeVisible()
  await expect(dialog.getByTestId('delete-confirm')).toContainText(
    'This site has no media trash, so this can’t be undone.',
  )
  await expect(cancelButton(dialog)).toBeFocused()
  const usage = await usageNotice(dialog)
  await axe(page, testInfo, options)

  // Esc cancels; nothing changes.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(tile).toBeVisible()

  await tile.click()
  await page.keyboard.press('Shift+Backspace')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete permanently' }).click()
  await expect(dialog).toBeHidden()
  await expect(toast(page, /^Deleted “.+” permanently$/)).toBeVisible()
  await expect(tile).toHaveCount(0)
  return usage
}

/**
 * MEDIA_TRASH on: Delete asks with the small Move-to-Trash confirm (D93;
 * focus on its button, Esc cancels, Enter confirms), then moves the item to
 * the Trash (with Undo); the Trash row opens the Trash, where the item is
 * read-only (D79) and Restore puts it back.
 */
export async function trashAndRestoreFlow(
  page: Page,
  testInfo: TestInfo,
  options: FlowOptions,
): Promise<void> {
  const tile = tileById(page, options.id)
  await tile.click()
  await page.keyboard.press('Delete')
  const dialog = confirmDialog(page)
  await expect(
    dialog.getByRole('heading', { name: /^Move “.+” to Trash\?$/ }),
  ).toBeVisible()
  await expect(dialog).toContainText(/You can restore it from the Trash/)
  const confirm = dialog.getByRole('button', { name: 'Move to Trash' })
  await expect(confirm).toBeFocused()
  await axe(page, testInfo, options)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(tile).toBeVisible()

  await tile.click()
  await page.keyboard.press('Backspace')
  await expect(confirm).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  const moved = toast(page, /^Moved “.+” to Trash/)
  await expect(moved).toBeVisible()
  await expect(moved.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(tile).toHaveCount(0)
  await axe(page, testInfo, options)

  // The Trash row opens the Trash view.
  await folderRow(page, 'Trash').click()
  await expect(trashView(page)).toBeVisible()
  await expect
    .poll(() => new URL(page.url()).searchParams.get('folder'))
    .toBe('trash')
  const trashed = trashTileById(page, options.id)
  await expect(trashed).toBeVisible()
  await expect(trashed).toHaveAccessibleDescription(/days? left|Deleted today/)
  await expect(
    trashView(page).getByText(/deleted permanently after \d+ days/),
  ).toBeVisible()
  await axe(page, testInfo, options)

  // A click focuses only (D80); the inspector is read-only (D79).
  await trashed.click()
  await expect(trashed).toBeFocused()
  await expect(trashed).toHaveAttribute('aria-selected', 'false')
  await expectReadOnlyTrashInspector(page)
  await axe(page, testInfo, options)

  await ctrlClick([trashed])
  await expect(trashView(page).getByText('1 selected')).toBeVisible()
  await trashView(page).getByRole('button', { name: 'Restore' }).click()
  await expect(toast(page, /^Restored “.+”$/)).toBeVisible()
  await expect(trashed).toHaveCount(0)
}
