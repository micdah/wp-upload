import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { expectFocusWithin } from '../support/focus.ts'
import {
  clearAnnouncements,
  expectAnnounced,
  recordAnnouncements,
} from '../support/live-region.ts'
import { openLibraryWithTree } from '../support/settled.ts'
import { openTrash } from '../support/trash.ts'
import { pickFiles, png } from '../support/upload.ts'

// What a screen reader gets, through the accessibility tree Playwright
// computes: landmarks and headings per screen; names, roles and states on
// the grid, the tree, the filmstrip, menus and dialogs; the virtualised
// counts at 50k; and what the live region says about changes the user
// can't see from where focus is, refused keys included.

test.use({ viewport: { width: 1280, height: 800 } })

function grid(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' })
}

function tiles(page: Page): Locator {
  return grid(page).getByRole('gridcell')
}

function focusedTile(page: Page): Locator {
  return grid(page).locator('[role="gridcell"]:focus')
}

type MockWindow = { __wpuMock?: { goOffline(): void; goOnline(): void } }

test.beforeEach(async ({ page }) => {
  await recordAnnouncements(page)
})

test('the library: landmarks, headings, and the grid’s and tree’s names and states', async ({
  page,
}) => {
  await openLibraryWithTree(page)
  await expect(page.locator('body')).toMatchAriaSnapshot(`
    - banner:
      - heading "Media" [level=1]
      - navigation "Folder path"
      - searchbox "Search media"
      - button /^Sort:/
      - button "Upload"
      - button "Folders" [pressed]
      - button "Inspector" [pressed]
      - button "Account"
    - complementary "Folders":
      - heading "Folders" [level=2]
      - searchbox "Find folder"
      - tree "Folders":
        - treeitem "All files , 93 files" [level=1] [selected]
    - main "Media":
      - group "Filters":
        - radiogroup "Type":
          - radio "All 93" [checked]
        - button "Missing alt 19"
      - grid "Media":
        - row:
          - gridcell "workspace-glen-carrie-202.jpg"
    - complementary "Inspector":
      - navigation "Inspector panels":
        - button "Info" [pressed]
        - button "Edit image"
        - button "Usage"
      - region "Info":
        - heading "Info" [level=2]
        - heading "All files" [level=3]
    - status
  `)
  await expect(grid(page)).toHaveAttribute('aria-multiselectable', 'true')
  await expect(
    page.getByRole('treeitem', { name: /^All files/ }),
  ).toHaveAttribute('aria-current', 'true')

  // Selection: the tile's state and the count, spoken.
  await page.keyboard.press('ArrowRight')
  await expect(focusedTile(page)).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('x')
  await expect(focusedTile(page)).toHaveAttribute('aria-selected', 'true')
  await expectAnnounced(page, '1 item selected')
  await page.keyboard.press('Control+a')
  await expectAnnounced(page, 'All 93 items selected')
  await page.keyboard.press('Escape')
  await expectAnnounced(page, 'Selection cleared')

  // The tree: a parent's expanded state and its children's level.
  const blog = page.getByRole('treeitem', { name: /^Blog/ })
  await expect(blog).toHaveAttribute('aria-expanded', 'false')
  await blog.focus()
  await page.keyboard.press('ArrowRight')
  await expect(blog).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('treeitem', { name: /^2026/ })).toHaveAttribute(
    'aria-level',
    '2',
  )
})

test('the login screen and every system screen: one main landmark with one h1', async ({
  page,
}) => {
  for (const scenario of [
    'no-plugin',
    'plugin-outdated',
    'plugin-too-new',
    'plugin-forbidden',
    'wp-unreachable',
    'wp-auth-failed',
  ]) {
    await page.goto(`./?mock-scenario=${scenario}`)
    const title = page.getByRole('heading', { level: 1 })
    await expect(title).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('main')).toHaveCount(1)
    await expect(
      page.getByRole('main').getByRole('heading', { level: 1 }),
    ).toHaveCount(1)
  }
  await openLibraryWithTree(page, '?mock-scenario=normal')
  await page.getByRole('button', { name: 'Account' }).focus()
  await page.keyboard.press('Enter')
  await expectFocusWithin(page.getByRole('menu'))
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Log out' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(
    page.getByRole('main').getByRole('heading', { level: 1, name: 'Log in' }),
  ).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('main')).toHaveCount(1)
})

