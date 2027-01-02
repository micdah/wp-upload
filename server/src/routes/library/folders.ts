import axios from 'axios'
import {
  assignFolder,
  createFolder,
  deleteFolder,
  getFolders,
  updateFolder,
} from '../../../../shared/routes/library.ts'
import {
  expireRevPoll,
  sendNoStore,
  serveCachedRead,
} from '../../lib/library/cache.ts'
import {
  normaliseFolderDelete,
  normaliseFolderMutation,
  normaliseFolderTree,
} from '../../lib/library/normalise/folders.ts'
import { pluginClient } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// The folder routes: FileBird's tree through the
// plugin. The plugin enforces FileBird's own rules (active, per-user mode,
// cycles, Pro); the server validates shapes and limits first.

export const foldersRouter = createRouter()

// FileBird turned off or switched to per-user mode since the client last
// looked: the switch moved the rev on, so the next rev read asks the plugin
// instead of the shared 2 s poll, and the client's next poll sees the change.
const FILEBIRD_SETUP_REFUSALS = new Set([
  'wpu_filebird_inactive',
  'wpu_filebird_per_user',
])

/** The plugin's error code, read without toLibraryError's side effects. */
function pluginErrorCode(err: unknown): unknown {
  if (!axios.isAxiosError(err)) return undefined
  const data = err.response?.data as { code?: unknown } | undefined
  return data?.code
}

foldersRouter.use('/folders/*', async (c, next) => {
  await next()
  const code = pluginErrorCode(c.error)
  if (typeof code === 'string' && FILEBIRD_SETUP_REFUSALS.has(code)) {
    expireRevPoll()
  }
})

addLibraryRoute(foldersRouter, getFolders, (c) =>
  serveCachedRead(c, getFolders, '', async () =>
    normaliseFolderTree(await pluginClient.folders()),
  ),
)

addLibraryRoute(foldersRouter, createFolder, async (c) => {
  const answer = await pluginClient.createFolder(c.req.valid('json'))
  const body = normaliseFolderMutation(answer)
  return sendNoStore(c, createFolder, body, { rev: body.rev })
})

addLibraryRoute(foldersRouter, assignFolder, async (c) => {
  const body = await pluginClient.assignFolder(c.req.valid('json'))
  return sendNoStore(c, assignFolder, body, { rev: body.rev })
})

addLibraryRoute(foldersRouter, updateFolder, async (c) => {
  const answer = await pluginClient.updateFolder(
    c.req.valid('param').id,
    c.req.valid('json'),
  )
  const body = normaliseFolderMutation(answer)
  return sendNoStore(c, updateFolder, body, { rev: body.rev })
})

addLibraryRoute(foldersRouter, deleteFolder, async (c) => {
  const answer = await pluginClient.deleteFolder(c.req.valid('param').id)
  const body = normaliseFolderDelete(answer)
  return sendNoStore(c, deleteFolder, body, { rev: body.rev })
})
