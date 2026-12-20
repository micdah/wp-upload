import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { appSettled, openLibraryWithTree } from '../support/settled.ts'
import { leaveApp, TestData } from '../support/wordpress.ts'

// The folder column against FileBird's folders on the stack (the `small`
// seed's tree): opening a folder, create / rename (with Undo) / delete, and
// Move to… (M) with Undo and Remove from folder. The tests only change
// folders they create, and put every moved item back where it was.

function tree(page: Page): Locator {
  return page.getByRole('tree', { name: 'Folders' })
}

function row(page: Page, name: string): Locator {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return tree(page).getByRole('treeitem', {
    name: new RegExp(`^${escaped}\\s*(,|$)`),
  })
}

/** A toast (Mantine notification), not the live region's copy of it. */
function toast(page: Page, text: string | RegExp): Locator {
  return page.locator('.mantine-Notification-root').filter({ hasText: text })
}

function uniqueName(): string {
  return `e2e-${Math.random().toString(36).slice(2, 8)}`
}

function folderInUrl(page: Page): string | null {
  return new URL(page.url()).searchParams.get('folder')
}

async function createFolder(page: Page, name: string): Promise<Locator> {
  await page.getByRole('button', { name: 'New folder' }).click()
  const input = page.getByRole('textbox', { name: 'New folder name' })
  await expect(input).toBeFocused()
  await input.fill(name)
  await input.press('Enter')
  const created = row(page, name)
  await expect(created).toBeVisible()
  // Settled: the row takes focus once the server answers, which would
  // otherwise land after the test's next click.
  await expect(created).toBeFocused()
  return created
}

/** Deletes every folder whose name starts with `name` (a rename of it too). */
async function removeTestFolders(page: Page, name: string): Promise<void> {
  const response = await page.request.get('api/library/folders')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as {
    folders: { id: number; name: string }[]
  }
  // A parent's delete takes its subtree, so a later child's delete may
  // answer 404; that's fine.
  for (const folder of body.folders) {
    if (folder.name.startsWith(name)) {
      await page.request.delete(`api/library/folders/${folder.id}`)
    }
  }
}

/** Puts an item back into the folder it is in now, when the test is done. */
async function keepItemFolder(
  page: Page,
  data: TestData,
  id: number,
): Promise<void> {
  const response = await page.request.get(
    `api/library/items?ids=${id}&view=tile`,
  )
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as {
    items: { id: number; folder: number | null }[]
  }
  const folder = body.items.find((entry) => entry.id === id)?.folder ?? null
  if (folder === null) return
  data.add(async () => {
    const restored = await page.request.post('api/library/folders/assign', {
      data: { folder, ids: [id] },
    })
    expect(restored.ok()).toBe(true)
  })
}

let data = new TestData()

test.beforeEach(async ({ page }) => {
  data = new TestData()
  await logIn(page)
})

test.afterEach(async ({ page }) => {
  await leaveApp(page)
  await data.remove()
})

test('a click on a folder opens it in place', async ({ page }) => {
  await openLibraryWithTree(page)
  await expect(row(page, 'All files')).toHaveAttribute('aria-current', 'true')

  // A click replaces the history entry and filters the grid.
  const historyLength = await page.evaluate(() => history.length)
  await row(page, 'Team').click()
  await expect.poll(() => folderInUrl(page)).not.toBeNull()
  await expect(row(page, 'Team')).toHaveAttribute('aria-current', 'true')
  expect(await page.evaluate(() => history.length)).toBe(historyLength)
  await expect(page.getByRole('gridcell').first()).toBeVisible()
})

test('creates, renames with Undo and deletes a folder', async ({ page }) => {
  await openLibraryWithTree(page)
  const name = uniqueName()
  data.add(() => removeTestFolders(page, name))
  await createFolder(page, name)

  // R renames in place; the toast's Undo restores the name.
  await page.keyboard.press('r')
  const input = page.getByRole('textbox', { name: `Rename folder ${name}` })
  await expect(input).toBeFocused()
  await input.fill(`${name}-renamed`)
  await input.press('Enter')
  await expect(toast(page, `Renamed to “${name}-renamed”`)).toBeVisible()
  await expect(row(page, `${name}-renamed`)).toBeVisible()
  await toast(page, 'Renamed to').getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, name)).toBeVisible()
  await appSettled(page)

  // Delete: the confirm explains, then the folder goes.
  await row(page, name).focus()
  await page.keyboard.press('Delete')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(`Delete “${name}”?`)).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete folder' }).click()
  await expect(toast(page, `Deleted “${name}”`)).toBeVisible()
  await expect(row(page, name)).toHaveCount(0)

  // WordPress has it no more either.
  const response = await page.request.get('api/library/folders')
  const { folders } = (await response.json()) as { folders: { name: string }[] }
  expect(folders.map((folder) => folder.name)).not.toContain(name)
})

test('moves media with Move to… (M), with Undo, and removes it from a folder with the Delete menu', async ({
  page,
}) => {
  await openLibraryWithTree(page)
  const name = uniqueName()
  const tile = page.getByRole('gridcell').first()
  const id = Number(await tile.getAttribute('data-mm-tile'))
  await keepItemFolder(page, data, id)
  data.add(() => removeTestFolders(page, name))
  await createFolder(page, name)

  await tile.click()
  await page.keyboard.press('m')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox').fill(name)
  await expect(
    dialog.getByRole('option', { name: new RegExp(`^${name}`) }),
  ).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  const moved = toast(page, `Moved 1 item to “${name}”`)
  await expect(moved).toBeVisible()
  await expect(row(page, name)).toHaveAccessibleName(
    new RegExp(`^${name}\\s*, 1 file$`),
  )
  // Undo puts it back where it was.
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page, 'Moved 1 item back')).toBeVisible()

  // Move it again, open the folder, and the inspector's Delete menu removes
  // it from there (Delete itself moves to the Trash).
  await page.locator(`[data-mm-tile="${id}"]`).click()
  await page.keyboard.press('m')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('combobox').fill(name)
  await expect(
    dialog.getByRole('option', { name: new RegExp(`^${name}`) }),
  ).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(toast(page, `Moved 1 item to “${name}”`)).toBeVisible()
  await row(page, name).click()
  // The tile shows from the previous view until the folder's own answer,
  // which the Delete menu's wording needs.
  await appSettled(page)
  const inFolder = page.locator(`[data-mm-tile="${id}"]`)
  await expect(inFolder).toBeVisible()
  await inFolder.click()
  await page
    .getByTestId('inspector-panel')
    .getByTestId('item-actions')
    .getByRole('button', { name: 'Delete' })
    .click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveCount(2)
  // A click while the move toast still shows: open menus sit above toasts.
  await expect(toast(page, `Moved 1 item to “${name}”`)).toBeVisible()
  await menu.getByRole('menuitem', { name: `Remove from “${name}”` }).click()
  await expect(toast(page, `Removed 1 item from “${name}”`)).toBeVisible()
  await expect(inFolder).toHaveCount(0)
})
