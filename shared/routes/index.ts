// Every route of the server's API.

import * as appRoutes from './app.ts'
import * as libraryRoutes from './library.ts'

export { appRoutes, libraryRoutes }

/** Where the library routes are mounted, relative to the app's root. */
export const LIBRARY_PATH = '/api/library'
