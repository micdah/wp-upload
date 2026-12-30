import { getItems, patchItem } from '../../../../shared/routes/library.ts'
import type { ResponseBody } from '../../../../shared/routes/types.ts'
import type {
  BatchItemChange,
  BatchItemResult,
} from '../../../../shared/schemas/index.ts'
import {
  currentRev,
  sendNoStore,
  serveCachedRead,
} from '../../lib/library/cache.ts'
import { itemErrorToLibraryError } from '../../lib/library/errors.ts'
import { hydrateItems } from '../../lib/library/normalise/items.ts'
import { pluginClient, sendUntilDone } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// GET items and PATCH items/{id}.

export const itemsRouter = createRouter()

type Items = ResponseBody<typeof getItems>

/** The cached answer, holding every id of the set, in the order asked. */
function inOrder(ids: readonly number[], cached: Items): Items {
  const byId = new Map(cached.items.map((item) => [item.id, item]))
  const missing = new Set(cached.missing)
  return {
    rev: cached.rev,
    items: ids.flatMap((id) => byId.get(id) ?? []),
    missing: ids.filter((id) => missing.has(id)),
  } as Items
}

addLibraryRoute(itemsRouter, getItems, (c) => {
  const { ids, view = 'tile' } = c.req.valid('query')
  // One cache entry per id set, whatever the order it was asked in.
  const sorted = [...ids].sort((a, b) => a - b)
  return serveCachedRead(
    c,
    getItems,
    `view=${view}&ids=${ids.join(',')}`,
    async () => {
      const rev = await currentRev()
      return { rev, ...(await hydrateItems(sorted, view)) } as Items
    },
    {
      cacheQuery: `view=${view}&ids=${sorted.join(',')}`,
      present: (cached) => inOrder(ids, cached),
    },
  )
})

addLibraryRoute(itemsRouter, patchItem, async (c) => {
  const { id } = c.req.valid('param')
  const set = c.req.valid('json')
  const { rev, results } = await sendUntilDone<
    BatchItemChange,
    BatchItemResult
  >(
    [{ id, set }],
    (change) => change.id,
    (items) => pluginClient.mediaBatch({ items }),
  )
  const result = results[0]
  if (!result) {
    throw new Error(`The plugin returned no result for item ${id}.`)
  }
  if (!result.ok) throw itemErrorToLibraryError(result.error)

  return sendNoStore(
    c,
    patchItem,
    { rev, id, previous: result.previous, item: result.item },
    { rev },
  )
})
