import type { Locator, Page } from '@playwright/test'
import { animationsFinished } from '../support/animations.ts'
import { expect, test } from '../support/fixtures.ts'
import {
  expectFocusOn,
  expectFocusWithin,
  expectNoPointerInput,
  focusedStop,
  focusPageStart,
  forbidPointerInput,
  tabUntil,
} from '../support/focus.ts'
import { expectAnnounced, recordAnnouncements } from '../support/live-region.ts'
import { appSettled, openLibrary } from '../support/settled.ts'
import { png } from '../support/upload.ts'

// Every task in the media manager done from the keyboard alone, from a fresh
// load: no pointer event reaches the page (forbidPointerInput). Each flow
// checks that Esc layers out one step at a time, that nothing traps Tab, and
// that focus lands somewhere useful after every dialog, menu and deletion.
// Single keys that other specs already prove are only used here, not
// re-tested.

test.use({ viewport: { width: 1280, height: 800 } })

/** Newest first: workspace-glen-carrie-202.jpg, an image. */
const FIRST = 1085
const PNG = png('keys.png').buffer

function grid(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' })
}

function tiles(page: Page): Locator {
  return grid(page).getByRole('gridcell')
}

function focusedTileId(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (document.activeElement as HTMLElement | null)?.dataset.mmTile ?? null,
  )
}

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

test.beforeEach(async ({ page }) => {
  await forbidPointerInput(page)
  await recordAnnouncements(page)
})

test.afterEach(async ({ page }) => {
  await expectNoPointerInput(page)
})

test.describe('the session', () => {
  // The mock answers a wrong password with 401, which the browser logs.
  test.use({
    allowedConsoleErrors: [
      /Failed to load resource: the server responded with a status of 401/,
    ],
  })

  test('log out and back in', async ({ page }) => {
    await openLibrary(page)
    await focusPageStart(page)
    await tabUntil(page, 'button "Account"')
    await page.keyboard.press('Enter')
    await expectFocusWithin(page.getByRole('menu'))
    await page.keyboard.press('ArrowDown')
    await expectFocusOn(page, 'menuitem "Log out"')
    await page.keyboard.press('Enter')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Log in' }),
    ).toBeVisible({ timeout: 10_000 })
    await expectFocusOn(page, 'textbox "Username"')

    await page.keyboard.type('editor')
    await page.keyboard.press('Tab')
    await page.keyboard.type('wrong')
    await page.keyboard.press('Enter')
    // An alert, so screen readers speak it.
    await expect(page.getByRole('alert')).toHaveText(
      'Wrong username or password.',
    )
    // Still in the form, ready to retype.
    await expectFocusWithin(page.locator('form'))

    await focusPageStart(page)
    await tabUntil(page, /^textbox "Password/)
    await page.keyboard.press('Control+a')
    await page.keyboard.type('right')
    await page.keyboard.press('Enter')
    await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
    // The grid's keys work at once.
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => focusedTileId(page)).toBe(String(FIRST))
  })
})

