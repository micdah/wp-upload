import type { Page } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import { pluginMissing, stubBootstrap } from '../support/bootstrap-stub.ts'
import { openEditorOn } from '../support/editor.ts'
import { expect, test } from '../support/fixtures.ts'
import { inspector } from '../support/library.ts'
import { logIn } from '../support/session.ts'
import {
  appSettled,
  openLibrary,
  openLibraryWithTree,
} from '../support/settled.ts'
import {
  confirmDialog,
  ctrlClick,
  idOf,
  mediaTiles,
  openTrash,
  selectionBar,
  trashTiles,
  usageNotice,
} from '../support/trash.ts'
import { dropFiles, expectDone, png, tray } from '../support/upload.ts'
import { useVariant } from '../support/variants.ts'
import {
  deleteMedia,
  deleteMediaNamed,
  leaveApp,
  uniqueName,
  uploadImage,
} from '../support/wordpress.ts'

// Axe in both colour schemes (WCAG 2.2 A and AA, ADR 0019) over the main screens of the
// production image, on the small seed. One test per screen group; each restores what it
// changed. How each screen behaves is tested elsewhere: these only reach the state and scan it.

type Item = {
  id: number
  mime: string
  perms: { edit: boolean }
  sizesPending: boolean
  restorable: boolean
}

/** The first tile on screen showing a JPEG the app user may edit. */
async function editableJpeg(page: Page): Promise<number> {
  const ids: number[] = []
  for (const tile of (await mediaTiles(page).all()).slice(0, 24)) {
    ids.push(await idOf(tile))
  }
  const response = await page.request.get(
    `api/library/items?ids=${ids.join(',')}&view=full`,
  )
  expect(response.ok()).toBe(true)
  const { items } = (await response.json()) as { items: Item[] }
  const byId = new Map(items.map((item) => [item.id, item]))
  const picked = ids.find((id) => {
    const item = byId.get(id)
    return (
      item?.mime === 'image/jpeg' &&
      item.perms.edit &&
      !item.sizesPending &&
      !item.restorable
    )
  })
  expect(picked, 'an editable JPEG among the first tiles').toBeTruthy()
  return picked as number
}

test.describe('logged out', () => {
  // `GET session` answers 401, which the browser logs.
  test.use({
    allowedConsoleErrors: [
      /Failed to load resource: the server responded with a status of 401/,
    ],
  })

  test('the login page', async ({ page }, testInfo) => {
    await page.goto('./')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Log in' }),
    ).toBeVisible({ timeout: 20_000 })
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
  })
})

test.describe('logged in', () => {
  test.beforeEach(async ({ page }) => {
    await logIn(page)
  })

  test('the library: folder tree, inspector, a batch selection and a delete confirm', async ({
    page,
  }, testInfo) => {
    await openLibraryWithTree(page)
    const [first, second] = [mediaTiles(page).nth(0), mediaTiles(page).nth(1)]
    await first.click()
    await expect(first).toBeFocused()
    await expect(
      inspector(page).getByRole('region', { name: 'Info' }),
    ).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)

    await ctrlClick([first, second])
    await expect(selectionBar(page)).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
    await page.keyboard.press('Escape')
    await expect(selectionBar(page)).toBeHidden()

    // Trash is off on the stack: Shift+Delete asks before deleting for good. Esc cancels.
    await first.click()
    await page.keyboard.press('Shift+Delete')
    const dialog = confirmDialog(page)
    await expect(
      dialog.getByRole('heading', { name: /^Delete “.+” permanently\?$/ }),
    ).toBeVisible()
    await usageNotice(dialog)
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(first).toBeVisible()
  })

  test('detail view', async ({ page }, testInfo) => {
    await openLibrary(page)
    await mediaTiles(page).first().dblclick()
    const detail = page.getByRole('region', { name: 'Detail' })
    await expect(detail.locator('[data-mm-stage-media]')).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
  })

  test('image editor', async ({ page }, testInfo) => {
    await openLibrary(page, 'type=image')
    await openEditorOn(page, await editableJpeg(page))
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
    // Nothing was changed, so leaving saves nothing.
    await leaveApp(page)
  })

  test('the upload tray with a finished upload', async ({ page }, testInfo) => {
    const name = uniqueName('axetray')
    try {
      await openLibrary(page)
      await dropFiles(page, [png(`${name}.png`)])
      await expectDone(page, 1, 60_000)
      await expect(tray(page)).toBeVisible()
      await expectNoAxeViolationsInBothSchemes(page, testInfo)
    } finally {
      await leaveApp(page)
      await deleteMediaNamed(page.request, name)
    }
  })

  test('the command palette and the shortcut sheet', async ({
    page,
  }, testInfo) => {
    await openLibrary(page)
    await mediaTiles(page).first().click()
    await page.keyboard.press('?')
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(sheet).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(
      palette.getByRole('combobox', {
        name: 'Search actions, folders and media',
      }),
    ).toBeFocused()
    await expect(palette.getByRole('option').first()).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
  })

  test('a system screen: onboarding without the companion plugin', async ({
    page,
  }, testInfo) => {
    await stubBootstrap(page, pluginMissing)
    await page.goto('./')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Install the companion plugin to use the media manager',
      { timeout: 20_000 },
    )
    await appSettled(page)
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
  })

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test('the library on a phone', async ({ page }, testInfo) => {
      await openLibrary(page)
      await expect(page.locator('[data-viewport="phone"]')).toBeVisible()
      await expectNoAxeViolationsInBothSchemes(page, testInfo)
    })
  })
})

test.describe('Trash on', () => {
  useVariant({ trash: 'on' })

  test('the Trash view with a trashed item', async ({ page }, testInfo) => {
    const id = await uploadImage(page.request, 'app', uniqueName('axetrash'))
    try {
      const trashed = await page.request.post('api/library/items/delete', {
        data: { ids: [id], mode: 'trash' },
      })
      expect(trashed.ok(), 'move the item to the Trash').toBe(true)
      await openTrash(page)
      await expect(trashTiles(page)).not.toHaveCount(0)
      await expectNoAxeViolationsInBothSchemes(page, testInfo)
    } finally {
      await leaveApp(page)
      await deleteMedia(page.request, id)
    }
  })
})
