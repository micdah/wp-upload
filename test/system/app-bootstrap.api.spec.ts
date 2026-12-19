import {
  BootstrapSchema,
  RevResponseSchema,
} from '../../shared/library-api.schema.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'

// The app's bootstrap and rev against the stack's WordPress with the
// companion plugin active.

test.beforeEach(async ({ request }) => {
  await logInRequest(request)
})

test('bootstrap reports WordPress, the plugin, the user and the rev', async ({
  request,
}) => {
  const response = await request.get('api/library/bootstrap')
  expect(response.status()).toBe(200)
  const body = BootstrapSchema.parse(await response.json())
  expect(body.wp.state).toBe('ok')
  expect(['ok', 'update-available']).toContain(body.plugin?.state)
  expect(body.site?.user.roles.length).toBeGreaterThan(0)
  expect(body.rev).toMatch(/^\d+$/)
})

test('rev answers the plugin’s rev, never cached', async ({ request }) => {
  const response = await request.get('api/library/rev')
  expect(response.status()).toBe(200)
  RevResponseSchema.parse(await response.json())
  expect(response.headers()['cache-control']).toBe('no-store')
})
