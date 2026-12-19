import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { appSettled, openLibrary, reloadLibrary } from '../support/settled.ts'
import { leaveApp } from '../support/wordpress.ts'

// The inspector against the stack's WordPress (the `small` seed): autosaved
// alt text, Save & next and batch editing persist across a reload, Undo puts
// the old values back, attach and detach go through the post picker
// (published posts only: it uses WordPress's own search), and the Usage
// panel answers from the plugin's index.
//
// Each test snapshots the items it is about to change (through the app's
// own API), and afterEach writes the snapshot back, so a failing test
// doesn't leave the seed changed.

type Snapshot = {
  id: number
  title: string
  alt: string
  caption: string
  description: string
  post: number | null
}

function tiles(page: Page): Locator {
  return page.getByRole('gridcell')
}

/**
 * A toast with this text. The live region repeats what toasts say, so
 * page-wide text queries match twice; this looks in notifications only.
 */
function toastWith(page: Page, text: string | RegExp): Locator {
  return page.locator('.mantine-Notification-root').filter({ hasText: text })
}

function panel(page: Page): Locator {
  return page.getByTestId('inspector-panel')
}

async function tileId(tile: Locator): Promise<number> {
  return Number(await tile.getAttribute('data-mm-tile'))
}

/** Selects `id` on a page with nothing selected (a plain click only focuses). */
async function selectOnly(page: Page, id: number): Promise<void> {
  await page
    .locator(`[data-mm-tile="${id}"]`)
    .click({ modifiers: ['ControlOrMeta'] })
  await expect(page.locator(`[data-mm-tile="${id}"]`)).toHaveAttribute(
    'aria-selected',
    'true',
  )
  // The inspector shows the item's own values.
  await appSettled(page)
}

/** The items' current metadata, read through `items?view=full`. */
async function snapshot(page: Page, ids: number[]): Promise<Snapshot[]> {
  const response = await page.request.get(
    `api/library/items?ids=${ids.join(',')}&view=full`,
  )
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    items: (Omit<Snapshot, 'post'> & {
      attachedTo: { postId: number } | null
    })[]
  }
  return body.items.map((item) => ({
    id: item.id,
    title: item.title,
    alt: item.alt,
    caption: item.caption,
    description: item.description,
    post: item.attachedTo?.postId ?? null,
  }))
}

/** Writes snapshots back with `PATCH items/:id`. */
async function restore(page: Page, snapshots: Snapshot[]): Promise<void> {
  for (const { id, ...fields } of snapshots) {
    const response = await page.request.patch(`api/library/items/${id}`, {
      data: fields,
    })
    expect(response.status(), `restore item ${id}`).toBe(200)
  }
}

/** Holds every item PATCH a moment, so "Saving…" is observable. */
async function delayItemPatches(page: Page): Promise<void> {
  await page.route('**/api/library/items/*', async (route) => {
    if (route.request().method() === 'PATCH') {
      await new Promise((resolve) => setTimeout(resolve, 600))
    }
    await route.continue()
  })
}

/** The first tile whose item is an image (it has an Alt text field). */
async function firstImageTile(page: Page): Promise<Locator> {
  const count = await tiles(page).count()
  for (let index = 0; index < count; index++) {
    const tile = tiles(page).nth(index)
    const name = (await tile.getAttribute('aria-label')) ?? ''
    await tile.click()
    // The inspector shows this item's fields before asking about Alt text
    // (isVisible() doesn't wait).
    await expect(page.getByTestId('file-name')).toHaveAttribute('title', name)
    await expect(page.getByLabel('Title', { exact: true })).toBeVisible()
    await appSettled(page)
    if (await page.getByLabel('Alt text', { exact: true }).isVisible()) {
      return tile
    }
  }
  throw new Error('no image tile on the first screen')
}

