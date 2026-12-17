// Every MSW handler of the mock backend, in matching order:
//
// 1. the feature handlers (mocks/handlers/<feature>.ts), first, so a feature
//    can add routes or override a core one;
// 2. the core routes (mocks/routes/), one per server route;
// 3. a catch-all that answers unknown `api/library/*` routes with 404
//    `not_found`, as the server does.
//
// Feature handlers read the running fake with `mockContext()` (context.ts)
// and should go through `libraryRoute` (routes/define.ts) so they get the
// same guards, and through `json()` (respond.ts) so their responses are
// checked against the contract's schemas.

import type { HttpHandler } from 'msw'
import { http } from 'msw'
import { mockContext } from './context'
import { handlers as editor } from './handlers/editor'
import { handlers as system } from './handlers/system'
import { handlers as upload } from './handlers/upload'
import { apiError } from './respond'
import { fileRoutes } from './routes/files'
import { folderRoutes } from './routes/folders'
import { jobRoutes } from './routes/jobs'
import { mutationRoutes } from './routes/mutations'
import { readRoutes } from './routes/read'
import { sessionRoutes } from './routes/session'

export const featureHandlers: HttpHandler[] = [...editor, ...upload, ...system]

export const coreHandlers: HttpHandler[] = [
  ...sessionRoutes,
  ...readRoutes,
  ...mutationRoutes,
  ...folderRoutes,
  ...jobRoutes,
  ...fileRoutes,
]

const notFound = http.all('*/api/library/*', () => {
  if (!mockContext().session.loggedIn) {
    return apiError(401, 'unauthorized', 'Log in to continue.')
  }
  return apiError(404, 'not_found', 'Not found.')
})

export const handlers: HttpHandler[] = [
  ...featureHandlers,
  ...coreHandlers,
  notFound,
]
