import type { Download } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { openLibrary } from '../support/settled.ts'
import {
  axe,
  confirmDialog,
  ctrlClick,
  expectTrashCount,
  idOf,
  inspector,
  mediaTiles,
  selectionBar,
  tileById,
  toast,
  trashAndRestoreFlow,
  usageNotice,
} from '../support/trash.ts'

// Delete, Trash and download against the mock build
// under /wp-upload-mock/: what only a real browser does (Ctrl/Cmd+Z after
// Remove from, the Trash flow both projects share, several real downloads).
// The menus, confirms, Trash view and Author rules are in
// features/trash/*.browser.spec.tsx; their axe checks are in
// axe-sweep.spec.ts. The fake library starts fresh on every page load: the
// sample data's 93 items, newest first, with FileBird folders ("Press kit",
// id 15, holds 6 items). `?mock-scenario=trash` turns MEDIA_TRASH on.

const options = {
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
}

const PRESS_KIT = '&folder=15'
const TRASH_ON = '&mock-scenario=trash'
/** Explicit: the scenario is remembered for the tab (sessionStorage). */
const TRASH_OFF = '&mock-scenario=normal'

test.describe('delete', () => {
  test('the Delete menu in a folder offers Delete permanently… and Remove from; Ctrl/Cmd+Z and the toast’s Undo put removed items back', async ({
    page,
  }, testInfo) => {
    await openLibrary(page, `${PRESS_KIT}${TRASH_OFF}`)
    await expect(mediaTiles(page)).toHaveCount(6)
    const bar = selectionBar(page)
    const menu = page.getByRole('menu')

    await ctrlClick([mediaTiles(page).nth(0), mediaTiles(page).nth(1)])
    await bar.getByRole('button', { name: 'Delete' }).click()
    await expect(menu).toBeVisible()
    // The Trash is off, so Delete permanently… (Shift+Del); Remove
    // from has no key.
    await expect(menu.getByRole('menuitem')).toHaveText([
      /^Delete permanently…(Shift\+Del|⇧⌫)$/,
      'Remove from “Press kit”',
    ])
    await axe(page, testInfo, options)
    // Esc closes it and changes nothing.
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(mediaTiles(page)).toHaveCount(6)

    await bar.getByRole('button', { name: 'Delete' }).click()
    await menu
      .getByRole('menuitem', { name: 'Remove from “Press kit”' })
      .click()
    await expect(toast(page, 'Removed 2 items from “Press kit”')).toBeVisible()
    await expect(mediaTiles(page)).toHaveCount(4)
    await expect(confirmDialog(page)).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+z')
    await expect(toast(page, 'Moved 2 items back')).toBeVisible()
    await expect(mediaTiles(page)).toHaveCount(6)

    const first = mediaTiles(page).first()
    const id = await idOf(first)
    await first.click()
    await inspector(page)
      .getByTestId('item-actions')
      .getByRole('button', { name: 'Delete' })
      .click()
    await menu
      .getByRole('menuitem', { name: 'Remove from “Press kit”' })
      .click()
    await expect(tileById(page, id)).toHaveCount(0)
    await toast(page, 'Removed 1 item from “Press kit”')
      .getByRole('button', { name: 'Undo' })
      .click()
    await expect(tileById(page, id)).toBeVisible()
    await expect(mediaTiles(page)).toHaveCount(6)

    await ctrlClick([mediaTiles(page).nth(0), mediaTiles(page).nth(1)])
    const gone = [
      await idOf(mediaTiles(page).nth(0)),
      await idOf(mediaTiles(page).nth(1)),
    ]
    await bar.getByRole('button', { name: 'Delete' }).click()
    await menu.getByRole('menuitem', { name: 'Delete permanently…' }).click()
    const dialog = confirmDialog(page)
    await expect(
      dialog.getByRole('heading', { name: 'Delete 2 items permanently?' }),
    ).toBeVisible()
    await usageNotice(dialog)
    await dialog.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(toast(page, 'Deleted 2 items permanently')).toBeVisible()
    await expect(mediaTiles(page)).toHaveCount(4)
    for (const id of gone) {
      await expect(tileById(page, id)).toHaveCount(0)
    }
  })
})

test.describe('the Trash view', () => {
  test('moves to the Trash, opens it from its row, and restores (shared flow)', async ({
    page,
  }, testInfo) => {
    await openLibrary(page, TRASH_ON)
    const id = await idOf(mediaTiles(page).first())
    await trashAndRestoreFlow(page, testInfo, { ...options, id })
    await expectTrashCount(page, 2)
  })
})

test.describe('download', () => {
  test('several items: the toast explains, and Download N starts N downloads', async ({
    page,
  }, testInfo) => {
    await openLibrary(page, TRASH_OFF)
    const picked = [0, 1, 2].map((index) => mediaTiles(page).nth(index))
    await ctrlClick(picked)
    const downloads: Download[] = []
    page.on('download', (download) => downloads.push(download))
    await selectionBar(page).getByRole('button', { name: 'Download' }).click()
    const offer = toast(
      page,
      'ZIP download isn’t available yet. Download the 3 files one by one? Your browser may ask to allow multiple downloads',
    )
    await expect(offer).toBeVisible()
    await axe(page, testInfo, options)
    expect(downloads).toHaveLength(0)
    await offer.getByRole('button', { name: 'Download 3' }).click()
    await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(3)
    const names = downloads.map((download) => download.suggestedFilename())
    expect(new Set(names).size).toBe(3)
  })
})
