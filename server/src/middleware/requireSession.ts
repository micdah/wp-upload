import type { Middleware } from '../lib/router.ts'
import { sessionIssuedAt } from '../lib/session.ts'

// Guards the API. Replies with a plain JSON 401 - never a WWW-Authenticate
// challenge, which would make browsers show their own login prompt - and the
// client shows its login page instead. A missing or invalid session isn't a
// failed login, so it doesn't count toward the login lockout.
//
// Never sets the session cookie: responses under `api/` would scope it to
// the wrong path (see lib/session.ts). Renewal happens in GET session.
export const requireSession: Middleware = async (c, next) => {
  const issuedAt = sessionIssuedAt(c.req.header('Cookie'))
  if (issuedAt === null) {
    return c.json({ code: 'unauthorized', message: 'Log in to continue.' }, 401)
  }
  c.set('sessionIssuedAt', issuedAt)
  await next()
}
