import { deleteItems } from '../../../../shared/routes/library.ts'
import type { DeleteItemResult } from '../../../../shared/schemas/index.ts'
import { sendNoStore } from '../../lib/library/cache.ts'
import { pluginClient, sendUntilDone } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// POST items/delete: move to the Trash, or delete for
// good. 409 `wpu_trash_disabled` from the plugin fails the whole request.

export const deleteRouter = createRouter()

addLibraryRoute(deleteRouter, deleteItems, async (c) => {
  const { ids, mode } = c.req.valid('json')
  const send =
    mode === 'trash'
      ? (pending: number[]) => pluginClient.mediaTrash({ ids: pending })
      : (pending: number[]) => pluginClient.mediaDelete({ ids: pending })
  const { rev, results } = await sendUntilDone<number, DeleteItemResult>(
    ids,
    (id) => id,
    send,
  )
  return sendNoStore(c, deleteItems, { rev, results }, { rev })
})
