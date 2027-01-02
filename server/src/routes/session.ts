import * as routes from '../../../shared/routes/app.ts'
import { clientAddress, isSecure } from '../config/clientAddress.ts'
import { env } from '../config/env.ts'
import {
  clearFailures,
  isLockedOut,
  recordFailure,
  retryAfterSeconds,
  sweepExpired,
} from '../lib/loginLockout.ts'
import {
  type AppContext,
  addRoute,
  createRouter,
  type Middleware,
} from '../lib/router.ts'
import {
  checkCredentials,
  createSessionToken,
  serializeClearedSessionCookie,
  serializeSessionCookie,
  sessionIssuedAt,
} from '../lib/session.ts'

// Re-issue the cookie at most once a day, so a device that keeps using the
// app stays logged in without a Set-Cookie on every request.
export const RENEW_AFTER_MS = 24 * 60 * 60 * 1000

/** A login carries a name and a password, from anyone on the internet. */
const MAX_LOGIN_BYTES = 10 * 1024

// Mounted at the app root - `<mount>/session`, not `<mount>/api/session` -
// because the session cookie has no Path attribute and so is scoped to the
// directory of this URL, i.e. the app's mount path. See lib/session.ts.
export const sessionRouter = createRouter()

function setSessionCookie(c: AppContext): void {
  // isSecure honours X-Forwarded-Proto when TRUST_PROXY trusts the proxy, so
  // the cookie is Secure behind an HTTPS proxy yet still works over plain
  // HTTP in local development.
  c.header(
    'Set-Cookie',
    serializeSessionCookie(createSessionToken(), { secure: isSecure(c) }),
    { append: true },
  )
}

// Who is logged in. The client calls this on every load, which is also when
// an aging cookie gets renewed.
addRoute(sessionRouter, routes.getSession, (c) => {
  c.header('Cache-Control', 'no-store')

  const issuedAt = sessionIssuedAt(c.req.header('Cookie'))
  if (issuedAt === null) {
    return c.json({ code: 'unauthorized', message: 'Log in to continue.' }, 401)
  }

  if (Date.now() - issuedAt >= RENEW_AFTER_MS) setSessionCookie(c)
  return c.json({ username: env.authUsername })
})

/** The 429 for a locked-out client; null when it may try. */
function lockedOut(c: AppContext): Response | null {
  c.header('Cache-Control', 'no-store')
  sweepExpired()
  const ip = clientAddress(c)
  if (!isLockedOut(ip)) return null
  c.header('Retry-After', String(retryAfterSeconds(ip)))
  return c.json(
    {
      code: 'too_many_attempts',
      message: 'Too many failed login attempts. Try again later.',
    },
    429,
  )
}

// Spares the server the body of a client that is already locked out.
const refuseLockedOut: Middleware = async (c, next) => {
  const refusal = lockedOut(c)
  if (refusal) return refusal
  await next()
}

// Log in. A request that doesn't even carry credentials is refused before
// this runs: it isn't a failed login, so it doesn't count toward the lockout.
addRoute(
  sessionRouter,
  routes.logIn,
  (c) => {
    // Again, in one step with the check of the credentials: any number of
    // requests can pass the first check while their bodies are still coming.
    const refusal = lockedOut(c)
    if (refusal) return refusal

    const ip = clientAddress(c)
    const { username, password } = c.req.valid('json')

    if (!checkCredentials(username, password)) {
      recordFailure(ip)
      return c.json(
        {
          code: 'invalid_credentials',
          message: 'Wrong username or password.',
        },
        401,
      )
    }

    clearFailures(ip)
    setSessionCookie(c)
    return c.json({ username: env.authUsername })
  },
  { before: [refuseLockedOut], maxBodyBytes: MAX_LOGIN_BYTES },
)

// Log out. Sessions are stateless, so this only removes the cookie from this
// browser; rotate SESSION_SECRET to invalidate every session.
addRoute(sessionRouter, routes.logOut, (c) => {
  c.header(
    'Set-Cookie',
    serializeClearedSessionCookie({ secure: isSecure(c) }),
    { append: true },
  )
  return c.body(null, 204)
})
