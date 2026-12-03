import type { Download, Page } from '@playwright/test'
import { COLOR_SCHEMES } from '../support/axe.ts'
import {
  axe,
  buttonTexts,
  cancelButton,
  confirmDialog,
  ctrlClick,
  deletePermanentlyFlow,
  expectReadOnlyTrashInspector,
  expectTrashCount,
  folderRow,
  idOf,
  inspector,
  mediaTiles,
  openLibrary,
  openTrash,
  selectionBar,
  tileById,
  toast,
  trashAndRestoreFlow,
  trashTileById,
  trashTiles,
  trashView,
  usageNotice,
} from '../support/b3.ts'
import { expect, test } from '../support/fixtures.ts'

// Track B3 (delete, Trash and download; system.md §2) against the mock build
// under /wp-upload-mock/. The fake library starts fresh on every page load:
// the prototype's 93 items, newest first, with FileBird folders ("Press kit",
// id 15, holds 6 items). `?mock-scenario=trash` turns MEDIA_TRASH on and
// starts with items 1017 and 1026 in the Trash; `author` makes the user an
// Author (Jonas Holm), who owns 1079 and 1078 but not 1085.

const options = {
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
}

const PRESS_KIT = '&folder=15'
const TRASH_ON = '&mock-scenario=trash'
/** Explicit: the scenario is remembered for the tab (sessionStorage). */
const TRASH_OFF = '&mock-scenario=normal'
/** Newest first: 1085 (Anna Berg, used nowhere), 1084 (used in 3 posts). */
const UNUSED = 1085
const USED = 1084
/** Jonas Holm's, the mock Author's own. */
const AUTHORS_OWN = [1079, 1078]
/** The Trash scenario's items, newest trashed first. */
const TRASHED = [1026, 1017]

function folderParam(page: Page): string | null {
  return new URL(page.url()).searchParams.get('folder')
}

