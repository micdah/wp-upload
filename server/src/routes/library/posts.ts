import { DEFAULT_POSTS_LIMIT } from '../../../../shared/library-api.ts'
import { getPosts } from '../../../../shared/routes/library.ts'
import { env } from '../../config/env.ts'
import { sendNoStore } from '../../lib/library/cache.ts'
import { LibraryError } from '../../lib/library/errors.ts'
import {
  SEARCH_FIELDS,
  searchResultToPostRef,
  type WpSearchResult,
} from '../../lib/library/normalise/posts.ts'
import { postTypes, wpGet } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// GET posts: the post picker for Attach / Change…,
// from core's `/wp/v2/search` (published posts of public types only).

export const postsRouter = createRouter()

addLibraryRoute(postsRouter, getPosts, async (c) => {
  const { search, limit = DEFAULT_POSTS_LIMIT } = c.req.valid('query')

  const [results, types] = await Promise.all([
    wpGet<unknown>('/wp/v2/search', {
      type: 'post',
      subtype: 'any',
      // Without a search term, core lists the most recent posts.
      search: search || undefined,
      per_page: limit,
      _fields: SEARCH_FIELDS,
    }),
    postTypes(),
  ])
  if (!Array.isArray(results)) {
    throw new LibraryError(
      502,
      'wp_unexpected_response',
      'WordPress answered the post search with an unexpected response.',
    )
  }
  const list = results as WpSearchResult[]
  return sendNoStore(c, getPosts, {
    posts: list.map((result) =>
      searchResultToPostRef(result, types, env.wpUrl),
    ),
  })
})
