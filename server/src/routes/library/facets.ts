import type { Facets } from '../../../../shared/library-api.ts'
import { getFacets } from '../../../../shared/routes/library.ts'
import { FacetControlsSchema } from '../../../../shared/schemas/index.ts'
import { serveCachedRead } from '../../lib/library/cache.ts'
import { pluginClient } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'
import { normaliseCollectionQuery } from './collection.ts'

// GET facets: counts for the same query as collection.

export const facetsRouter = createRouter()

/**
 * The plugin's answer, with `controls` only when it is well-formed: a
 * malformed one is dropped, so the client falls back to `folder` and `months`
 * as it does with an older plugin.
 */
export function withValidControls(facets: Facets): Facets {
  if (
    facets.controls === undefined ||
    FacetControlsSchema.safeParse(facets.controls).success
  ) {
    return facets
  }
  const { controls: _malformed, ...rest } = facets
  return rest
}

addLibraryRoute(facetsRouter, getFacets, (c) => {
  const { params, key } = normaliseCollectionQuery(c.req.valid('query'))
  return serveCachedRead(c, getFacets, key, async () =>
    withValidControls(await pluginClient.facets(params)),
  )
})
