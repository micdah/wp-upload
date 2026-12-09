import type { Page } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import { expectDone, pickFiles, png } from '../support/b2-upload.ts'
import {
  confirmDialog,
  ctrlClick,
  folderRow,
  mediaTiles,
  openTrash,
  tileById,
  toast,
  trashTileById,
  trashView,
} from '../support/b3.ts'
import { banner } from '../support/b4-system.ts'
import { expect, test } from '../support/fixtures.ts'
import {
  infoPanel,
  inspector,
  openLibraryAt,
  SLOW_MS,
} from '../support/library.ts'
import { logIn } from '../support/session.ts'
import {
  DEFAULT_VARIANT,
  switchVariant,
  useVariant,
} from '../support/variants.ts'
import {
  createPost,
  deleteFolder,
  deleteMedia,
  deleteMediaNamed,
  deletePost,
  mediaNamed,
  uniqueName,
  uploadImage,
  wpJson,
  wpMedia,
} from '../support/wordpress.ts'

// The app user as a WordPress Author: WordPress decides per item what an
// Author may edit or delete (their own uploads only) and what they may see
// (not what is attached to another user's draft), and the app follows it.
//
// The tests work on images they upload themselves: the Author's own, uploaded
// as the app user, and another user's, uploaded as the separate Author user.
// One unique word in their names shows only them in a search.

type Fixture = {
  name: string
  ids: number[]
  posts: number[]
  folders: number[]
}

let fixture: Fixture = { name: '', ids: [], posts: [], folders: [] }

async function removeFixture(page: Page): Promise<void> {
  for (const id of fixture.ids) {
    await deleteMedia(page.request, id)
  }
  await deleteMediaNamed(page.request, fixture.name)
  for (const id of fixture.posts) {
    await deletePost(page.request, id)
  }
  for (const id of fixture.folders) {
    await deleteFolder(page.request, id)
  }
}

/** Uploads `<fixture name><suffix>.png` as `user`; its id. */
async function upload(
  page: Page,
  user: 'app' | 'author',
  suffix: string,
): Promise<number> {
  const id = await uploadImage(page.request, user, `${fixture.name}${suffix}`)
  fixture.ids.push(id)
  return id
}

/** Selects exactly this tile: on a page with nothing selected, a Ctrl/Cmd-click. */
async function selectOnly(page: Page, id: number): Promise<void> {
  await ctrlClick([tileById(page, id)])
  await expect(
    page.getByRole('grid', { name: 'Media' }).locator('[aria-selected="true"]'),
  ).toHaveCount(1)
}

test.beforeEach(() => {
  fixture = { name: uniqueName('author'), ids: [], posts: [], folders: [] }
})

test.afterEach(async ({ page }) => {
  await removeFixture(page)
})

test.describe('as an Author', () => {
  useVariant({ role: 'author' })

  test('another user’s item is read-only, and a mixed selection edits and deletes only the own items', async ({
    page,
  }, testInfo) => {
    const own = [await upload(page, 'app', 'a'), await upload(page, 'app', 'b')]
    const theirs = await upload(page, 'author', 'c')
    await openLibraryAt(page, `q=${fixture.name}`, 3)
    await expect(banner(page, 'Your access')).toContainText(
      'You’re signed in as an Author.',
    )

    await selectOnly(page, theirs)
    await expect(
      infoPanel(page).getByText(
        'You can view but not edit media uploaded by others (Author role).',
      ),
    ).toBeVisible({ timeout: SLOW_MS })
    await expect(
      infoPanel(page).getByRole('textbox', { name: 'Title', exact: true }),
    ).not.toBeEditable()
    await expect(
      infoPanel(page).getByRole('button', { name: 'Edit image' }),
    ).toBeDisabled()
    await expect(
      infoPanel(page).getByText('You can only change your own media'),
    ).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)

    await ctrlClick(own.map((id) => tileById(page, id)))
    await expect(
      inspector(page).getByText(
        'Changes apply to the 2 items you uploaded. 1 uploaded by others stay as they are.',
      ),
    ).toBeVisible({ timeout: SLOW_MS })
    const caption = inspector(page).getByLabel('Caption', { exact: true })
    const text = `Caption ${fixture.name}`
    await caption.fill(text)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect(toast(page, 'Updated caption on 2 items')).toBeVisible({
      timeout: SLOW_MS,
    })
    for (const id of own) {
      expect((await wpMedia(page.request, id))?.caption.raw).toBe(text)
    }
    expect((await wpMedia(page.request, theirs))?.caption.raw).toBe('')

    // A plain click focuses the grid and keeps the selection.
    const focus = tileById(page, own[0] as number)
    await focus.click()
    await expect(focus).toBeFocused()
    await page.keyboard.press('Shift+Delete')
    const dialog = confirmDialog(page)
    await expect(
      dialog.getByRole('heading', { name: 'Delete 2 items permanently?' }),
    ).toBeVisible({ timeout: SLOW_MS })
    await expect(dialog).toContainText(
      '1 item uploaded by others stays: you can only delete your own media.',
    )
    await dialog.getByRole('button', { name: 'Delete permanently' }).click()
    await expect(
      toast(
        page,
        'Deleted 2 items permanently · 1 item skipped: you can only delete your own media',
      ),
    ).toBeVisible({ timeout: SLOW_MS })
    for (const id of own) {
      expect(await wpMedia(page.request, id)).toBeNull()
    }
    expect((await wpMedia(page.request, theirs))?.status).toBe('inherit')
    await expect(mediaTiles(page)).toHaveCount(1)
  })
})

