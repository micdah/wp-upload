import { getRev } from '../../../../shared/routes/library.ts'
import {
  currentRevState,
  knownPluginInfo,
  sendNoStore,
} from '../../lib/library/cache.ts'
import { uploadsRevision } from '../../lib/library/jobs.ts'
import { TIMEOUTS } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'
import { triggerMaintenance } from './bootstrap.ts'

// GET rev: cheap change detection. Shares the server's
// 2-second `/rev` refresh, so many polling clients cost one plugin call.

export const revRouter = createRouter()

addLibraryRoute(revRouter, getRev, async (c) => {
  const state = await currentRevState({ timeoutMs: TIMEOUTS.rev })
  const index = state.index ?? knownPluginInfo()?.info.index
  if (!index) {
    throw new Error('The plugin answered /rev without its index state.')
  }
  triggerMaintenance(index, 'rev')
  return sendNoStore(
    c,
    getRev,
    { rev: state.rev, index, uploads: uploadsRevision() },
    { rev: state.rev },
  )
})