test('detail: the title heading, the filmstrip’s current item and the last item', async ({
  page,
}) => {
  await openLibraryWithTree(page)
  await page.keyboard.press('End')
  // The last tile's chunk hydrates after End scrolls it in.
  await expect(focusedTile(page)).not.toHaveAttribute('aria-label', 'Loading')
  const last = await focusedTile(page).getAttribute('aria-label')
  await page.keyboard.press('Enter')
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail).toBeVisible({ timeout: 20_000 })
  await expectAnnounced(page, /, 93 of 93$/)
  const title = (last ?? '').replace(/\.[a-z0-9]+$/, '')
  await expect(detail).toMatchAriaSnapshot(`
    - region "Detail":
      - button "Back to grid"
      - heading "${title}" [level=2]
      - button "Previous item"
      - grid "Filmstrip"
  `)
  const current = detail
    .getByRole('grid', { name: 'Filmstrip' })
    .locator('[aria-current="true"]')
  await expect(current).toHaveCount(1)
  await expect(current).toHaveAccessibleName(new RegExp(`^${last}`))
  // The grid behind detail is out of reach (inert).
  expect(
    await grid(page).evaluate((element) => element.closest('[inert]') !== null),
  ).toBe(true)

  await clearAnnouncements(page)
  await page.keyboard.press('ArrowRight')
  await expectAnnounced(page, 'Last item in this view')
})

test('menus and dialogs: names, roles, states and where focus goes', async ({
  page,
}) => {
  await openLibraryWithTree(page, '?mock-scenario=trash')
  const sort = page.getByRole('button', { name: 'Sort: Newest' })
  await sort.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu', { name: 'Sort: Newest' })
  await expectFocusWithin(menu)
  await expect(sort).toHaveAttribute('aria-expanded', 'true')
  await expect(menu.getByRole('menuitem', { name: 'Newest' })).toHaveAttribute(
    'aria-current',
    'true',
  )
  await page.keyboard.press('Escape')
  await expect(sort).toBeFocused()
  await expect(sort).toHaveAttribute('aria-expanded', 'false')

  // Move to… (M): a modal dialog with a combobox over a listbox.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const tile = await focusedTile(page).getAttribute('aria-label')
  await page.keyboard.press('m')
  const move = page.getByRole('dialog', { name: /^Move “/ })
  await expectFocusWithin(move, 10_000)
  await expect(move).toHaveAttribute('aria-modal', 'true')
  await expect(move).toMatchAriaSnapshot(`
    - dialog:
      - banner:
        - heading [level=2]
      - combobox "Find or create a folder" [expanded]
      - listbox "Folders":
        - option "Uncategorized" [selected]
      - button "Cancel"
      - button "Move here"
  `)
  await page.keyboard.press('Escape')
  await expect(move).toBeHidden()
  await expect(focusedTile(page)).toHaveAttribute('aria-label', tile ?? '')

  // The Trash confirm.
  await page.keyboard.press('Delete')
  const confirm = page.getByRole('dialog', { name: /to Trash\?$/ })
  await expectFocusWithin(confirm)
  await expect(confirm).toHaveAttribute('aria-modal', 'true')
  await expect(page.locator(':focus')).toHaveAccessibleName('Move to Trash')
  await page.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(focusedTile(page)).toHaveAttribute('aria-label', tile ?? '')
})

test('an Author: others’ media reads as read-only', async ({ page }) => {
  await openLibraryWithTree(page, '?mock-scenario=author')
  await expect(page.getByRole('region', { name: 'Your access' })).toBeVisible()
  // Newest first; the second item is someone else's.
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  const info = page.getByRole('region', { name: 'Info' })
  const title = info.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveAttribute('readonly', '')
  await expect(info.getByRole('textbox', { name: 'Alt text' })).toHaveAttribute(
    'readonly',
    '',
  )
})

