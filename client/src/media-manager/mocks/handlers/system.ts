import { type HttpHandler, http } from 'msw'
import { mockContext } from '../context'
import { apiError } from '../respond'

// MSW handlers for the `system` feature (track B4).
//
// WordPress rejecting the app password *mid-session* (the offline banner's
// own wording): the `wp-auth-failed` scenario makes bootstrap report it, so
// the app never starts. This switch makes every library route but bootstrap
// answer 502 `wp_auth_failed` from now on, as the server does when WordPress
// starts answering 401:
//
//   __wpuMockSystem.rejectAppPassword(true)   // e2e, the browser console
//   systemMock.appPasswordRejected = true      // browser specs

export const systemMock = { appPasswordRejected: false }

declare global {
  interface Window {
    __wpuMockSystem?: { rejectAppPassword(rejected: boolean): void }
  }
}

if (typeof window !== 'undefined') {
  window.__wpuMockSystem = {
    rejectAppPassword(rejected) {
      systemMock.appPasswordRejected = rejected
    },
  }
}

export const handlers: HttpHandler[] = [
  http.all('*/api/library/*', ({ request }) => {
    if (
      !systemMock.appPasswordRejected ||
      new URL(request.url).pathname.endsWith('/bootstrap') ||
      !mockContext().session.loggedIn
    ) {
      return undefined
    }
    return apiError(
      502,
      'wp_auth_failed',
      'WordPress rejected the configured credentials.',
      { upstreamStatus: 401, upstreamCode: 'incorrect_password' },
    )
  }),
]