test.describe('inspector', () => {
  let changed: Snapshot[] = []

  test.beforeEach(async ({ page }) => {
    changed = []
    await logIn(page)
  })

  test.afterEach(async ({ page }) => {
    await leaveApp(page)
    await restore(page, changed)
  })

  test('alt text autosaves (Unsaved → Saving… → Saved), Esc reverts, the title commits on blur; both survive a reload', async ({
    page,
  }) => {
    await delayItemPatches(page)
    await openLibrary(page)
    const tile = await firstImageTile(page)
    const id = await tileId(tile)
    changed = await snapshot(page, [id])
    const altField = page.getByTestId('field-alt')
    const titleField = page.getByTestId('field-title')
    const alt = page.getByLabel('Alt text', { exact: true })
    const title = page.getByLabel('Title', { exact: true })
    const originalTitle = await title.inputValue()
    const text = `Inspector alt ${Date.now()}`

    await alt.fill(text)
    await expect(altField.getByText('Unsaved', { exact: true })).toBeVisible()
    await page.keyboard.press('Control+Enter')
    await expect(altField.getByText('Saving…')).toBeVisible()
    await expect(altField.getByText('Saved')).toBeVisible()

    // Esc reverts unsaved text and keeps the field.
    await alt.fill('not kept')
    await page.keyboard.press('Escape')
    await expect(alt).toHaveValue(text)
    await expect(alt).toBeFocused()

    // The title field commits on blur.
    await title.fill(`${originalTitle} (edited)`)
    await tile.click()
    await expect(titleField.getByText('Saving…')).toBeVisible()
    await expect(titleField.getByText('Saved')).toBeVisible()

    await reloadLibrary(page)
    await page.locator(`[data-mm-tile="${id}"]`).click()
    await expect(alt).toHaveValue(text)
    await expect(title).toHaveValue(`${originalTitle} (edited)`)
  })

  test('Save & next saves the title and moves on; it survives a reload', async ({
    page,
  }) => {
    await openLibrary(page)
    const first = await tileId(tiles(page).nth(0))
    const second = await tileId(tiles(page).nth(1))
    changed = await snapshot(page, [first, second])
    await selectOnly(page, first)
    const title = panel(page).getByLabel('Title', { exact: true })
    const original = await title.inputValue()
    const text = `${original} (edited)`
    await title.fill(text)
    await page.keyboard.press('Enter')
    await expect(page.locator(`[data-mm-tile="${second}"]`)).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(title).toBeFocused()

    // The save has answered before the reload.
    await appSettled(page)
    await reloadLibrary(page)
    await selectOnly(page, first)
    await expect(title).toHaveValue(text)
  })

  test('batch caption on two items, then Undo restores both', async ({
    page,
  }) => {
    await openLibrary(page)
    const first = await tileId(tiles(page).nth(0))
    const second = await tileId(tiles(page).nth(1))
    changed = await snapshot(page, [first, second])
    await selectOnly(page, second)
    await page
      .locator(`[data-mm-tile="${first}"]`)
      .click({ modifiers: ['ControlOrMeta'] })
    await expect(panel(page).getByText('Editing 2 items')).toBeVisible()
    const caption = panel(page).getByLabel('Caption', { exact: true })
    const text = `Batch caption ${Date.now()}`
    await caption.fill(text)
    await page.keyboard.press('Control+Enter')
    await expect(toastWith(page, 'Updated caption on 2 items')).toBeVisible()

    await reloadLibrary(page)
    await selectOnly(page, first)
    await expect(caption).toHaveValue(text)

    // Undo is gone after a reload; batch again, then Undo that one.
    await page
      .locator(`[data-mm-tile="${second}"]`)
      .click({ modifiers: ['ControlOrMeta'] })
    await expect(panel(page).getByText('Editing 2 items')).toBeVisible()
    await caption.fill(`${text} again`)
    await page.keyboard.press('Control+Enter')
    await expect(toastWith(page, 'Updated caption on 2 items')).toBeVisible()
    await toastWith(page, 'Updated caption on 2 items')
      .getByRole('button', { name: 'Undo' })
      .click()
    await expect(toastWith(page, 'Restored caption on 2 items')).toBeVisible()
    await expect(caption).toHaveValue(text)
  })

  test('attach and detach through the post picker (published posts)', async ({
    page,
  }) => {
    await openLibrary(page)
    const id = await tileId(tiles(page).nth(2))
    changed = await snapshot(page, [id])
    await selectOnly(page, id)
    await page
      .getByRole('navigation', { name: 'Inspector panels' })
      .getByRole('button', { name: /^Usage/ })
      .click()
    const attachedTo = panel(page).getByTestId('attached-to')
    await expect(attachedTo).toBeVisible()
    await appSettled(page)
    // Start detached, whatever the seed says.
    const detach = panel(page).getByRole('button', { name: 'Detach' })
    if (await detach.isVisible()) {
      await detach.click()
      await expect(toastWith(page, /Detached from/)).toBeVisible()
    }
    await expect(attachedTo).toHaveText('Not attached')

    await panel(page).getByRole('button', { name: 'Attach to…' }).click()
    const picker = page.getByRole('dialog', {
      name: 'Attach to a post or page',
    })
    const options = picker.getByRole('option')
    await expect(options.first()).toBeVisible()
    await appSettled(page)
    // Core search lists published posts only.
    for (const meta of await options.allTextContents()) {
      expect(meta).toMatch(/Published/)
    }
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(toastWith(page, /Attached to “/)).toBeVisible()
    await expect(picker).toBeHidden()

    // WordPress kept it.
    await reloadLibrary(page)
    await selectOnly(page, id)
    await expect(attachedTo).not.toHaveText('Not attached')
    const [after] = await snapshot(page, [id])
    expect(after?.post).not.toBeNull()

    await panel(page).getByRole('button', { name: 'Detach' }).click()
    await expect(attachedTo).toHaveText('Not attached')
    await toastWith(page, /Detached from/)
      .getByRole('button', { name: 'Undo' })
      .click()
    await expect(attachedTo).not.toHaveText('Not attached')
  })

  test('the Usage panel answers from the index', async ({ page }) => {
    await openLibrary(page)
    await tiles(page).first().click()
    await page
      .getByRole('navigation', { name: 'Inspector panels' })
      .getByRole('button', { name: /^Usage/ })
      .click()
    await expect(panel(page).getByText(/aren’t detected/)).toBeVisible()
  })
})
