import { PLUGIN_USABLE_STATES } from '../../shared/constants.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'

// The production image bundles the companion plugin's zip, and the app
// serves it with its name and type for the "install the plugin" screens.

type Bootstrap = {
  plugin: { state: string; bundled: { version: string } | null } | null
}

test('the bundled plugin zip downloads with its name and type', async ({
  request,
}) => {
  await logInRequest(request)
  const bootstrap = await request.get('api/library/bootstrap')
  expect(bootstrap.status()).toBe(200)
  const { plugin } = (await bootstrap.json()) as Bootstrap
  // An older installed plugin is offered the bundled one as an update.
  expect(PLUGIN_USABLE_STATES).toContain(plugin?.state)
  const version = plugin?.bundled?.version
  expect(version, 'the image bundles the plugin zip').toMatch(/^\d+\.\d+\.\d+/)

  const response = await request.get('api/library/plugin/download')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toBe('application/zip')
  expect(response.headers()['content-disposition']).toBe(
    `attachment; filename="wp-upload-companion-${version}.zip"`,
  )
  // A zip starts with "PK".
  expect((await response.body()).subarray(0, 2).toString()).toBe('PK')
})