for (const colorScheme of COLOR_SCHEMES) {
  const flow = { ...options, colorScheme }

  test.describe(`delete (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('Delete in a folder removes from it; Ctrl/Cmd+Z and the toast’s Undo put it back', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, `${PRESS_KIT}${TRASH_OFF}`)
      await expect(mediaTiles(page)).toHaveCount(6)
      const first = mediaTiles(page).first()
      const id = await idOf(first)
      await first.click()
      await page.keyboard.press('Delete')
      const removed = toast(page, 'Removed 1 item from “Press kit”')
      await expect(removed).toBeVisible()
      await expect(tileById(page, id)).toHaveCount(0)
      await expect(mediaTiles(page)).toHaveCount(5)
      await expect(confirmDialog(page)).toHaveCount(0)
      await axe(page, testInfo, colorScheme, options)

      await page.keyboard.press('ControlOrMeta+z')
      await expect(toast(page, 'Moved 1 item back')).toBeVisible()
      await expect(tileById(page, id)).toBeVisible()
      await expect(mediaTiles(page)).toHaveCount(6)

      await tileById(page, id).click()
      await page.keyboard.press('Delete')
      await expect(tileById(page, id)).toHaveCount(0)
      await toast(page, 'Removed 1 item from “Press kit”')
        .getByRole('button', { name: 'Undo' })
        .click()
      await expect(tileById(page, id)).toBeVisible()
      await expect(mediaTiles(page)).toHaveCount(6)
    })

    test('the Delete menu in a folder offers both choices, and each works', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, `${PRESS_KIT}${TRASH_OFF}`)
      await expect(mediaTiles(page)).toHaveCount(6)
      const bar = selectionBar(page)
      const menu = page.getByRole('menu')

      await ctrlClick([mediaTiles(page).nth(0), mediaTiles(page).nth(1)])
      await bar.getByRole('button', { name: 'Delete' }).click()
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('menuitem')).toHaveCount(2)
      await expect(
        menu.getByRole('menuitem', { name: 'Remove from “Press kit”' }),
      ).toBeVisible()
      await expect(
        menu.getByRole('menuitem', { name: 'Delete permanently…' }),
      ).toBeVisible()
      await axe(page, testInfo, colorScheme, options)
      // Esc closes it and changes nothing.
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      await expect(mediaTiles(page)).toHaveCount(6)

      await bar.getByRole('button', { name: 'Delete' }).click()
      await menu
        .getByRole('menuitem', { name: 'Remove from “Press kit”' })
        .click()
      await expect(
        toast(page, 'Removed 2 items from “Press kit”'),
      ).toBeVisible()
      await expect(mediaTiles(page)).toHaveCount(4)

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
      await expect(mediaTiles(page)).toHaveCount(2)
      for (const id of gone) {
        await expect(tileById(page, id)).toHaveCount(0)
      }
    })

    test('with the Trash on, the menu’s other choice is Move to Trash', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, `${PRESS_KIT}${TRASH_ON}`)
      await expect(mediaTiles(page)).toHaveCount(6)
      await ctrlClick([mediaTiles(page).nth(0), mediaTiles(page).nth(1)])
      await selectionBar(page).getByRole('button', { name: 'Delete' }).click()
      const menu = page.getByRole('menu')
      await expect(
        menu.getByRole('menuitem', { name: 'Move to Trash' }),
      ).toBeVisible()
      await axe(page, testInfo, colorScheme, options)
      await menu.getByRole('menuitem', { name: 'Move to Trash' }).click()
      await expect(toast(page, 'Moved 2 items to Trash')).toBeVisible()
      await expect(mediaTiles(page)).toHaveCount(4)
      await expectTrashCount(page, 4)

      // The inspector's Delete opens the same menu for the focused item.
      await mediaTiles(page).first().click()
      await inspector(page)
        .getByTestId('item-actions')
        .getByRole('button', { name: 'Delete' })
        .click()
      await expect(
        menu.getByRole('menuitem', { name: 'Remove from “Press kit”' }),
      ).toBeVisible()
      await menu.getByRole('menuitem', { name: 'Move to Trash' }).click()
      await expect(toast(page, /^Moved “.+” to Trash/)).toBeVisible()
      await expect(mediaTiles(page)).toHaveCount(3)
      await expectTrashCount(page, 5)
    })

    test('Trash on: Delete moves to the Trash at once, focus moves on, and Undo restores', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, TRASH_ON)
      await expectTrashCount(page, 2)
      const [first, second] = [mediaTiles(page).nth(0), mediaTiles(page).nth(1)]
      const firstId = await idOf(first)
      const secondId = await idOf(second)
      await first.click()
      await page.keyboard.press('Delete')
      await expect(toast(page, /^Moved “.+” to Trash/)).toBeVisible()
      await expect(confirmDialog(page)).toHaveCount(0)
      await expect(tileById(page, firstId)).toHaveCount(0)
      // Focus moves to the item that took its place; nothing is selected.
      await expect(tileById(page, secondId)).toBeFocused()
      await expect(
        page
          .getByRole('grid', { name: 'Media' })
          .locator('[aria-selected="true"]'),
      ).toHaveCount(0)
      await expectTrashCount(page, 3)
      await axe(page, testInfo, colorScheme, options)

      // Ctrl/Cmd+Z restores it, selected in place.
      await page.keyboard.press('ControlOrMeta+z')
      await expect(tileById(page, firstId)).toBeVisible()
      await expect(tileById(page, firstId)).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await expectTrashCount(page, 2)

      // Several, and the toast's Undo.
      await ctrlClick([tileById(page, secondId)])
      await selectionBar(page).getByRole('button', { name: 'Delete' }).click()
      const moved = toast(page, 'Moved 2 items to Trash')
      await expect(moved).toBeVisible()
      await expect(tileById(page, firstId)).toHaveCount(0)
      await expect(tileById(page, secondId)).toHaveCount(0)
      await moved.getByRole('button', { name: 'Undo' }).click()
      await expect(toast(page, 'Restored 2 items')).toBeVisible()
      await expect(tileById(page, firstId)).toBeVisible()
      await expect(tileById(page, secondId)).toBeVisible()
    })

    test('Trash off: the confirm shows where-used, starts on Cancel, Esc cancels, and confirming deletes', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, TRASH_OFF)
      const usage = await deletePermanentlyFlow(page, testInfo, {
        ...flow,
        id: USED,
      })
      expect(usage).toMatch(
        /^Used in \d+ places\. These will show a broken image or link/,
      )

      // An item used nowhere gets the neutral notice.
      await tileById(page, UNUSED).click()
      await page.keyboard.press('Delete')
      const dialog = confirmDialog(page)
      await expect(dialog).toBeVisible()
      expect(await usageNotice(dialog)).toMatch(
        /^Not used in any post or page we know of\./,
      )
      await cancelButton(dialog).click()
      await expect(dialog).toBeHidden()
      await expect(tileById(page, UNUSED)).toBeVisible()
    })

    test('Trash off: 25 or more items need the count typed', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, TRASH_OFF)
      await mediaTiles(page).first().click()
      await page.keyboard.press('ControlOrMeta+a')
      const bar = selectionBar(page)
      await expect(bar).toContainText(/\d+ selected/)
      const count = Number(
        /(\d+) selected/.exec((await bar.textContent()) ?? '')?.[1],
      )
      expect(count).toBeGreaterThanOrEqual(25)
      await page.keyboard.press('Delete')
      const dialog = confirmDialog(page)
      await expect(
        dialog.getByRole('heading', {
          name: `Delete ${count} items permanently?`,
        }),
      ).toBeVisible()
      const field = dialog.getByRole('textbox', {
        name: `Type ${count} to delete them`,
      })
      const confirmButton = dialog.getByRole('button', {
        name: 'Delete permanently',
      })
      // Focus starts on the count field; Delete stays off until it matches.
      await expect(field).toBeFocused()
      await expect(confirmButton).toBeDisabled()
      await usageNotice(dialog)
      await axe(page, testInfo, colorScheme, options)
      await field.fill(String(count - 1))
      await expect(confirmButton).toBeDisabled()
      await field.press('Enter')
      await expect(dialog).toBeVisible()
      await field.fill(String(count))
      await expect(confirmButton).toBeEnabled()
      await confirmButton.click()
      await expect(
        toast(page, `Deleted ${count} items permanently`),
      ).toBeVisible()
      await expect(mediaTiles(page)).toHaveCount(0)
    })

    test('Backspace and Shift+Backspace do what Delete and Shift+Delete do (D81)', async ({
      page,
    }) => {
      // In a folder (Trash on): remove from folder, and move to the Trash.
      await openLibrary(page, `${PRESS_KIT}${TRASH_ON}`)
      const first = mediaTiles(page).nth(0)
      const firstId = await idOf(first)
      await first.click()
      await page.keyboard.press('Backspace')
      await expect(toast(page, 'Removed 1 item from “Press kit”')).toBeVisible()
      await expect(tileById(page, firstId)).toHaveCount(0)
      const next = mediaTiles(page).nth(0)
      const nextId = await idOf(next)
      await next.click()
      await page.keyboard.press('Shift+Backspace')
      await expect(toast(page, /^Moved “.+” to Trash/)).toBeVisible()
      await expect(tileById(page, nextId)).toHaveCount(0)
      await expect(confirmDialog(page)).toHaveCount(0)

      // In the Trash: delete permanently, with the confirm.
      await openTrash(page, TRASH_ON)
      await trashTiles(page).first().click()
      await page.keyboard.press('Backspace')
      const dialog = confirmDialog(page)
      await expect(dialog).toContainText('removed from the server')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()

      // All files with the Trash off: both ask before deleting for good.
      await openLibrary(page, TRASH_OFF)
      await mediaTiles(page).first().click()
      for (const key of ['Backspace', 'Shift+Backspace']) {
        await page.keyboard.press(key)
        await expect(
          dialog.getByRole('heading', { name: /permanently\?$/ }),
        ).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      }
    })

    test('an Author’s mixed selection deletes only their own items and says so', async ({
      page,
    }) => {
      // Trash on: moved at once; the toast says what was skipped.
      await openLibrary(page, '&mock-scenario=author,trash')
      await ctrlClick([
        tileById(page, UNUSED),
        ...AUTHORS_OWN.map((id) => tileById(page, id)),
      ])
      await selectionBar(page).getByRole('button', { name: 'Delete' }).click()
      await expect(
        toast(
          page,
          'Moved 2 items to Trash · 1 item skipped: you can only delete your own media',
        ),
      ).toBeVisible()
      for (const id of AUTHORS_OWN) {
        await expect(tileById(page, id)).toHaveCount(0)
      }
      await expect(tileById(page, UNUSED)).toBeVisible()

      // Trash off: the confirm says what stays, and only own items go.
      await openLibrary(page, '&mock-scenario=author')
      await ctrlClick([
        tileById(page, UNUSED),
        ...AUTHORS_OWN.map((id) => tileById(page, id)),
      ])
      await page.keyboard.press('Delete')
      const dialog = confirmDialog(page)
      await expect(
        dialog.getByRole('heading', { name: 'Delete 2 items permanently?' }),
      ).toBeVisible()
      await expect(dialog).toContainText(
        '1 item uploaded by others stays: you can only delete your own media.',
      )
      await dialog.getByRole('button', { name: 'Delete permanently' }).click()
      await expect(toast(page, 'Deleted 2 items permanently')).toBeVisible()
      for (const id of AUTHORS_OWN) {
        await expect(tileById(page, id)).toHaveCount(0)
      }
      await expect(tileById(page, UNUSED)).toBeVisible()
    })
  })

  test.describe(`the Trash view (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('moves to the Trash, opens it from its row, and restores (shared flow)', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, TRASH_ON)
      const id = await idOf(mediaTiles(page).first())
      await trashAndRestoreFlow(page, testInfo, { ...flow, id })
      await expectTrashCount(page, 2)
    })

    test('lists the trashed items with days left; Restore and Delete permanently', async ({
      page,
    }, testInfo) => {
      await openTrash(page, TRASH_ON)
      await expect(trashTiles(page)).toHaveCount(2)
      for (const [index, id] of TRASHED.entries()) {
        await expect(trashTiles(page).nth(index)).toHaveAttribute(
          'data-mm-tile',
          String(id),
        )
        await expect(trashTiles(page).nth(index)).toHaveAccessibleDescription(
          /^(\d+ days? left|Deleted today)$/,
        )
      }
      const view = trashView(page)
      await expect(view.getByText('2 items')).toBeVisible()
      await expect(
        view.getByRole('button', { name: 'Select all' }),
      ).toBeVisible()
      await expect(
        view.getByRole('button', { name: 'Empty trash' }),
      ).toBeVisible()
      // The grid's selection bar never shows in the Trash.
      await expect(selectionBar(page)).toHaveCount(0)
      await axe(page, testInfo, colorScheme, options)

      // Restore.
      const [restored, deleted] = TRASHED as [number, number]
      await ctrlClick([trashTileById(page, restored)])
      await expect(view.getByText('1 selected')).toBeVisible()
      await expect(selectionBar(page)).toHaveCount(0)
      await axe(page, testInfo, colorScheme, options)
      await view.getByRole('button', { name: 'Restore' }).click()
      await expect(toast(page, /^Restored “.+”$/)).toBeVisible()
      await expect(trashTileById(page, restored)).toHaveCount(0)
      await expectTrashCount(page, 1)

      // Delete permanently, with "removed from the server" wording.
      await ctrlClick([trashTileById(page, deleted)])
      await view.getByRole('button', { name: 'Delete permanently' }).click()
      const dialog = confirmDialog(page)
      await expect(
        dialog.getByRole('heading', { name: /^Delete “.+” permanently\?$/ }),
      ).toBeVisible()
      await expect(dialog.getByTestId('delete-confirm')).toContainText(
        'It’s removed from the server with all its sizes. This can’t be undone.',
      )
      await expect(cancelButton(dialog)).toBeFocused()
      await usageNotice(dialog)
      await axe(page, testInfo, colorScheme, options)
      await dialog.getByRole('button', { name: 'Delete permanently' }).click()
      await expect(toast(page, /^Deleted “.+” permanently$/)).toBeVisible()
      await expect(view.getByText('Trash is empty')).toBeVisible()
      await axe(page, testInfo, colorScheme, options)
    })

    test('Empty trash deletes everything after the confirm', async ({
      page,
    }, testInfo) => {
      await openTrash(page, TRASH_ON)
      const view = trashView(page)
      await view.getByRole('button', { name: 'Empty trash' }).click()
      const dialog = confirmDialog(page)
      await expect(
        dialog.getByRole('heading', {
          name: 'Delete all 2 items in the Trash permanently?',
        }),
      ).toBeVisible()
      await expect(dialog.getByTestId('delete-confirm')).toContainText(
        'They’re removed from the server with all their sizes.',
      )
      await usageNotice(dialog)
      await axe(page, testInfo, colorScheme, options)
      await dialog.getByRole('button', { name: 'Delete permanently' }).click()
      await expect(toast(page, 'Deleted 2 items permanently')).toBeVisible()
      await expect(view.getByText('Trash is empty')).toBeVisible()
      await expect(trashTiles(page)).toHaveCount(0)
      await expectTrashCount(page, 0)
    })

    test('a click focuses, X, Ctrl/Cmd- and Shift-click select (D80); Esc clears, then leaves; the inspector is read-only (D79)', async ({
      page,
    }, testInfo) => {
      // Come from Press kit, so Esc has a folder to go back to.
      await openLibrary(page, `${PRESS_KIT}${TRASH_ON}`)
      await folderRow(page, 'Trash').click()
      await expect(trashView(page)).toBeVisible()
      await expect(trashTiles(page)).toHaveCount(2)
      const view = trashView(page)
      const [first, second] = [trashTiles(page).nth(0), trashTiles(page).nth(1)]
      const selected = page
        .getByRole('grid', { name: 'Trash' })
        .locator('[aria-selected="true"]')

      // A click only focuses; the read-only inspector shows that item.
      await first.click()
      await expect(first).toBeFocused()
      await expect(selected).toHaveCount(0)
      await expect(
        view.getByRole('button', { name: 'Select all' }),
      ).toBeVisible()
      await expectReadOnlyTrashInspector(page)
      await axe(page, testInfo, colorScheme, options)

      // X selects the focused tile; Ctrl/Cmd-click adds another.
      await page.keyboard.press('x')
      await expect(first).toHaveAttribute('aria-selected', 'true')
      await expect(view.getByText('1 selected')).toBeVisible()
      await second.click({ modifiers: ['ControlOrMeta'] })
      await expect(selected).toHaveCount(2)
      await expect(view.getByText('2 selected')).toBeVisible()
      // Several trashed items: read-only too, with the same two actions.
      const panel = inspector(page)
      await expect(panel.getByTestId('trash-notice')).toHaveText(
        'In the Trash. Restore them to edit them.',
      )
      expect(await buttonTexts(panel.getByTestId('batch-actions'))).toEqual([
        'Restore',
        'Delete permanently',
      ])
      await axe(page, testInfo, colorScheme, options)

      // Enter opens nothing in the Trash.
      await page.keyboard.press('Enter')
      expect(new URL(page.url()).searchParams.get('item')).toBeNull()

      // Space peeks at the focused tile, read-only (D88); Space and Esc close
      // it, and the keyboard stays on the tile.
      const peek = page.getByRole('figure', {
        name: `Quick peek: ${await second.getAttribute('aria-label')}`,
      })
      await page.keyboard.press(' ')
      await expect(peek).toBeVisible()
      await expect(peek.getByRole('button')).toHaveCount(0)
      await expect(peek).not.toContainText('Enter')
      await page.keyboard.press('Enter')
      expect(new URL(page.url()).searchParams.get('item')).toBeNull()
      await page.keyboard.press(' ')
      await expect(peek).toHaveCount(0)
      await expect(second).toBeFocused()
      await page.keyboard.press(' ')
      await expect(peek).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(peek).toHaveCount(0)
      await expect(second).toBeFocused()
      await expect(selected).toHaveCount(2)

      // Esc clears the selection first and stays.
      await page.keyboard.press('Escape')
      await expect(selected).toHaveCount(0)
      await expect(view).toBeVisible()

      // Shift-click selects the range from the focused tile.
      await first.click()
      await second.click({ modifiers: ['Shift'] })
      await expect(selected).toHaveCount(2)
      await page.keyboard.press('Escape')
      await expect(selected).toHaveCount(0)

      // With nothing selected, Esc leaves for the folder you came from.
      await page.keyboard.press('Escape')
      await expect(view).toHaveCount(0)
      await expect.poll(() => folderParam(page)).toBe('15')
      await expect(mediaTiles(page)).toHaveCount(6)
    })
  })

  test.describe(`download (${colorScheme})`, () => {
    test.use({ colorScheme })

    test('one item downloads at once, with a toast naming it', async ({
      page,
    }, testInfo) => {
      await openLibrary(page, TRASH_OFF)
      await tileById(page, UNUSED).click()
      const download = page.waitForEvent('download')
      await inspector(page)
        .getByTestId('item-actions')
        .getByRole('button', { name: 'Download' })
        .click()
      await expect(
        toast(page, /^Downloading “[^”]+\.jpg” · \d+(\.\d)? MB$/),
      ).toBeVisible()
      expect((await download).suggestedFilename()).toMatch(/\.jpg$/)
      await axe(page, testInfo, colorScheme, options)
    })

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
      await axe(page, testInfo, colorScheme, options)
      expect(downloads).toHaveLength(0)
      await offer.getByRole('button', { name: 'Download 3' }).click()
      await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(3)
      const names = downloads.map((download) => download.suggestedFilename())
      expect(new Set(names).size).toBe(3)
    })
  })
}
