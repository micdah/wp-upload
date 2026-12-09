import type { Locator, Page } from '@playwright/test'
import { mediaTiles } from './b3.ts'
import { expect } from './fixtures.ts'

// Locators and steps the live variant specs share, by role and accessible
// name, so a renamed control means one edit here.

/**
 * How long to wait for the first use of a lazily loaded part of the UI (the
 * inspector, a confirm) or for something that waits on WordPress writing,
 * on a stack that runs other suites beside this one.
 */
export const SLOW_MS = 15_000

export function folderColumn(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Folders' })
}

export function folderTree(page: Page): Locator {
  return page.getByRole('tree', { name: 'Folders' })
}

/** The accessible name of each `role` element in an aria snapshot, in order. */
function snapshotNames(snapshot: string, role: string): string[] {
  const pattern = new RegExp(`- ${role} "([^"]*)"`, 'g')
  return [...snapshot.matchAll(pattern)].map((match) => match[1] ?? '')
}

/** The folder rows' accessible names ("Products , 12 files"), in order. */
export async function folderRowNames(page: Page): Promise<string[]> {
  return snapshotNames(await folderTree(page).ariaSnapshot(), 'treeitem')
}

export function inspector(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Inspector' })
}

/** The Info panel (the panel bar beside it has an "Edit image" button too). */
export function infoPanel(page: Page): Locator {
  return inspector(page).getByRole('region', { name: 'Info' })
}

/** The notice the folder column shows in FileBird's per-user mode. */
export function perUserNotice(page: Page): Locator {
  return folderColumn(page).getByRole('note', {
    name: 'Per-user folders aren’t supported',
  })
}

/** The breadcrumb's segments, by their text. */
export function breadcrumbSegments(page: Page): Locator {
  return page
    .getByRole('navigation', { name: 'Folder path' })
    .getByRole('listitem')
}

/** A segment of the Type filter, whose name ends in its count ("Images 203"). */
export function typeSegment(page: Page, label: string): Locator {
  return page
    .getByRole('group', { name: 'Filters' })
    .getByRole('radiogroup', { name: 'Type' })
    .getByRole('radio', { name: new RegExp(`^${label} [\\d,]+$`) })
}

/** The count in a Type segment's name. */
export async function typeCount(page: Page, label: string): Promise<number> {
  const segment = typeSegment(page, label)
  await expect(segment).toBeVisible()
  const [name] = snapshotNames(await segment.ariaSnapshot(), 'radio')
  return Number((name ?? '').replace(/\D/g, ''))
}

/**
 * Opens the library at `query` (without the leading `?`) once its tiles
 * have hydrated; `tiles` is the number of tiles the view must show.
 */
export async function openLibraryAt(
  page: Page,
  query: string,
  tiles?: number,
): Promise<void> {
  await page.goto(`./?${query}`)
  await expect(mediaTiles(page).first()).toBeVisible({ timeout: 20_000 })
  await expect(mediaTiles(page).first()).not.toHaveAttribute(
    'aria-label',
    'Loading',
  )
  if (tiles !== undefined) {
    await expect(mediaTiles(page)).toHaveCount(tiles)
  }
}
