import { type HttpHandler, http } from 'msw'
import { mockContext } from '../context'
import { apiError } from '../respond'

// MSW handlers for the `system` feature.
//
// WordPress rejecting the app password *mid-session* (the offline banner's
// own wording): the `wp-auth-failed` scenario makes bootstrap report it, so
// the app never starts. This switch makes every library route but bootstrap
// answer 502 `wp_auth_failed` from now on, as the server does when WordPress
// starts answering 401. Specs set `systemMock.appPasswordRejected`.

export const systemMock = { appPasswordRejected: false }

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
