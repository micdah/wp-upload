import type { APIRequestContext, Page } from '@playwright/test'
import { stackEnv } from './env.ts'
import { expect } from './fixtures.ts'

// Logs in to the app the same way the login form does: POST `session` at the
// app root. The URL is relative to the project's baseURL, so it works under
// any mount path, and the session cookie lands in the context that sent it.

/** Logs the page's browser context in. */
export async function logIn(page: Page): Promise<void> {
  await logInRequest(page.request)
}

/** Logs an API request context in (an api spec's `request`). */
export async function logInRequest(request: APIRequestContext): Promise<void> {
  const { loginUser, loginPassword } = stackEnv()
  const response = await request.post('session', {
    data: { username: loginUser, password: loginPassword },
  })
  expect(response.status(), 'log in through POST session').toBe(200)
}
