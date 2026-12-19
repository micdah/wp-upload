import type { Page } from '@playwright/test'
import { expect, openQuietly, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'

// The production image under /wp-upload/, logged in: it loads without console errors, every
// request stays under the sub-path, and an old `?view=library` bookmark still opens the
// library.

// The project's baseURL, which must be a sub-path such as /wp-upload/: the test is only
// meaningful when the app isn't at the root.
function subPathBase(baseURL: string | undefined): URL {
  const base = new URL(baseURL as string)
  expect(base.pathname, 'the app must be served under a sub-path').not.toBe('/')
  return base
}

// Same-origin requests outside the sub-path mean a root-relative URL slipped in (CLAUDE.md:
// "The app must be deployable under any path").
function trackRequestsOutside(page: Page, base: URL): string[] {
  const outside: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin === base.origin && !url.pathname.startsWith(base.pathname)) {
      outside.push(url.href)
    }
  })
  return outside
}

test.beforeEach(async ({ page }) => {
  await logIn(page)
})

test('the page loads under its sub-path without console errors', async ({
  page,
  baseURL,
}) => {
  const base = subPathBase(baseURL)
  const outside = trackRequestsOutside(page, base)

  await openQuietly(page, './')

  expect(page.url()).toBe(base.href)
  await expect(page.locator('#root')).not.toBeEmpty()
  expect(outside, 'requests outside the sub-path').toEqual([])
})

test('an old ?view=library bookmark opens the library without the parameter', async ({
  page,
  baseURL,
}) => {
  const base = subPathBase(baseURL)
  const outside = trackRequestsOutside(page, base)

  await openQuietly(page, './?view=library')

  // The library drops the parameter once it has loaded.
  await expect(page).toHaveURL(base.href, { timeout: 20_000 })
  await expect(page.locator('#root')).not.toBeEmpty()
  expect(outside, 'requests outside the sub-path').toEqual([])
})
