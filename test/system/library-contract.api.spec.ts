import { type APIRequestContext, request } from '@playwright/test'
import { defineLibraryContract } from '../../client/src/media-manager/mocks/contract/checks.ts'
import { stack } from '../support/env.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'

// The library contract the client's fake also passes (checks.ts), against the production app
// under its sub-path, logged in, so the fake and the real app can't drift apart. The checks
// build on each other's results, so one failure skips the rest instead of cascading.

test.describe.configure({ mode: 'serial' })

let app: APIRequestContext

test.beforeAll(async () => {
  app = await request.newContext({ baseURL: stack.appUrl })
  const login = await app.post('session', {
    data: { username: stack.loginUser, password: stack.loginPassword },
  })
  expect(login.status(), 'log in to the app').toBe(200)
})

test.afterAll(async () => {
  await app.dispose()
})

async function appFetch(path: string, init: RequestInit = {}) {
  const response = await app.fetch(`api/library/${path}`, {
    method: init.method ?? 'GET',
    headers: Object.fromEntries(new Headers(init.headers)),
    data: typeof init.body === 'string' ? init.body : undefined,
  })
  const headers = new Headers()
  for (const { name, value } of response.headersArray()) {
    headers.append(name, value)
  }
  const status = response.status()
  // A 204 or 304 must have no body.
  const body =
    status === 204 || status === 304
      ? null
      : new Uint8Array(await response.body())
  return new Response(body, { status, headers })
}

defineLibraryContract(
  { name: 'production app', fetch: appFetch, mutations: true },
  { describe: test.describe, it: test, expect },
)
