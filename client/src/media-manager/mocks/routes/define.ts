// One wrapper for every `api/library/*` mock route, so each behaves like the
// server in front of its handler (`docs/server-api.md`, "The plugin check"). The path, the
// plugin feature and the request's schemas come from the shared contract:
//
// 1. no session → 401 `unauthorized` (the only 401 anywhere under /api);
// 2. settle due jobs, wait the scenario's latency;
// 3. WordPress unreachable or rejecting the app password → 502;
// 4. plugin not usable → 409 `plugin_incompatible`; missing optional
//    feature → 409 `feature_unavailable`;
// 5. query, path and JSON body are validated: 400 `invalid_request`, or 404 for
//    a malformed id;
// 6. the handler; a thrown `FakeError` becomes its `ApiError` response.
//
// Paths match under any mount (`*/api/library/...`), like the client's
// relative URLs.

import type { RouteConfig } from '@hono/zod-openapi'
import { delay, type HttpHandler, http } from 'msw'
import { PLUGIN_USABLE_STATES } from '../../../../../shared/library-api'
import type {
  ParsedBody,
  ParsedParams,
  ParsedQuery,
} from '../../../../../shared/routes/types'
import type { z } from '../../../../../shared/schemas/primitives'
import {
  isOffline,
  type MockContext,
  mockContext,
  pluginStatus,
} from '../context'
import { FakeError, fakeError } from '../fake/errors'
import type { FakeLibrary } from '../fake/library'
import { apiError, fromFakeError, parseRequest, readBody } from '../respond'

export interface RouteRequest<R extends RouteConfig> {
  mock: MockContext
  library: FakeLibrary
  request: Request
  query: ParsedQuery<R>
  params: ParsedParams<R>
  /** the parsed JSON body; multipart routes read `request` themselves */
  body: ParsedBody<R>
}

export interface RouteOptions {
  /**
   * `library` (default): every guard. `bootstrap`: session only (it reports
   * the rest in its body). `files`: session and WordPress, no plugin check
   * (`plugin/download`).
   */
  guard?: 'library' | 'bootstrap' | 'files'
}

export const LIBRARY_PREFIX = '*/api/library/'

function guardError(
  mock: MockContext,
  route: RouteConfig,
  guard: NonNullable<RouteOptions['guard']>,
): Response | null {
  if (guard === 'bootstrap') {
    return null
  }
  if (mock.settings.wp === 'unreachable' || isOffline(mock)) {
    return apiError(
      502,
      'wp_unreachable',
      'Could not reach WordPress (ECONNREFUSED).',
      {
        upstreamStatus: null,
      },
    )
  }
  if (mock.settings.wp === 'auth_failed') {
    return apiError(
      502,
      'wp_auth_failed',
      'WordPress rejected the configured credentials.',
      {
        upstreamStatus: 401,
        upstreamCode: 'incorrect_password',
      },
    )
  }
  if (guard === 'files') {
    return null
  }
  const plugin = pluginStatus(mock)
  const usable =
    plugin !== null &&
    (PLUGIN_USABLE_STATES as readonly string[]).includes(plugin.state)
  if (!usable) {
    return apiError(
      409,
      'plugin_incompatible',
      'The companion plugin is missing or not compatible with this app.',
    )
  }
  const feature: string | undefined = route['x-plugin-feature']
  if (feature && !plugin.features.includes(feature)) {
    return apiError(
      409,
      'feature_unavailable',
      'This needs a newer version of the companion plugin.',
      { feature },
    )
  }
  return null
}

/** What the route's schemas make of a request; throws the 4xx they refuse it with. */
async function parsedRequest(
  route: RouteConfig,
  request: Request,
  rawParams: Record<string, string | readonly string[] | undefined>,
) {
  const { query, params, body } = route.request ?? {}
  // A repeated parameter reaches the schema as a list, which it refuses.
  const search = new URL(request.url).searchParams
  const rawQuery = Object.fromEntries(
    [...search.keys()].map((name) => {
      const values = search.getAll(name)
      return [name, values.length === 1 ? values[0] : values]
    }),
  )
  const parsedParams = (params as z.ZodType | undefined)?.safeParse(rawParams)
  if (parsedParams && !parsedParams.success) {
    throw fakeError(404, 'not_found', 'Not found.')
  }
  const json = body?.content['application/json'] as
    | { schema: z.ZodType }
    | undefined
  return {
    query: query ? parseRequest(query as z.ZodType, rawQuery, 'parameter') : {},
    params: parsedParams?.data ?? {},
    body: json ? await readBody(request, json.schema) : undefined,
  }
}

export function libraryRoute<const R extends RouteConfig>(
  route: R,
  handle: (request: RouteRequest<R>) => Response | Promise<Response>,
  { guard = 'library' }: RouteOptions = {},
): HttpHandler {
  const method = route.method as 'get' | 'post' | 'patch' | 'delete'
  const path = route.path.slice(1).replace(/\{(\w+)\}/g, ':$1')
  return http[method](
    `${LIBRARY_PREFIX}${path}`,
    async ({ request, params }) => {
      const mock = mockContext()
      if (!mock.session.loggedIn) {
        return apiError(401, 'unauthorized', 'Log in to continue.')
      }
      mock.library.tick()
      const { read, write } = mock.settings.latency
      const latency = method === 'get' ? read : write
      if (latency > 0) {
        await delay(latency)
      }
      const blocked = guardError(mock, route, guard)
      if (blocked) {
        return blocked
      }
      try {
        const parsed = await parsedRequest(route, request, params)
        return await handle({
          mock,
          library: mock.library,
          request,
          ...parsed,
        } as RouteRequest<R>)
      } catch (error) {
        if (error instanceof FakeError) {
          return fromFakeError(error)
        }
        console.error('Mock route failed', method, path, error)
        return apiError(500, 'internal_error', 'The mock backend failed.')
      }
    },
  )
}
