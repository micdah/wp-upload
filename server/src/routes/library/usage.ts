import { getUsage, postUsage } from '../../../../shared/routes/library.ts'
import { serveCachedRead } from '../../lib/library/cache.ts'
import { normaliseUsage } from '../../lib/library/normalise/usage.ts'
import { pluginClient } from '../../lib/library/pluginClient.ts'
import { type AppContext, createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// GET usage: where items are used. `POST usage` with `{ids}` is the same read
// for proxies that limit URL length, as the plugin's own `POST /usage`. Both
// are cached per rev and id list.

export const usageRouter = createRouter()

function serveUsage(c: AppContext, ids: number[]): Promise<Response> {
  return serveCachedRead(c, getUsage, `ids=${ids.join(',')}`, async () =>
    normaliseUsage(await pluginClient.usage(ids)),
  )
}

addLibraryRoute(usageRouter, getUsage, (c) =>
  serveUsage(c, c.req.valid('query').ids),
)

addLibraryRoute(usageRouter, postUsage, (c) =>
  serveUsage(c, c.req.valid('json').ids),
)
