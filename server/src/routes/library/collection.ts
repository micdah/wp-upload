import {
  type CollectionParams,
  DEFAULT_SORT,
} from '../../../../shared/library-api.ts'
import { getCollection } from '../../../../shared/routes/library.ts'
import { CollectionParamsSchema } from '../../../../shared/schemas/index.ts'
import { serveCachedRead } from '../../lib/library/cache.ts'
import {
  type CollectionParams as PluginParams,
  pluginClient,
} from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// GET collection and the collection query, which GET facets shares.

const PARAMS = Object.keys(
  CollectionParamsSchema.shape,
) as (keyof CollectionParams)[]

export interface NormalisedQuery {
  /** what the plugin gets: defaults left out */
  params: PluginParams
  /** a stable string of `params`, for cache keys and ETags */
  key: string
}

/**
 * Leaves defaults out of a validated collection query. `folder=trash` ignores
 * every other filter and the sort, so they're dropped here too.
 */
export function normaliseCollectionQuery(
  query: CollectionParams,
): NormalisedQuery {
  const { folder, q, sort } = query
  const params: PluginParams =
    folder === 'trash'
      ? { folder }
      : withoutUndefined({
          ...query,
          folder: folder === 'all' ? undefined : folder,
          q: q === '' ? undefined : q,
          sort: sort === DEFAULT_SORT ? undefined : sort,
        })
  return { params, key: queryKey(params) }
}

function withoutUndefined(query: CollectionParams): PluginParams {
  return Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined),
  )
}

function queryKey(params: PluginParams): string {
  return PARAMS.filter((name) => params[name] !== undefined)
    .map((name) => `${name}=${encodeURIComponent(params[name] ?? '')}`)
    .join('&')
}

export const collectionRouter = createRouter()

addLibraryRoute(collectionRouter, getCollection, (c) => {
  const { params, key } = normaliseCollectionQuery(c.req.valid('query'))
  return serveCachedRead(c, getCollection, key, () =>
    pluginClient.collection(params),
  )
})
