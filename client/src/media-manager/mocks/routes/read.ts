// Read routes: bootstrap, rev, collection, facets, items, usage, posts,
// folders (GET) and trash (GET).

import { DEFAULT_POSTS_LIMIT } from '../../../../../shared/library-api'
import * as routes from '../../../../../shared/routes/library'
import { bootstrapFor } from '../context'
import { collectionQueryOf } from '../fake/query'
import { answer } from '../respond'
import { libraryRoute } from './define'

/** The caching of a read route: an ETag for the request at this rev. */
function cached(request: Request, body: { rev: string }) {
  return { rev: body.rev, cache: 'etag', request } as const
}

export const readRoutes = [
  libraryRoute(
    routes.getBootstrap,
    ({ mock }) => answer(routes.getBootstrap, bootstrapFor(mock)),
    { guard: 'bootstrap' },
  ),

  libraryRoute(routes.getRev, ({ library }) =>
    answer(routes.getRev, library.revResponse(), { rev: library.rev }),
  ),

  libraryRoute(routes.getCollection, ({ library, query, request }) => {
    const body = library.collection(collectionQueryOf(query))
    return answer(routes.getCollection, body, cached(request, body))
  }),

  libraryRoute(routes.getFacets, ({ library, query, request }) => {
    const body = library.facets(collectionQueryOf(query))
    return answer(routes.getFacets, body, cached(request, body))
  }),

  libraryRoute(routes.getItems, ({ library, query, request }) => {
    const { ids, view = 'tile' } = query
    const body =
      view === 'full' ? library.items(ids, 'full') : library.items(ids, 'tile')
    return answer(routes.getItems, body, cached(request, body))
  }),

  libraryRoute(routes.getUsage, ({ library, query, request }) => {
    const body = library.usage(query.ids)
    return answer(routes.getUsage, body, cached(request, body))
  }),

  libraryRoute(routes.getPosts, ({ library, query }) => {
    const { search = '', limit = DEFAULT_POSTS_LIMIT } = query
    return answer(routes.getPosts, library.posts(search, limit))
  }),

  libraryRoute(routes.getFolders, ({ library, request }) => {
    const body = library.folderTree()
    return answer(routes.getFolders, body, cached(request, body))
  }),

  libraryRoute(routes.getTrash, ({ library, request }) => {
    const body = library.trashSummary()
    return answer(routes.getTrash, body, cached(request, body))
  }),
]
