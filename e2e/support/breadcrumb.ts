import type { Locator, Page, TestInfo } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from './axe.ts'
import { clientFlow, expect, test } from './fixtures.ts'

// The toolbar's folder breadcrumb (D91) end to end, shared by the mock and
// live projects: a nested folder's path, its ancestors opening with a URL
// replace, the "…" menu of a collapsed path, the special folders as one
// segment, a one-row toolbar at 900, 1024 and 1280 px, the tablet's
// breadcrumb and none on a phone. Axe runs in both colour schemes on the path
// and on the open menu.
//
// Nothing here changes the library: the URL is the only state touched.

export type BreadcrumbOptions = {
  // Runs before each test, e.g. logging in for the live project.
  prepare?: (page: Page) => Promise<void>
  // Elements axe should skip (the mock's dev scenario switcher).
  axeExclude?: string[]
  // A folder two levels down, top down: ['Blog', '2026', 'Spring campaign'].
  nested: [string, string, string]
  // The live project: leaves out the flows that exercise only the client.
  live?: boolean
}

const LIBRARY = './'

function nav(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Folder path' })
}

function toolbar(page: Page): Locator {
  return page.locator('[data-mm-app] > header')
}

function param(page: Page, name: string): string | null {
  return new URL(page.url()).searchParams.get(name)
}

async function openLibrary(page: Page, query = ''): Promise<void> {
  await page.goto(`${LIBRARY}?${query.replace(/^&/, '')}`)
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
}

/** The ids of `names`, a path from the top, from the folders route. */
async function folderIds(page: Page, names: string[]): Promise<number[]> {
  const folders = await page.evaluate(async () => {
    const response = await fetch('api/library/folders')
    const tree = (await response.json()) as {
      folders: { id: number; name: string; parent: number }[]
    }
    return tree.folders
  })
  const ids: number[] = []
  let parent = 0
  for (const name of names) {
    const folder = folders.find(
      (candidate) => candidate.name === name && candidate.parent === parent,
    )
    if (!folder) throw new Error(`No folder ${names.join(' / ')}`)
    ids.push(folder.id)
    parent = folder.id
  }
  return ids
}

/** Opens the nested folder; returns its path's ids, top down. */
async function openNested(
  page: Page,
  options: BreadcrumbOptions,
): Promise<number[]> {
  await openLibrary(page)
  const ids = await folderIds(page, options.nested)
  await openLibrary(page, `&folder=${ids.at(-1)}`)
  await expect(nav(page).locator('[aria-current="page"]')).toHaveText(
    options.nested[2],
  )
  return ids
}

async function axeBoth(
  page: Page,
  testInfo: TestInfo,
  options: BreadcrumbOptions,
): Promise<void> {
  await expectNoAxeViolationsInBothSchemes(page, testInfo, {
    exclude: options.axeExclude,
  })
}

async function historyLength(page: Page): Promise<number> {
  return page.evaluate(() => window.history.length)
}

/** One row: nothing spills past the toolbar's end or below it. */
async function expectOneRow(page: Page): Promise<void> {
  const spills = await toolbar(page).evaluate((bar) => {
    const box = bar.getBoundingClientRect()
    const list = bar.querySelector('nav ol')
    return {
      wide: bar.scrollWidth > bar.clientWidth,
      list: list ? list.scrollWidth > list.clientWidth : false,
      below: [...bar.children].some((child) => {
        const rect = child.getBoundingClientRect()
        return rect.width > 0 && rect.bottom > box.bottom + 0.5
      }),
    }
  })
  expect(spills).toEqual({ wide: false, list: false, below: false })
}

