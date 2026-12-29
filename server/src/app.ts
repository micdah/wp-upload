import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import { etag } from 'hono/etag'
import { LIBRARY_PATH } from '../../shared/routes/index.ts'
import { createRouter } from './lib/router.ts'
import { errorHandler } from './middleware/errorHandler.ts'
import { requireSession } from './middleware/requireSession.ts'
import { sameOriginOnly } from './middleware/sameOriginOnly.ts'
import { docsRouter } from './routes/docs.ts'
import { libraryRouter } from './routes/library/index.ts'
import { sessionRouter } from './routes/session.ts'
import { statusRouter } from './routes/status.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const clientDist = path.resolve(__dirname, '../../client/dist')

export const IMMUTABLE = 'public, max-age=31536000, immutable'
const REVALIDATE = 'public, max-age=0'

/** A built file named `name-<hash>.ext`, the hash being eight URL-safe characters. */
export function isContentHashed(fileName: string): boolean {
  return /-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(fileName)
}

export const app = createRouter()
app.onError(errorHandler)

app.get('/healthz', (c) =>
  c.body('ok', 200, { 'Content-Type': 'text/html; charset=utf-8' }),
)

app.use(sameOriginOnly)

// Login, logout and "who am I". Public, and at the app root rather than
// under /api so the session cookie's default path is the mount path (see
// lib/session.ts).
app.route('/', sessionRouter)

app.use('/api/*', requireSession)

// The media manager's API (docs/server-api.md).
app.route(LIBRARY_PATH, libraryRouter)

// Whether the server can reach WordPress; for health checks, not the app.
app.route('/', statusRouter)

app.route('/api', docsRouter)

app.all('/api/*', (c) =>
  c.json(
    {
      code: 'not_found',
      message: 'The requested API endpoint does not exist.',
    },
    404,
  ),
)

// The client bundle, index.html and favicons hold no secrets, so they're
// public: the page shell loads without a session and shows its own login
// form. That also keeps browsers from ever having to authenticate
// subresource requests themselves.
if (fs.existsSync(clientDist)) {
  // Under assets/, a build names every file after its content, so a file
  // never changes: browsers may keep it a year without asking again. A name
  // there that doesn't exist answers 404, never the page, which a cache
  // could otherwise keep in place of a script. Everything else (index.html
  // first) is revalidated, so a new build is picked up.
  app.get(
    '/assets/*',
    serveStatic({
      root: clientDist,
      onFound: (filePath, c) => {
        const hashed = isContentHashed(path.basename(filePath))
        c.header('Cache-Control', hashed ? IMMUTABLE : REVALIDATE)
      },
    }),
    (c) => c.text('Not found', 404),
  )
  const revalidated = {
    root: clientDist,
    onFound: (
      _path: string,
      c: { header(name: string, value: string): void },
    ) => c.header('Cache-Control', REVALIDATE),
  }
  app.get(
    '*',
    etag(),
    serveStatic(revalidated),
    serveStatic({ ...revalidated, path: 'index.html' }),
  )
}
