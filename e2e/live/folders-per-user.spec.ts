import type { Page, Route } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import { expectDone, pickFiles, png, trayRow } from '../support/b2-upload.ts'
import { folderRow, mediaTiles, tileById, toast } from '../support/b3.ts'
import { pollRevNow } from '../support/b4-system.ts'
import { expect, test } from '../support/fixtures.ts'
import {
  folderRowNames,
  folderTree,
  openLibraryAt,
  perUserNotice,
  SLOW_MS,
} from '../support/library.ts'
import { logIn } from '../support/session.ts'
import {
  DEFAULT_VARIANT,
  setVariant,
  switchVariant,
  useVariant,
} from '../support/variants.ts'
import {
  createPost,
  createUserFolder,
  deleteFolder,
  deleteMedia,
  deleteMediaNamed,
  deletePost,
  fileIntoUserFolder,
  mediaNamed,
  uniqueName,
  uploadImage,
  wpEval,
  wpJson,
  wpUserId,
} from '../support/wordpress.ts'

// FileBird's per-user mode ("Each user has his own folders"): each WordPress
// user has a folder tree of their own, which FileBird keeps apart by owner.
// The app shows the app user's tree read-only, the plugin refuses every
// folder change, and the server files no upload into a folder.
//
// Each test makes its own folders through FileBird's own functions: one in
// the app user's tree with two images, one of them another user's image
// attached to that user's draft (which an Author can't see), and one in the
// administrator's tree, which the app user must never see.

type Fixture = {
  name: string
  mine: number
  theirs: number
  own: number
  hidden: number
  draft: number
}

let fixture: Fixture | null = null

async function createFixture(page: Page): Promise<Fixture> {
  const request = page.request
  const name = uniqueName('peruser')
  const appUser = await wpUserId(request, 'app')
  const admin = await wpUserId(request, 'admin')
  const own = await uploadImage(request, 'app', `${name}own`)
  const hidden = await uploadImage(request, 'author', `${name}hidden`)
  const draft = await createPost(request, 'author', {
    title: `${name} draft`,
    status: 'draft',
  })
  await wpJson(request, 'author', 'POST', `wp/v2/media/${hidden}`, {
    post: draft,
  })
  const mine = await createUserFolder(request, appUser, `${name}mine`)
  const theirs = await createUserFolder(request, admin, `${name}theirs`)
  await fileIntoUserFolder(request, appUser, mine, [own, hidden])
  return { name, mine, theirs, own, hidden, draft }
}

async function removeFixture(page: Page, made: Fixture): Promise<void> {
  const request = page.request
  await deleteMedia(request, made.own)
  await deleteMedia(request, made.hidden)
  await deletePost(request, made.draft)
  await deleteFolder(request, made.mine)
  await deleteFolder(request, made.theirs)
  await deleteMediaNamed(request, made.name)
}

/** Waits until the app's folder tree lists the fixture's folder. */
async function waitForFolder(page: Page, id: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await page.request.get('api/library/folders')
        const tree = (await response.json()) as { folders?: { id: number }[] }
        return tree.folders?.some((folder) => folder.id === id) ?? false
      },
      { timeout: 20_000, intervals: [250, 500, 1000] },
    )
    .toBe(true)
}

/** The column's rows after All files and Uncategorized. */
async function folderRows(page: Page): Promise<string[]> {
  await expect(folderRow(page, 'Uncategorized')).toBeVisible()
  const names = await folderRowNames(page)
  expect(names[0]).toMatch(/^All files , /)
  expect(names[1]).toMatch(/^Uncategorized , /)
  return names.slice(2)
}

