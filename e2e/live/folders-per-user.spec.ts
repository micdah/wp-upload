import type { Page, Route } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import {
  folderRowNames,
  folderTree,
  openLibraryAt,
  perUserNotice,
} from '../support/library.ts'
import { logIn } from '../support/session.ts'
import { folderRow, mediaTiles, tileById, toast } from '../support/trash.ts'
import {
  expectDone,
  forgetServerUploads,
  pickFiles,
  png,
  trayRow,
} from '../support/upload.ts'
import {
  restoreDefaultVariant,
  setVariant,
  useVariant,
} from '../support/variants.ts'
import {
  createPost,
  createUserFolder,
  deleteFolder,
  deleteFoldersNamed,
  deleteMedia,
  deleteMediaNamed,
  deletePost,
  fileIntoUserFolder,
  leaveApp,
  mediaNamed,
  TestData,
  uniqueName,
  uploadImage,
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

// Variant switches, test data and uploads take longer than the default.
test.describe.configure({ timeout: 120_000 })

type Fixture = {
  name: string
  mine: number
  own: number
  hidden: number
}

let data = new TestData()

/** Creates the fixture, registering each piece for removal as it is made. */
async function createFixture(page: Page): Promise<Fixture> {
  const request = page.request
  const name = uniqueName('peruser')
  data.add(() => deleteMediaNamed(request, name))
  const appUser = await wpUserId(request, 'app')
  const admin = await wpUserId(request, 'admin')
  const own = await uploadImage(request, 'app', `${name}own`)
  data.add(() => deleteMedia(request, own))
  const hidden = await uploadImage(request, 'author', `${name}hidden`)
  data.add(() => deleteMedia(request, hidden))
  const draft = await createPost(request, 'author', {
    title: `${name} draft`,
    status: 'draft',
  })
  data.add(() => deletePost(request, draft))
  await wpJson(request, 'author', 'POST', `wp/v2/media/${hidden}`, {
    post: draft,
  })
  const mine = await createUserFolder(request, appUser, `${name}mine`)
  data.add(() => deleteFolder(request, mine))
  const theirs = await createUserFolder(request, admin, `${name}theirs`)
  data.add(() => deleteFolder(request, theirs))
  await fileIntoUserFolder(request, appUser, mine, [own, hidden])
  await waitForFolder(page, mine)
  return { name, mine, own, hidden }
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

test.beforeEach(() => {
  data = new TestData()
})

test.afterEach(async ({ page }) => {
  await leaveApp(page)
  await forgetServerUploads(page.request)
  await data.remove()
})

/** The app's rev poll interval while online. */
const REV_POLL_MS = 15_000

test.describe('per-user folders as an Editor', () => {
  useVariant({ peruser: 'on' })

  test('shows only the user’s own folders, read-only, filters by them, and files no upload into them', async ({
    page,
  }, testInfo) => {
    const made = await createFixture(page)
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
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
    const [uploaded] = await mediaNamed(page.request, upload)
    expect(uploaded, 'WordPress has the upload').toBeGreaterThan(0)
    // In per-user mode an item's folder is the one in the caller's own tree.
    const response = await page.request.get(`api/library/items?ids=${uploaded}`)
    expect(response.ok()).toBe(true)
    const { items } = (await response.json()) as {
      items: { folder: number | null }[]
    }
    expect(items).toHaveLength(1)
    expect(items[0]?.folder ?? 0).toBe(0)
  })
})

test.describe('per-user folders as an Author', () => {
  useVariant({ peruser: 'on', role: 'author' })

  test('shows only the Author’s own folders, counting only what the Author can see', async ({
    page,
  }) => {
    const made = await createFixture(page)
    await openLibraryAt(page, `folder=${made.mine}`, 1)
    await expect(perUserNotice(page)).toBeVisible()
    expect(await folderRows(page)).toEqual([`${made.name}mine , 1 file`])
    await expect(tileById(page, made.own)).toBeVisible()
  })
})

test.describe('switching to per-user mode while the app is open', () => {
  // The browser logs the refused request.
  test.use({ allowedConsoleErrors: [/status of 409 \(Conflict\)/] })

  test.beforeEach(async ({ page }) => {
    await logIn(page)
  })

  test.afterEach(async ({ page }) => {
    await restoreDefaultVariant(page)
  })

  test('refuses a new folder, says why, and turns the column read-only', async ({
    page,
  }, testInfo) => {
    await openLibraryAt(page, '')
    await expect(folderRow(page, 'Products')).toBeVisible()
    await expect(perUserNotice(page)).toHaveCount(0)

    // The app hasn't seen the new rev yet when the user acts: until then its
    // rev polls get the rev from before the switch, so none is left waiting.
    // From the moment the user acts, they are held.
    const before = await (await page.request.get('api/library/rev')).json()
    let revPolls: 'stale' | 'held' | 'through' = 'stale'
    const held: Route[] = []
    let lastStaleAt = 0
    let firstHeldAt = 0
    await page.route('**/api/library/rev', async (route) => {
      if (revPolls === 'held') {
        firstHeldAt ||= Date.now()
        held.push(route)
      } else if (revPolls === 'stale') {
        lastStaleAt = Date.now()
        await route.fulfill({ json: before })
      } else {
        await route.continue()
      }
    })
    await setVariant(page.request, { peruser: 'on' })
    // A poll now (the app polls when the page shows again) starts the 15 s
    // poll interval from a known time.
    await page.evaluate(() =>
      window.dispatchEvent(new Event('visibilitychange')),
    )
    await expect.poll(() => lastStaleAt).toBeGreaterThan(0)

    const name = uniqueName('refused')
    // A folder by this name exists only if the refusal failed.
    data.add(() => deleteFoldersNamed(page.request, name))
    await page.getByRole('button', { name: 'New folder' }).click()
    const input = page.getByRole('textbox', { name: 'New folder name' })
    await expect(input).toBeFocused()
    await input.fill(name)
    // The app still thinks folders can change, so the plugin refuses.
    const refused = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith('/api/library/folders'),
    )
    revPolls = 'held'
    await input.press('Enter')
    const answer = await refused
    expect(answer.status()).toBe(409)
    expect(((await answer.json()) as { code: string }).code).toBe(
      'wpu_filebird_per_user',
    )
    await expect(
      toast(
        page,
        'Folder changes are off: FileBird’s per-user folders aren’t supported.',
      ),
    ).toBeVisible()
    await expect(folderRow(page, name)).toHaveCount(0)

    // The refusal makes the app poll the rev at once, not at its next 15 s
    // poll, and the server ask the plugin again rather than answer from its
    // last poll, so that poll sees the switch.
    await expect
      .poll(() => held.length, { timeout: REV_POLL_MS })
      .toBeGreaterThan(0)
    expect(firstHeldAt - lastStaleAt).toBeLessThan(REV_POLL_MS - 5_000)
    // From here every poll goes through, also one that comes in meanwhile.
    revPolls = 'through'
    for (const route of held) {
      await route.continue()
    }
    await page.unroute('**/api/library/rev')
    await expect(perUserNotice(page)).toBeVisible({ timeout: 5_000 })
    await expect(folderRow(page, 'Products')).toHaveCount(0)
    await expect(folderTree(page)).toBeVisible()
    await expectNoAxeViolationsInBothSchemes(page, testInfo)
  })
})