test.describe('as an Author with the Trash on', () => {
  useVariant({ role: 'author', trash: 'on' })

  test('the Author’s own upload can be edited, moved to the Trash beside another user’s item, and restored', async ({
    page,
  }) => {
    const theirs = await upload(page, 'author', 'theirs')
    await openLibraryAt(page, `q=${fixture.name}`, 1)
    const name = `${fixture.name}mine`
    await pickFiles(page, [png(`${name}.png`, 80, 50)])
    await expectDone(page, 1, 60_000)
    const [mine] = await mediaNamed(page.request, name)
    expect(mine, 'WordPress has the upload').toBeGreaterThan(0)
    fixture.ids.push(mine as number)
    await expect(mediaTiles(page)).toHaveCount(2)

    await selectOnly(page, mine as number)
    const title = infoPanel(page).getByRole('textbox', {
      name: 'Title',
      exact: true,
    })
    await expect(title).toBeEditable({ timeout: SLOW_MS })
    await title.fill(`${name} edited`)
    await page.keyboard.press('ControlOrMeta+Enter')
    await expect
      .poll(
        async () => (await wpMedia(page.request, mine as number))?.title.raw,
      )
      .toBe(`${name} edited`)

    await ctrlClick([tileById(page, theirs)])
    const focus = tileById(page, mine as number)
    await focus.click()
    await expect(focus).toBeFocused()
    await page.keyboard.press('Delete')
    const dialog = confirmDialog(page)
    await expect(
      dialog.getByRole('heading', { name: `Move “${name} edited” to Trash?` }),
    ).toBeVisible({ timeout: SLOW_MS })
    await expect(dialog).toContainText(
      '1 item uploaded by others stays: you can only delete your own media.',
    )
    const confirm = dialog.getByRole('button', { name: 'Move to Trash' })
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(
      toast(
        page,
        `Moved “${name} edited” to Trash · 1 item skipped: you can only delete your own media`,
      ),
    ).toBeVisible({ timeout: SLOW_MS })
    expect((await wpMedia(page.request, mine as number))?.status).toBe('trash')
    expect((await wpMedia(page.request, theirs))?.status).toBe('inherit')

    await openTrash(page)
    const trashed = trashTileById(page, mine as number)
    await expect(trashed).toBeVisible()
    await ctrlClick([trashed])
    await trashView(page).getByRole('button', { name: 'Restore' }).click()
    await expect(toast(page, `Restored “${name} edited”`)).toBeVisible({
      timeout: SLOW_MS,
    })
    await expect
      .poll(async () => (await wpMedia(page.request, mine as number))?.status)
      .toBe('inherit')
  })
})

test.describe('an Author’s folder counts', () => {
  test.beforeEach(async ({ page }) => {
    await logIn(page)
  })

  test.afterEach(async ({ page }) => {
    await logIn(page)
    await switchVariant(page, DEFAULT_VARIANT)
  })

  test('leave out what is attached to another user’s draft, as the folder’s view does', async ({
    page,
  }) => {
    const own = await upload(page, 'app', 'own')
    const visible = await upload(page, 'author', 'visible')
    const hidden = await upload(page, 'author', 'hidden')
    const draft = await createPost(page.request, 'author', {
      title: `${fixture.name} draft`,
      status: 'draft',
    })
    fixture.posts.push(draft)
    await wpJson(page.request, 'author', 'POST', `wp/v2/media/${hidden}`, {
      post: draft,
    })
    const created = await page.request.post('api/library/folders', {
      data: { name: fixture.name, parent: 0 },
    })
    expect(created.status()).toBe(201)
    const { folder } = (await created.json()) as { folder: { id: number } }
    fixture.folders.push(folder.id)
    const assigned = await page.request.post('api/library/folders/assign', {
      data: { folder: folder.id, ids: [own, visible, hidden] },
    })
    expect(assigned.ok()).toBe(true)

    // An Editor sees all three.
    await openLibraryAt(page, `folder=${folder.id}`, 3)
    await expect(folderRow(page, fixture.name)).toHaveAccessibleName(
      `${fixture.name} , 3 files`,
    )

    await switchVariant(page, { role: 'author' })
    await openLibraryAt(page, `folder=${folder.id}`, 2)
    await expect(folderRow(page, fixture.name)).toHaveAccessibleName(
      `${fixture.name} , 2 files`,
    )
    await expect(tileById(page, hidden)).toHaveCount(0)
  })
})
