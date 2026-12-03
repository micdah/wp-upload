import type { APIRequestContext, Page } from '@playwright/test'
import { COLOR_SCHEMES } from '../support/axe.ts'
import { axe, banner, LIBRARY, openLibrary } from '../support/b4-system.ts'
import { stackEnv } from '../support/env.ts'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'

// Track B4 (system states, wave B) against the production image under
// /wp-upload/ and the stack's WordPress: the bundled plugin zip downloads
// (name and type), and with the app user switched to an Author (D26's dev
// variant), the Author banner shows and stays dismissed for the session.
// The role is switched back afterwards, whatever happens.

type Bootstrap = {
  plugin: { state: string; bundled: { version: string } | null } | null
  site: { user: { caps: { editOthersPosts: boolean } } } | null
}

async function bootstrap(page: Page): Promise<Bootstrap> {
  const response = await page.request.get('api/library/bootstrap')
  expect(response.status()).toBe(200)
  return (await response.json()) as Bootstrap
}

/**
 * Switches the app user's role through the dev mu-plugin's variant route,
 * as the app user (the runner has no Docker; plugin/tests/contract does the
 * same).
 */
async function setAppUserRole(
  request: APIRequestContext,
  role: 'editor' | 'author',
): Promise<void> {
  const { wordpressUrl, appUser, appPassword } = stackEnv()
  const response = await request.post(
    `${wordpressUrl}/wp-json/wpu-dev/v1/variant`,
    {
      headers: {
        Authorization: `Basic ${Buffer.from(`${appUser}:${appPassword}`).toString('base64')}`,
      },
      data: { role },
    },
  )
  expect(response.status(), `switch the app user to ${role}`).toBe(200)
}

/**
 * Waits until bootstrap reports the role: the server caches the plugin's
 * `/info` for 30 s per library revision, and a role change doesn't touch it.
 */
async function waitForRole(page: Page, author: boolean): Promise<void> {
  await expect
    .poll(
      async () =>
        (await bootstrap(page)).site?.user.caps.editOthersPosts === false,
      { timeout: 45_000, intervals: [1000, 2000, 5000] },
    )
    .toBe(author)
}

test('the bundled plugin zip downloads with its name and type', async ({
  page,
}) => {
  await logIn(page)
  const { plugin } = await bootstrap(page)
  expect(plugin?.state).toBe('ok')
  const version = plugin?.bundled?.version
  expect(version, 'the test image bundles the plugin zip').toMatch(
    /^\d+\.\d+\.\d+/,
  )
  const response = await page.request.get('api/library/plugin/download')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toBe('application/zip')
  expect(response.headers()['content-disposition']).toBe(
    `attachment; filename="wp-upload-companion-${version}.zip"`,
  )
  // A zip starts with "PK".
  expect((await response.body()).subarray(0, 2).toString()).toBe('PK')
})

test.describe('as an Author', () => {
  test.describe.configure({ timeout: 120_000 })

  test.afterEach(async ({ page }) => {
    await setAppUserRole(page.request, 'editor')
    await waitForRole(page, false)
  })

  test('the Author banner shows and stays dismissed for the session', async ({
    page,
  }, testInfo) => {
    await logIn(page)
    await setAppUserRole(page.request, 'author')
    await waitForRole(page, true)

    for (const colorScheme of COLOR_SCHEMES) {
      await page.emulateMedia({ colorScheme })
      await openLibrary(page, LIBRARY)
      const author = banner(page, 'Your access')
      await expect(author).toContainText('You’re signed in as an Author.')
      await axe(page, testInfo, colorScheme)
    }

    const author = banner(page, 'Your access')
    await author
      .getByRole('button', { name: 'Dismiss for this session' })
      .click()
    await expect(author).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('gridcell').first()).toBeVisible({
      timeout: 20_000,
    })
    await expect(author).toHaveCount(0)
  })
})
