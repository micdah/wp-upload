import type { RouteConfig } from '@hono/zod-openapi'
import type { PluginFeature } from '../../../../shared/library-api.ts'
import { addRoute, type RouteContext, type Router } from '../../lib/router.ts'
import { requireFeature } from './bootstrap.ts'

/**
 * Registers a library route, guarded by the plugin feature its contract names
 * (`x-plugin-feature`).
 */
export function addLibraryRoute<R extends RouteConfig>(
  router: Router,
  route: R,
  handler: (c: RouteContext<R>) => Response | Promise<Response>,
): void {
  const feature: PluginFeature | undefined = route['x-plugin-feature']
  addRoute(router, route, handler, {
    before: feature ? [requireFeature(feature)] : [],
  })
}
