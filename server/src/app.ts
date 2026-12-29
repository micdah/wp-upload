import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { env } from './config/env.ts'
import { errorHandler } from './middleware/errorHandler.ts'
import { requireSession } from './middleware/requireSession.ts'
import { sameOriginOnly } from './middleware/sameOriginOnly.ts'
import { libraryRouter } from './routes/library/index.ts'
import { sessionRouter } from './routes/session.ts'
import { statusRouter } from './routes/status.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const clientDist = path.resolve(__dirname, '../../client/dist')

export const IMMUTABLE = 'public, max-age=31536000, immutable'

/** A built file named `name-<hash>.ext`, the hash being eight URL-safe characters. */
export function isContentHashed(fileName: string): boolean {
  return /-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(fileName)
}

export const app = express()
app.set('trust proxy', env.trustProxy)

app.get('/healthz', (_req, res) => res.status(200).send('ok'))

app.use(sameOriginOnly)

// Login, logout and "who am I". Public, and at the app root rather than
// under /api so the session cookie's default path is the mount path (see
// lib/session.ts).
app.use(sessionRouter)

// The client bundle, index.html and favicons hold no secrets, so they're
// public: the page shell loads without a session and shows its own login
// form. That also keeps browsers from ever having to authenticate
// subresource requests themselves.
const hasClientBuild = fs.existsSync(clientDist)
if (hasClientBuild) {
  // Under assets/, a build names every file after its content, so a file
  // never changes: browsers may keep it a year without asking again. A name
  // there that doesn't exist answers 404, never the page, which a cache
  // could otherwise keep in place of a script. Everything else (index.html
  // first) keeps express.static's revalidation, so a new build is picked up.
  app.use(
    '/assets',
    express.static(path.join(clientDist, 'assets'), {
      setHeaders: (res, filePath) => {
        if (isContentHashed(path.basename(filePath))) {
          res.setHeader('Cache-Control', IMMUTABLE)
        }
      },
    }),
    (_req, res) => {
      res.status(404).type('text/plain').send('Not found')
    },
  )
  app.use(express.static(clientDist))
}

app.use('/api', requireSession)

// The media manager's API (docs/server-api.md).
app.use('/api/library', libraryRouter)

// Whether the server can reach WordPress; for health checks, not the app.
app.use('/api', statusRouter)

app.use('/api', (_req, res) => {
  res.status(404).json({
    code: 'not_found',
    message: 'The requested API endpoint does not exist.',
  })
})

if (hasClientBuild) {
  // With `root`, a dot-directory above the checkout doesn't make the file count as hidden (404).
  app.get('/{*path}', (_req, res) =>
    res.sendFile('index.html', { root: clientDist }),
  )
}

app.use(errorHandler)
