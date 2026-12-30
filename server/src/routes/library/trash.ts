import {
  emptyTrash,
  getTrash,
  restoreItems,
} from '../../../../shared/routes/library.ts'
import type { RestoreItemResult } from '../../../../shared/schemas/index.ts'
import { sendNoStore, serveCachedRead } from '../../lib/library/cache.ts'
import { pluginClient, sendUntilDone } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// The Trash. The routes work whether or not trash is
// enabled: items trashed before MEDIA_TRASH was turned off can still be
// restored or deleted.

export const trashRouter = createRouter()

addLibraryRoute(trashRouter, getTrash, (c) =>
  serveCachedRead(c, getTrash, '', () => pluginClient.trash()),
)

addLibraryRoute(trashRouter, restoreItems, async (c) => {
  const { rev, results } = await sendUntilDone<number, RestoreItemResult>(
    c.req.valid('json').ids,
    (id) => id,
    (pending) => pluginClient.trashRestore({ ids: pending }),
  )
  return sendNoStore(c, restoreItems, { rev, results }, { rev })
})

addLibraryRoute(trashRouter, emptyTrash, async (c) => {
  // One step of about 10 s (the plugin's default budget); the client calls
  // again while `remaining > 0`.
  const { rev, deleted, remaining, skipped } = await pluginClient.trashEmpty({})
  return sendNoStore(
    c,
    emptyTrash,
    { rev, deleted, remaining, skipped },
    { rev },
  )
})