test('onboarding and the plugin-state screens: every action by Tab and Enter', async ({
  page,
}) => {
  await page.goto('./?mock-scenario=no-plugin')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Install the companion plugin to use the media manager',
    { timeout: 20_000 },
  )
  await focusPageStart(page)
  await tabUntil(page, /^link "Download/)
  await tabUntil(page, 'button "Check again"')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-mm-check-status]')).toHaveText(
    /still not found/,
  )
  await expectFocusOn(page, 'button "Check again"')

  for (const [scenario, action] of [
    ['plugin-outdated', /^link "Download/],
    ['plugin-too-new', 'button "Check again"'],
    ['plugin-forbidden', 'button "Check again"'],
    ['wp-unreachable', 'button "Try again"'],
    ['wp-auth-failed', 'button "Try again"'],
  ] as const) {
    await page.goto(`./?mock-scenario=${scenario}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
      timeout: 20_000,
    })
    await focusPageStart(page)
    await tabUntil(page, action)
  }
})

test('search, sort, filter and select', async ({ page }) => {
  await openLibrary(page)
  await focusPageStart(page)
  await tabUntil(page, 'searchbox "Search media"')
  await page.keyboard.type('forest')
  await expect.poll(() => param(page, 'q')).toBe('forest')
  // Esc clears the field first, a second Esc leaves it.
  await page.keyboard.press('Escape')
  await expect.poll(() => param(page, 'q')).toBeNull()
  await page.keyboard.press('Escape')
  await expect.poll(() => focusedStop(page)).toBe('body')
  await focusPageStart(page)
  await tabUntil(page, 'searchbox "Search media"')
  await page.keyboard.type('forest')
  await expect.poll(() => param(page, 'q')).toBe('forest')
  // Each view change refetches the counts the filter bar's controls show:
  // Tab walks them once they have.
  await appSettled(page)

  await focusPageStart(page)
  await tabUntil(page, /^button "Sort: /)
  await page.keyboard.press('Enter')
  await expectFocusWithin(page.getByRole('menu'))
  await page.keyboard.press('ArrowDown')
  await expectFocusOn(page, 'menuitem "Oldest"')
  await page.keyboard.press('Enter')
  await expect.poll(() => param(page, 'sort')).toBe('date-asc')
  await expectFocusOn(page, 'button "Sort: Oldest"')
  await appSettled(page)

  await tabUntil(page, /^radio "All/)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => param(page, 'type')).toBe('image')
  await expectFocusOn(page, /^radio "Images/)
  await appSettled(page)
  await tabUntil(page, 'button "Filter"')
  await page.keyboard.press('Enter')
  await expectFocusWithin(page.getByRole('menu'))
  await expectFocusOn(page, /^menuitem ".*1 MB/)
  await page.keyboard.press('Enter')
  await expect.poll(() => param(page, 'size')).toBe('gt1')
  await appSettled(page)
  // A chip for the filter; Clear all takes them all away again.
  await focusPageStart(page)
  await tabUntil(page, 'button "Clear all filters"')
  await page.keyboard.press('Enter')
  await expect.poll(() => param(page, 'q')).toBeNull()
  await expect.poll(() => param(page, 'type')).toBeNull()
  await expect.poll(() => param(page, 'size')).toBeNull()
  // Until the unfiltered view loads, the grid shows the filtered rows: keys
  // pressed then select neighbours there, which may end up far apart.
  await expect(grid(page)).not.toHaveAttribute('aria-busy', 'true')

  // Into the grid: arrows focus, X and Shift+arrows select, Esc twice clears.
  await tabUntil(page, /^gridcell /)
  await page.keyboard.press('x')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(grid(page).locator('[aria-selected="true"]')).toHaveCount(2)
  await expect(page.getByRole('group', { name: 'Selection' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(grid(page).locator('[aria-selected="true"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(grid(page).locator('[data-focused]')).toHaveCount(0)
  // The next arrow resumes from the tile the second Esc unfocused.
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => focusedTileId(page)).not.toBeNull()
})

test('peek and detail: open, step, zoom by keys and leave', async ({
  page,
}) => {
  await openLibrary(page)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press(' ')
  const peek = page.locator('[data-mm-peek]')
  await expect(peek).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => focusedTileId(page)).not.toBe(String(FIRST))
  await page.keyboard.press('Escape')
  await expect(peek).toBeHidden()
  const second = await focusedTileId(page)
  expect(second).not.toBeNull()

  await page.keyboard.press('Enter')
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => param(page, 'item')).toBe(second)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => param(page, 'item')).not.toBe(second)
  const viewed = param(page, 'item')
  await page.keyboard.press('z')
  await expect(detail.getByRole('button', { name: /^Zoom/ })).toHaveText(/100/)
  await page.keyboard.press('-')
  await expect(detail.getByRole('button', { name: /^Zoom/ })).toHaveText(/50/)
  // Esc leaves detail; focus is on the last item viewed.
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await expect.poll(() => focusedTileId(page)).toBe(viewed)

  // The More menu: Esc closes the menu only, then detail.
  await page.keyboard.press('Enter')
  await expect(detail).toBeVisible()
  await focusPageStart(page)
  await tabUntil(page, 'button "More actions"')
  await page.keyboard.press('Enter')
  await expectFocusWithin(page.getByRole('menu'))
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expectFocusOn(page, 'button "More actions"')
  await expect(detail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await expect.poll(() => focusedTileId(page)).toBe(viewed)
})

test('the item menu: . on a tile, arrows, Move to folder… and Esc', async ({
  page,
}) => {
  await openLibrary(page)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => focusedTileId(page)).toBe(String(FIRST))

  // . opens the focused tile's menu at its first row; Esc gives focus back.
  await page.keyboard.press('.')
  const menu = page.getByRole('menu', {
    name: 'Item workspace-glen-carrie-202.jpg',
  })
  await expectFocusWithin(menu)
  await expectFocusOn(page, 'menuitem "Open Enter"')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect.poll(() => focusedTileId(page)).toBe(String(FIRST))

  // The arrows walk every row, off ones too; Enter on Move to folder… opens
  // the dialog for this item, and closing it returns to the tile.
  await page.keyboard.press('.')
  await expectFocusWithin(menu)
  for (let row = 0; row < 8; row += 1) {
    await page.keyboard.press('ArrowDown')
  }
  await expectFocusOn(page, 'menuitem "Move to folder… M"')
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  const move = page.getByRole('dialog', { name: /^Move “/ })
  await expectFocusWithin(move, 10_000)
  await page.keyboard.press('Escape')
  await expect(move).toBeHidden()
  await expect.poll(() => focusedTileId(page)).toBe(String(FIRST))
})

function folderRow(page: Page, name: string): Locator {
  return page
    .getByRole('tree', { name: 'Folders' })
    .getByRole('treeitem', { name: new RegExp(`^${name}\\s*,`) })
}

function toastWith(page: Page, text: string | RegExp): Locator {
  return page.locator('.mantine-Notification-root').filter({ hasText: text })
}

test('folders: open, create, rename, move, delete, and the context menu', async ({
  page,
}) => {
  await openLibrary(page)
  await focusPageStart(page)
  await tabUntil(page, /^treeitem "All files/)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expectFocusOn(page, /^treeitem "Brand/)
  await page.keyboard.press('Enter')
  await expect.poll(() => param(page, 'folder')).not.toBeNull()
  const brand = param(page, 'folder')
  await expectFocusOn(page, /^treeitem "Brand/)

  // N: a new folder inside the open one, named inline.
  await page.keyboard.press('n')
  await expectFocusOn(page, 'textbox "New folder name"')
  await page.keyboard.type('Keyboard only')
  await page.keyboard.press('Enter')
  await expectFocusOn(page, /^treeitem "Keyboard only/, 10_000)

  // R renames it in place; Esc in the field cancels, Enter commits.
  await page.keyboard.press('r')
  await expectFocusOn(page, 'textbox "Rename folder Keyboard only"')
  await page.keyboard.press('Escape')
  await expectFocusOn(page, /^treeitem "Keyboard only/)
  await page.keyboard.press('r')
  await page.keyboard.press('Control+a')
  await page.keyboard.type('Keys')
  await page.keyboard.press('Enter')
  await expect(toastWith(page, 'Renamed to “Keys”')).toBeVisible()
  await expectFocusOn(page, /^treeitem "Keys/)

  // The . key: the folder's menu; Esc gives focus back.
  await page.keyboard.press('.')
  const menu = page.getByRole('menu', { name: 'Folder Keys' })
  await expectFocusWithin(menu)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expectFocusOn(page, /^treeitem "Keys/)

  // Move up from the menu: the drag-free way to reorder (Keys is Brand's
  // last child, so Move down is off).
  await expect(folderRow(page, 'Keys')).toHaveAttribute('aria-posinset', '3')
  await page.keyboard.press('.')
  await expectFocusWithin(menu)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expectFocusOn(page, 'menuitem "Move up"')
  await page.keyboard.press('Enter')
  await expect(toastWith(page, 'Moved “Keys” up')).toBeVisible()
  await expectFocusOn(page, /^treeitem "Keys/)
  await expect(folderRow(page, 'Keys')).toHaveAttribute('aria-posinset', '2')

  // Move to… from the menu: the drag-free way to nest a folder.
  await page.keyboard.press('.')
  await expectFocusWithin(menu)
  await expectFocusOn(page, 'menuitem "New subfolder N"')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expectFocusOn(page, 'menuitem "Move to… M"')
  await page.keyboard.press('Enter')
  const move = page.getByRole('dialog', { name: /^Move “Keys”/ })
  await expect(move.getByRole('combobox')).toBeFocused({ timeout: 10_000 })
  await page.keyboard.type('Team')
  await expect(
    move.getByRole('option', { name: /^Team/, selected: true }),
  ).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(toastWith(page, 'Moved “Keys” into “Team”')).toBeVisible()
  await expectFocusOn(page, /^treeitem "Keys/)

  // Delete: a confirm, then focus stays in the tree.
  await page.keyboard.press('Delete')
  const confirm = page.getByRole('dialog', { name: 'Delete “Keys”?' })
  await expectFocusWithin(confirm)
  await tabUntil(page, 'button "Delete folder"')
  await page.keyboard.press('Enter')
  await expect(toastWith(page, 'Deleted “Keys”')).toBeVisible()
  await expect(folderRow(page, 'Keys')).toHaveCount(0)
  await expectFocusOn(page, /^treeitem /)
  expect(param(page, 'folder')).toBe(brand)

  // Esc in the tree hands the keyboard back to the grid; with no tile
  // focused in this folder yet, the next arrow picks the first.
  await page.keyboard.press('Escape')
  await expectFocusOn(page, 'grid "Media"')
  await page.keyboard.press('ArrowRight')
  await expectFocusOn(page, /^gridcell /)
})

test('the folder column’s width from Folder options', async ({ page }) => {
  await openLibrary(page)
  const column = page.getByRole('complementary', { name: 'Folders' })
  await focusPageStart(page)
  await tabUntil(page, 'button "Folder options"')
  await page.keyboard.press('Enter')
  const options = page.getByRole('menu', { name: 'Folder options' })
  await expectFocusWithin(options)
  for (let step = 0; step < 8; step += 1) {
    const stop = await focusedStop(page)
    if (stop.startsWith('menuitemradio "Column width: wide')) {
      break
    }
    await page.keyboard.press('ArrowDown')
  }
  await expectFocusOn(page, /^menuitemradio "Column width: wide/)
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await column.boundingBox())?.width).toBe(400)
  await expectFocusOn(page, 'button "Folder options"')
})

test('moves media to a folder with M, and undoes it with Ctrl+Z', async ({
  page,
}) => {
  await openLibrary(page)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('x')
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('m')
  const move = page.getByRole('dialog', { name: 'Move 2 items' })
  await expect(move.getByRole('combobox')).toBeFocused({ timeout: 10_000 })
  await page.keyboard.type('Press kit')
  // Enter moves to the highlighted folder, once the list has narrowed to it.
  await expect(
    move.getByRole('option', { name: /^Press kit/, selected: true }),
  ).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(toastWith(page, 'Moved 2 items to “Press kit”')).toBeVisible()
  // Focus is back on the grid, on the tile it left.
  await expectFocusOn(page, /^gridcell /)
  await page.keyboard.press('Control+z')
  await expectAnnounced(page, /^Moved 2 items back|^Undone/)
})

test('Trash: move, restore, delete permanently and empty it', async ({
  page,
}) => {
  await openLibrary(page, '?mock-scenario=trash')
  await page.keyboard.press('ArrowRight')
  const first = await focusedTileId(page)
  await page.keyboard.press('Delete')
  const confirm = page.getByRole('dialog', { name: /to Trash\?$/ })
  await expectFocusWithin(confirm)
  await expectFocusOn(page, 'button "Move to Trash"')
  await page.keyboard.press('Enter')
  await expect(toastWith(page, /to Trash/)).toBeVisible()
  // Focus moves on to the next tile.
  await expect.poll(() => focusedTileId(page)).not.toBe(first)
  await expect.poll(() => focusedTileId(page)).not.toBeNull()

  // To the Trash by its row in the tree.
  await focusPageStart(page)
  await tabUntil(page, /^treeitem "All files/)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expectFocusOn(page, /^treeitem "Trash/)
  await page.keyboard.press('Enter')
  await expect.poll(() => param(page, 'folder')).toBe('trash')
  const trash = page.getByRole('region', { name: 'Trash' })
  const trashed = page
    .getByRole('grid', { name: 'Trash' })
    .getByRole('gridcell')
  await expect(trashed).toHaveCount(3)

  // Restore the newest, from the inspector.
  await tabUntil(page, /^gridcell /)
  await page.keyboard.press('x')
  await tabUntil(page, 'button "Restore"')
  await page.keyboard.press('Enter')
  await expectAnnounced(page, /^Restored/)
  await expect(trashed).toHaveCount(2)
  // Shift+Delete: delete permanently, after the confirm.
  await focusPageStart(page)
  await tabUntil(page, /^gridcell /)
  await page.keyboard.press('Shift+Delete')
  const forGood = page.getByRole('dialog', { name: /permanently\?$/ })
  await expectFocusWithin(forGood)
  await tabUntil(page, /^button "Delete permanently/)
  await page.keyboard.press('Enter')
  await expect(trashed).toHaveCount(1)
  await expectFocusOn(page, /^gridcell /)

  // Empty trash from the Trash's bar.
  await focusPageStart(page)
  await tabUntil(page, 'button "Empty trash"')
  await page.keyboard.press('Enter')
  const empty = page.getByRole('dialog', {
    name: /in the Trash permanently\?$/,
  })
  await expectFocusWithin(empty)
  await tabUntil(page, /^button "(Empty trash|Delete)/)
  await page.keyboard.press('Enter')
  await expect(trash.getByText(/Trash is empty/)).toBeVisible()
  await expectFocusWithin(trash)
})

/** Narrows the grid to one item by searching its file name, and focuses it. */
async function focusItemBySearch(page: Page, name: string): Promise<void> {
  await focusPageStart(page)
  await tabUntil(page, 'searchbox "Search media"')
  await page.keyboard.type(name)
  await expect(tiles(page)).toHaveCount(1)
  await tabUntil(page, /^gridcell /)
}

test('inspector: alt text by A, a batch edit, and the alt-text pass', async ({
  page,
}) => {
  await openLibrary(page)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('a')
  await expectFocusOn(page, 'textbox "Alt text"')
  await page.keyboard.press('Control+a')
  await page.keyboard.type('A desk by a window')
  await page.keyboard.press('Control+Enter')
  await expectAnnounced(page, 'Alt text saved')
  // Esc leaves the field; the grid's keys work again.
  await page.keyboard.press('Escape')
  await expect.poll(() => focusedStop(page)).not.toBe('textbox "Alt text"')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => focusedTileId(page)).not.toBe(String(FIRST))

  // A batch: two selected, a caption for both, Undo from the toast by key.
  await page.keyboard.press('x')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(
    page.getByTestId('inspector-panel').getByText('Editing 2 items'),
  ).toBeVisible()
  await tabUntil(page, /^textbox "Caption/)
  await page.keyboard.type('Two at once')
  await page.keyboard.press('Control+Enter')
  await expect(toastWith(page, 'Updated caption on 2 items')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await expect(toastWith(page, 'Restored caption on 2 items')).toBeVisible()

  // The alt-text pass, from the summary with nothing selected or focused.
  // Tab through the grid would focus a tile (the inspector follows it), so
  // the summary is reached backwards, from the end of the page.
  // Esc left the caption field for the body; an arrow is back in the grid.
  await page.keyboard.press('ArrowLeft')
  await expectFocusOn(page, /^gridcell /)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(
    page.getByTestId('inspector-panel').getByText(/^Nothing selected/),
  ).toBeVisible()
  await focusPageStart(page)
  await tabUntil(page, 'button "Start alt-text pass"', { reverse: true })
  await page.keyboard.press('Enter')
  await expectFocusOn(page, 'textbox "Alt text"')
  const first = await page.evaluate(() =>
    document
      .querySelector('[data-mm-tile][data-focused]')
      ?.getAttribute('data-mm-tile'),
  )
  await page.keyboard.type('Pass one')
  await page.keyboard.press('Enter')
  await expect(page.locator(`[data-mm-tile="${first}"]`)).toHaveCount(0)
  await expectFocusOn(page, 'textbox "Alt text"')
})

test('image editor: crop and scale by keys, save, Undo, and Restore original', async ({
  page,
}) => {
  await openLibrary(page)
  await focusItemBySearch(page, 'portrait-cornelia')
  await page.keyboard.press('e')
  const crop = page.getByRole('group', { name: /^Crop area/ })
  await expect(crop).toBeFocused({ timeout: 20_000 })
  await page.keyboard.press('ControlOrMeta+Shift+ArrowLeft')
  await page.keyboard.press('Shift+ArrowRight')
  // The crop box placed by numbers, the drag-free way to move it; Esc
  // leaves a field for the crop box.
  await tabUntil(page, 'textbox "X, crop left edge in pixels"')
  await page.keyboard.press('Control+a')
  await page.keyboard.type('10')
  await page.keyboard.press('Enter')
  await expect(
    page.getByRole('textbox', { name: 'X, crop left edge in pixels' }),
  ).toHaveValue('10')
  // Still full height, so Y is off.
  await expect(
    page.getByRole('textbox', { name: 'Y, crop top edge in pixels' }),
  ).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(crop).toBeFocused()
  await tabUntil(page, 'textbox "W, output width in pixels"')
  await page.keyboard.press('Control+a')
  await page.keyboard.type('600')
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('editor-dims')).toContainText('→ 600 ×')
  // Back to the crop box, where Enter saves.
  await focusPageStart(page)
  await tabUntil(page, /^group "Crop area/)
  await page.keyboard.press('Enter')
  await expect(toastWith(page, /Saved/)).toBeVisible({ timeout: 15_000 })
  // Focus is back on the tile, and Ctrl+Z undoes the save.
  await expectFocusOn(page, 'gridcell "portrait-cornelia-bu-chse-337.jpg"')
  await page.keyboard.press('Control+z')
  await expect(toastWith(page, 'Edit undone')).toBeVisible({ timeout: 15_000 })

  // Restore original on an image edited before.
  const edited = await page.evaluate(
    () =>
      (
        window as unknown as {
          __wpuMock: { library: { item(id: number): { filename: string } } }
        }
      ).__wpuMock.library.item(1009).filename,
  )
  await focusItemBySearch(page, edited.replace(/\.[a-z]+$/, ''))
  await page.keyboard.press('e')
  await expect(crop).toBeFocused({ timeout: 20_000 })
  await tabUntil(page, 'button "Restore original"')
  await page.keyboard.press('Enter')
  const restore = page.getByRole('dialog', {
    name: 'Restore the original image?',
  })
  await expectFocusWithin(restore)
  await page.keyboard.press('Escape')
  await expect(restore).toBeHidden()
  await expectFocusOn(page, 'button "Restore original"')
  await page.keyboard.press('Enter')
  await expectFocusWithin(restore)
  await tabUntil(page, /^button "Restore/)
  await page.keyboard.press('Enter')
  await expect(toastWith(page, /[Rr]estored/)).toBeVisible({ timeout: 15_000 })
})

test('upload: U, a duplicate skipped, a failure retried, a slow one cancelled, then Tab leaves the tray', async ({
  page,
}) => {
  await openLibrary(page, '?mock-job-speed=0.2')
  const chooser = page.waitForEvent('filechooser')
  await page.keyboard.press('u')
  await (await chooser).setFiles([
    {
      name: 'portrait-cornelia-bu-chse-337.jpg',
      mimeType: 'image/png',
      buffer: PNG,
    },
    { name: 'keys-mock-fail.png', mimeType: 'image/png', buffer: PNG },
    { name: 'keys-mock-slow.png', mimeType: 'image/png', buffer: PNG },
  ])
  const tray = page.getByRole('region', { name: 'Uploads' })
  await expect(tray).toContainText('is already in the library', {
    timeout: 10_000,
  })
  await expectAnnounced(page, /may already be in the library/)
  // The tray comes last in Tab order.
  await focusPageStart(page)
  await tabUntil(page, 'button "Skip"')
  await page.keyboard.press('Enter')
  await expect(tray).toContainText('Skipped (already in the library)')
  await expectFocusWithin(tray)

  await expect(
    tray.getByRole('button', { name: 'Retry keys-mock-fail.png' }),
  ).toBeVisible({ timeout: 10_000 })
  await focusPageStart(page)
  await tabUntil(page, 'button "Retry keys-mock-fail.png"')
  await page.keyboard.press('Enter')
  await expectFocusWithin(tray)

  await focusPageStart(page)
  await tabUntil(page, 'button "Cancel keys-mock-slow.png"')
  await page.keyboard.press('Enter')
  await expect(tray).not.toContainText('keys-mock-slow.png')
  await expectFocusWithin(tray)
  await expectAnnounced(page, /uploaded/, 15_000)
  // The upload joins the grid after that. A new layout gives focus on the
  // body back to the focused tile, so let it land before leaving the page.
  await expect(
    grid(page).getByRole('gridcell', { name: 'keys-mock-fail.png' }),
  ).toBeVisible({ timeout: 15_000 })

  // Past the tray's last control, focus leaves the page.
  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press('Tab')
    if ((await focusedStop(page)) === 'body') break
  }
  await animationsFinished(page)
  expect(await focusedStop(page)).toBe('body')
})

test('the shortcut sheet and the palette', async ({ page }) => {
  await openLibrary(page)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expectFocusWithin(sheet, 10_000)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect.poll(() => focusedTileId(page)).toBe(String(FIRST))

  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await expect(palette.getByRole('combobox')).toBeFocused({ timeout: 10_000 })
  await page.keyboard.type('square layout')
  // Enter runs the highlighted option, once the results have narrowed to it.
  await expect(
    palette.getByRole('option', { name: /square layout/, selected: true }),
  ).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(palette).toBeHidden()
  await expect.poll(() => param(page, 'layout')).toBe('square')
  await expect.poll(() => focusedTileId(page)).toBe(String(FIRST))
})

test.describe('banners and the plugin update icon', () => {
  test.use({
    allowedConsoleErrors: [
      /Failed to load resource: the server responded with a status of 502/,
    ],
  })

  test('the icon’s popover, the banner’s toggle and dismissal, and the offline Retry', async ({
    page,
  }) => {
    await openLibrary(page, '?mock-scenario=plugin-update-available')
    await focusPageStart(page)
    await tabUntil(page, 'button "Plugin update available"')
    await page.keyboard.press('Enter')
    const popover = page.getByRole('dialog', {
      name: 'Plugin update available',
    })
    await expectFocusWithin(popover)
    await page.keyboard.press('Escape')
    await expect(popover).toBeHidden()
    await expectFocusOn(page, 'button "Plugin update available"')

    const banner = page.getByRole('region', { name: 'Plugin update' })
    await tabUntil(page, 'button "What’s new"')
    await page.keyboard.press('Enter')
    await expect(
      banner.getByRole('button', { name: 'What’s new' }),
    ).toHaveAttribute('aria-expanded', 'true')
    await tabUntil(page, 'button "Dismiss the plugin update notice"')
    await page.keyboard.press('Enter')
    await expect(banner).toBeHidden()
    // Focus doesn't fall to the body when the banner goes.
    await expect.poll(() => focusedStop(page)).not.toBe('body')

    await page.evaluate(() =>
      (
        window as unknown as { __wpuMock: { goOffline(): void } }
      ).__wpuMock.goOffline(),
    )
    await page.evaluate(() =>
      window.dispatchEvent(new Event('visibilitychange')),
    )
    const offline = page.getByRole('region', { name: 'Connection problem' })
    await expect(offline).toBeVisible()
    await focusPageStart(page)
    await tabUntil(page, 'button "Retry now"')
    await page.keyboard.press('Enter')
    await expectAnnounced(page, 'Still offline')
    await expectFocusOn(page, 'button "Retry now"')
  })
})
