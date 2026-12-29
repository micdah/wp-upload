// The OpenAPI document, generated from the routes (ADR 0023).

import { fileURLToPath } from 'node:url'
import { OpenAPIHono, type RouteConfig } from '@hono/zod-openapi'
import { appRoutes, LIBRARY_PATH, libraryRoutes } from './routes/index.ts'
import { namedSchemas } from './schemas/primitives.ts'

const CONFIG = {
  openapi: '3.1.0',
  info: {
    title: 'wp-upload',
    // The contract's version, not the app's, so a release doesn't change the document.
    version: '1',
    description: [
      'The API between the media manager and its server. Log in with `POST session` first; everything under `api/` needs the session cookie.',
      'The API only grows: ignore fields you don’t know. Parameters and body fields the server doesn’t know are refused.',
      'Behaviour that spans routes (caching, jobs, upload recovery, how WordPress’s errors are mapped) is described in docs/server-api.md.',
    ].join('\n\n'),
  },
  // Relative to this document's own URL, so requests from the API docs work
  // under any mount path.
  servers: [{ url: '..' }],
  // In the order the API docs list them.
  tags: [
    'Session',
    'Site',
    'Collection',
    'Items',
    'Image operations',
    'Uploads',
    'Folders',
    'Trash',
  ].map((name) => ({ name })),
}

export type OpenApiDocument = ReturnType<OpenAPIHono['getOpenAPI31Document']>

/**
 * Every documented route, with its path relative to the app's root. Sorted,
 * because module loaders disagree on the order of a module's exports.
 */
export function documentedRoutes(): RouteConfig[] {
  const routes: RouteConfig[] = [
    ...Object.values(appRoutes),
    ...Object.values(libraryRoutes).map((route) => ({
      ...route,
      path: `${LIBRARY_PATH}${route.path}`,
    })),
  ]
  return routes.sort((a, b) => compare(sortKey(a), sortKey(b)))
}

function sortKey(route: RouteConfig): string {
  return `${route.path} ${route.method}`
}

function compare(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

export function openApiDocument(): OpenApiDocument {
  const app = new OpenAPIHono()
  for (const [name, schema] of namedSchemas) {
    app.openAPIRegistry.register(name, schema)
  }
  for (const route of documentedRoutes()) {
    app.openAPIRegistry.registerPath(route)
  }
  return app.getOpenAPI31Document(CONFIG)
}

/** Where the committed copy is, for reading without a running server. */
export const openApiFile = fileURLToPath(
  new URL('../docs/openapi.json', import.meta.url),
)

/** The committed copy's content. */
export function openApiJson(): string {
  return `${JSON.stringify(openApiDocument(), null, 2)}\n`
}