test.describe('at 50 000 items', () => {
  test('the grid and the tree give their full size while only a screenful is mounted', async ({
    page,
  }) => {
    await openLibraryWithTree(page, '?mock-scenario=large')
    const rowCount = Number(await grid(page).getAttribute('aria-rowcount'))
    expect(rowCount).toBeGreaterThan(5000)
    await expect(grid(page).getByRole('row').first()).toHaveAttribute(
      'aria-rowindex',
      '1',
    )
    expect(await tiles(page).count()).toBeLessThan(200)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('End')
    await expect(focusedTile(page)).toBeVisible()
    const lastRow = focusedTile(page).locator('xpath=..')
    await expect(lastRow).toHaveAttribute('aria-rowindex', String(rowCount))
    await expect(grid(page)).toHaveAttribute('aria-rowcount', String(rowCount))

    const tree = page.getByRole('tree', { name: 'Folders' })
    const items = tree.getByRole('treeitem')
    expect(await items.count()).toBeLessThan(100)
    const first = items.first()
    await expect(first).toHaveAttribute('aria-posinset', '1')
    const setSize = Number(await first.getAttribute('aria-setsize'))
    expect(setSize).toBeGreaterThan(30)
    await first.focus()
    await page.keyboard.press('End')
    const end = tree.locator('[role="treeitem"]:focus')
    await expect(end).toHaveAttribute('aria-posinset', String(setSize))
    await expect(end).toHaveAttribute('aria-setsize', String(setSize))
  })
})

test.describe('announcements of changes out of view', () => {
  test.use({
    allowedConsoleErrors: [
      /Failed to load resource: the server responded with a status of 502/,
    ],
  })

  test('a delete and its Undo, a move to a folder', async ({ page }) => {
    await openLibraryWithTree(page, '?mock-scenario=trash')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Delete')
    // Enter before the modal has moved focus to its button lands nowhere.
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }),
    ).toBeFocused()
    await page.keyboard.press('Enter')
    await expectAnnounced(page, /^Moved .+ to Trash\. Undo available\.$/)
    await page.keyboard.press('Control+z')
    await expectAnnounced(page, /^Restored/)

    await page.keyboard.press('x')
    await page.keyboard.press('m')
    const move = page.getByRole('dialog', { name: /^Move “/ })
    await expect(
      move.getByRole('combobox', { name: 'Find or create a folder' }),
    ).toBeFocused({ timeout: 10_000 })
    await page.keyboard.type('Press kit')
    await expect(
      move.getByRole('option', { name: 'Press kit', selected: true }),
    ).toBeVisible()
    await page.keyboard.press('Enter')
    await expectAnnounced(page, /^Moved .+ to “Press kit”\. Undo available\.$/)
  })

  test('an upload done, an upload failed', async ({ page }) => {
    await openLibraryWithTree(page)
    await pickFiles(
      page,
      [png('announced.png'), png('announced-mock-fail.png')],
      () => page.keyboard.press('u'),
    )
    await expectAnnounced(page, /announced-mock-fail\.png failed: /, 15_000)
    await expectAnnounced(page, /uploaded/, 15_000)
  })

  test('offline and back', async ({ page }) => {
    await openLibraryWithTree(page)
    await page.evaluate(() => (window as MockWindow).__wpuMock?.goOffline())
    await page.evaluate(() =>
      window.dispatchEvent(new Event('visibilitychange')),
    )
    await expectAnnounced(
      page,
      'Can’t reach WordPress. Uploads and edits are paused.',
    )
    await page.evaluate(() => (window as MockWindow).__wpuMock?.goOnline())
    await page
      .getByRole('region', { name: 'Connection problem' })
      .getByRole('button', { name: 'Retry now' })
      .focus()
    await page.keyboard.press('Enter')
    await expectAnnounced(page, 'Connected to WordPress again')
  })

  test('every refused key says why', async ({ page }) => {
    await openLibraryWithTree(page)
    // Nothing focused or selected yet.
    await page.keyboard.press('Delete')
    await expectAnnounced(page, 'Select media to delete first')
    await page.keyboard.press('m')
    await expectAnnounced(page, 'Select media first, then move it to a folder.')
    await page.keyboard.press('r')
    await expectAnnounced(page, 'Open or focus a folder to rename it.')
    // The Trash is off.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Delete')
    await expectAnnounced(
      page,
      'Trash is off — use Shift+Delete to delete permanently',
    )

    // An item already in the Trash.
    await openTrash(page, '&mock-scenario=trash')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Delete')
    await expectAnnounced(
      page,
      'Already in the Trash — use Shift+Delete to delete permanently',
    )

    // Per-user folders: the column is read-only.
    await openLibraryWithTree(page, '?mock-scenario=per-user')
    await page.keyboard.press('n')
    await expectAnnounced(
      page,
      'Folder changes are off: FileBird’s per-user folders aren’t supported.',
    )
  })
})