test.describe('per-user folders as an Editor', () => {
  useVariant({ peruser: 'on' })

  test.beforeEach(async ({ page }) => {
    fixture = await createFixture(page)
    await waitForFolder(page, fixture.mine)
  })

  test.afterEach(async ({ page }) => {
    if (fixture) {
      await removeFixture(page, fixture)
      fixture = null
    }
  })

  test('shows only the user’s own folders, read-only, filters by them, and files no upload into them', async ({
    page,
  }, testInfo) => {
    const made = fixture as Fixture
    await openLibraryAt(page, '')
    await expect(perUserNotice(page)).toBeVisible()
    expect(await folderRows(page)).toEqual([`${made.name}mine , 2 files`])
    await expectNoAxeViolationsInBothSchemes(page, testInfo)

    await folderRow(page, `${made.name}mine`).click()
    await expect
      .poll(() => new URL(page.url()).searchParams.get('folder'))
      .toBe(String(made.mine))
    await expect(mediaTiles(page)).toHaveCount(2)
    await expect(tileById(page, made.own)).toBeVisible()
    await expect(tileById(page, made.hidden)).toBeVisible()

    // An upload into the open folder lands in the library, unfiled, and the
    // tray says why.
    const upload = `${made.name}upload`
    await pickFiles(page, [png(`${upload}.png`, 60, 40)])
    await expectDone(page, 1, 60_000)
    await expect(trayRow(page, upload)).toContainText(
      `not filed in “${made.name}mine”: FileBird is in per-user mode, where the app can’t file uploads into folders.`,
    )
    const [uploaded] = await mediaNamed(page.request, upload)
    expect(uploaded, 'WordPress has the upload').toBeGreaterThan(0)
    const response = await page.request.get(`api/library/items?ids=${uploaded}`)
    const { items } = (await response.json()) as {
      items: { folder: number | null }[]
    }
    expect(items[0]?.folder ?? 0).toBe(0)
    await expect(folderRow(page, `${made.name}mine`)).toHaveAccessibleName(
      `${made.name}mine , 2 files`,
    )
    await expect(mediaTiles(page)).toHaveCount(2)
  })
})

test.describe('per-user folders as an Author', () => {
  useVariant({ peruser: 'on', role: 'author' })

  test.beforeEach(async ({ page }) => {
    fixture = await createFixture(page)
    await waitForFolder(page, fixture.mine)
  })

  test.afterEach(async ({ page }) => {
    if (fixture) {
      await removeFixture(page, fixture)
      fixture = null
    }
  })

  test('shows only the Author’s own folders, counting only what the Author can see', async ({
    page,
  }) => {
    const made = fixture as Fixture
    await openLibraryAt(page, `folder=${made.mine}`, 1)
    await expect(perUserNotice(page)).toBeVisible()
    expect(await folderRows(page)).toEqual([`${made.name}mine , 1 file`])
    await expect(tileById(page, made.own)).toBeVisible()
  })
})

test.describe('switching to per-user mode while the app is open', () => {
  // The browser logs the refused request.
  test.use({ allowedConsoleErrors: [/status of 409 \(Conflict\)/] })

  let folderName: string | null = null

  test.beforeEach(async ({ page }) => {
    await logIn(page)
  })

  test.afterEach(async ({ page }) => {
    await logIn(page)
    await switchVariant(page, DEFAULT_VARIANT)
    if (folderName) {
      // Only if the refusal failed: a folder by this name in any tree.
      await wpEval(
        page.request,
        `global $wpdb;
         foreach ($wpdb->get_col($wpdb->prepare("SELECT id FROM {$wpdb->prefix}fbv WHERE name = %s", ${JSON.stringify(folderName)})) as $id) {
           \\FileBird\\Model\\Folder::deleteFolderAndItsChildren((int) $id);
         }`,
      )
      folderName = null
    }
  })

  test('refuses a new folder, says why, and turns the column read-only', async ({
    page,
  }) => {
    await openLibraryAt(page, '')
    await expect(folderRow(page, 'Products')).toBeVisible()
    await expect(perUserNotice(page)).toHaveCount(0)

    // The app hasn't polled the new rev yet when the user acts: its rev
    // polls wait until the folder change has been answered.
    const held: Route[] = []
    await page.route('**/api/library/rev', (route) => {
      held.push(route)
    })
    await setVariant(page.request, { peruser: 'on' })

    folderName = uniqueName('refused')
    await page.getByRole('button', { name: 'New folder' }).click()
    const input = page.getByRole('textbox', { name: 'New folder name' })
    await expect(input).toBeFocused()
    await input.fill(folderName)
    // The app still thinks folders can change, so the plugin refuses.
    const refused = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith('/api/library/folders'),
    )
    await input.press('Enter')
    expect((await refused).status()).toBe(409)
    expect(((await (await refused).json()) as { code: string }).code).toBe(
      'wpu_filebird_per_user',
    )
    await expect(
      toast(
        page,
        'Folder changes are off: FileBird’s per-user folders aren’t supported.',
      ),
    ).toBeVisible()
    await expect(folderRow(page, folderName)).toHaveCount(0)

    await page.unroute('**/api/library/rev')
    for (const route of held) {
      await route.continue()
    }
    // The user comes back to the tab, so the app polls the rev at once. The
    // refusal made the server ask the plugin again rather than answer from
    // its last poll, so that poll sees the switch.
    await pollRevNow(page)
    await expect(perUserNotice(page)).toBeVisible({ timeout: SLOW_MS })
    await expect(folderRow(page, 'Products')).toHaveCount(0)
    await expect(folderTree(page)).toBeVisible()
  })
})
