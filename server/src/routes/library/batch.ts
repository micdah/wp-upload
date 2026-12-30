import { batchItems } from '../../../../shared/routes/library.ts'
import type {
  BatchItemChange,
  BatchItemResult,
  BatchRequest,
} from '../../../../shared/schemas/index.ts'
import { sendNoStore } from '../../lib/library/cache.ts'
import { pluginClient, sendUntilDone } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// POST items/batch: the same metadata change for many
// items, or a different one per item (Undo). The client chunks larger
// selections into requests of at most LIMITS.batchItems.

export const batchRouter = createRouter()

/** Either form of the request as one change per item. */
function changesOf(request: BatchRequest): BatchItemChange[] {
  if ('items' in request) return request.items
  const { ids, ...change } = request
  return ids.map((id) => ({ id, ...change }))
}

addLibraryRoute(batchRouter, batchItems, async (c) => {
  const { rev, results } = await sendUntilDone<
    BatchItemChange,
    BatchItemResult
  >(
    changesOf(c.req.valid('json')),
    (change) => change.id,
    (items) => pluginClient.mediaBatch({ items }),
  )
  return sendNoStore(c, batchItems, { rev, results }, { rev })
})