export function defineBreadcrumbTests(options: BreadcrumbOptions): void {
  const clientTest = clientFlow(options.live)
  const [top, middle, leaf] = options.nested

  test.describe('folder breadcrumb (D91)', () => {
    test.beforeEach(async ({ page }) => {
      await options.prepare?.(page)
    })

    test.describe('1280×800', () => {
      test.use({ viewport: { width: 1280, height: 800 } })

      test('the path, its ancestors and the keyboard', async ({
        page,
      }, testInfo) => {
        const ids = await openNested(page, options)
        const items = nav(page).getByRole('listitem')
        await expect(items).toHaveText(['All files', top, middle, leaf])
        await expect(nav(page).getByRole('button')).toHaveText([
          'All files',
          top,
          middle,
        ])
        await expectOneRow(page)
        await axeBoth(page, testInfo, options)

        // Shift+Tab from search reaches the nearest ancestor.
        await page.getByRole('searchbox', { name: 'Search media' }).focus()
        await page.keyboard.press('Shift+Tab')
        await expect(
          nav(page).getByRole('button', { name: middle }),
        ).toBeFocused()

        // An ancestor replaces ?folder= (D16) and becomes the current one.
        const length = await historyLength(page)
        await nav(page).getByRole('button', { name: top }).click()
        await expect.poll(() => param(page, 'folder')).toBe(String(ids[0]))
        await expect(items).toHaveText(['All files', top])
        await expect(nav(page).locator('[aria-current="page"]')).toHaveText(top)
        expect(await historyLength(page)).toBe(length)

        await nav(page)
          .getByRole('button', { name: 'All files' })
          .press('Enter')
        await expect.poll(() => param(page, 'folder')).toBeNull()
        await expect(items).toHaveText(['All files'])
        expect(await historyLength(page)).toBe(length)
      })

      clientTest('special folders are one segment', async ({ page }) => {
        await openLibrary(page, '&folder=0')
        await expect(nav(page).getByRole('listitem')).toHaveText([
          'Uncategorized',
        ])
        await expect(nav(page).getByRole('button')).toHaveCount(0)
        await expect(nav(page).locator('[aria-current="page"]')).toHaveText(
          'Uncategorized',
        )
        await openLibrary(page)
        await expect(nav(page).getByRole('listitem')).toHaveText(['All files'])
      })
    })

    test.describe('900×800', () => {
      test.use({ viewport: { width: 900, height: 800 } })

      test('a long path collapses into a "…" menu', async ({
        page,
      }, testInfo) => {
        const ids = await openNested(page, options)
        await expect(
          page.getByRole('complementary', { name: 'Folders' }),
        ).toBeVisible()
        const more = nav(page).getByRole('button', {
          name: 'Show hidden folders',
        })
        await expect(more).toBeVisible()
        await expect(nav(page).getByRole('listitem').first()).toHaveText(
          'All files',
        )
        await expect(nav(page).getByRole('listitem').last()).toHaveText(leaf)
        await expectOneRow(page)

        await more.click()
        const menu = page.getByRole('menu')
        await expect(menu.getByRole('menuitem').first()).toHaveText(top)
        await axeBoth(page, testInfo, options)
        await page.keyboard.press('Escape')
        await expect(menu).toBeHidden()
        await expect(more).toBeFocused()

        const length = await historyLength(page)
        await more.click()
        await menu.getByRole('menuitem', { name: top }).click()
        await expect.poll(() => param(page, 'folder')).toBe(String(ids[0]))
        await expect(nav(page).getByRole('listitem')).toHaveText([
          'All files',
          top,
        ])
        expect(await historyLength(page)).toBe(length)
      })
    })

    test.describe('1024×768', () => {
      test.use({ viewport: { width: 1024, height: 768 } })

      clientTest(
        'the toolbar stays one row with the folder column open',
        async ({ page }) => {
          await openNested(page, options)
          await expect(
            page.getByRole('complementary', { name: 'Folders' }),
          ).toBeVisible()
          await expect(nav(page).getByRole('listitem').first()).toHaveText(
            'All files',
          )
          await expect(nav(page).getByRole('listitem').last()).toHaveText(leaf)
          await expectOneRow(page)
        },
      )
    })

    test.describe('834×1194 (iPad portrait)', () => {
      test.use({ viewport: { width: 834, height: 1194 } })

      clientTest(
        'the tablet keeps the toolbar breadcrumb',
        async ({ page }, testInfo) => {
          await openNested(page, options)
          await expect(nav(page).getByRole('listitem').last()).toHaveText(leaf)
          await expectOneRow(page)
          await axeBoth(page, testInfo, options)
        },
      )
    })

    test.describe('390×844 (phone)', () => {
      test.use({ viewport: { width: 390, height: 844 } })

      clientTest('a phone has its own breadcrumb instead', async ({ page }) => {
        await openLibrary(page)
        await expect(nav(page)).toHaveCount(0)
      })
    })
  })
}
