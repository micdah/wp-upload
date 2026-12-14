import type { Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'

// Track B4 (system states, wave B) against the production image under
// /wp-upload/ and the stack's WordPress: the bundled plugin zip downloads
// with its name and type. (The Author banner is checked live where the app
// user is switched to an Author: author-permissions.spec.ts.)

type Bootstrap = {
  plugin: { state: string; bundled: { version: string } | null } | null
}

async function bootstrap(page: Page): Promise<Bootstrap> {
  const response = await page.request.get('api/library/bootstrap')
  expect(response.status()).toBe(200)
  return (await response.json()) as Bootstrap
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
