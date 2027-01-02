import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import { swaggerUI } from '@hono/swagger-ui'
import { compress } from 'hono/compress'
import { openApiDocument } from '../../../shared/openapi.ts'
import { createRouter } from '../lib/router.ts'

// The API's own documentation, behind the login like everything under `api/`:
// the generated OpenAPI document and Swagger UI to read and try it. Swagger
// UI's files come from this server, because script from another host could use
// the reader's session (ADR 0023).

const swaggerFiles = path.dirname(
  fileURLToPath(import.meta.resolve('swagger-ui-dist/package.json')),
)

export const docsRouter = createRouter()

// Swagger UI's page links to `<baseUrl>/swagger-ui-dist/…`, relative to its
// own URL, so it works under any mount path, but not with a trailing slash.
docsRouter.get(
  '/docs',
  (c, next) => {
    // c.req.path never has the trailing slash.
    const { pathname } = new URL(c.req.url)
    return pathname.endsWith('/')
      ? Promise.resolve(c.redirect('../docs'))
      : next()
  },
  swaggerUI({ url: 'openapi.json', title: 'wp-upload API', baseUrl: 'docs' }),
)

docsRouter.get(
  '/docs/swagger-ui-dist/:file{swagger-ui\\.css|swagger-ui-bundle\\.js}',
  compress(),
  serveStatic({
    root: swaggerFiles,
    rewriteRequestPath: (requestPath) => path.basename(requestPath),
    onFound: (_path, c) => c.header('Cache-Control', 'private, max-age=3600'),
  }),
)

let document: ReturnType<typeof openApiDocument> | undefined

docsRouter.get('/openapi.json', (c) => {
  document ??= openApiDocument()
  return c.json(document, 200, { 'Cache-Control': 'no-store' })
})
