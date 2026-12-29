import type { IncomingMessage } from 'node:http'
import { Readable } from 'node:stream'
import type { HttpBindings } from '@hono/node-server'
import {
  type Hook,
  OpenAPIHono,
  type RouteConfig,
  type RouteHandler,
} from '@hono/zod-openapi'
import type { Context, MiddlewareHandler } from 'hono'
import { LIMITS } from '../../../shared/library-api.ts'
import type { z } from '../../../shared/schemas/primitives.ts'
import { requestIssue, type UnknownName } from '../../../shared/validation.ts'
import { LibraryError, notFound } from './library/errors.ts'

// How routers are made and routes registered: requests are validated against
// the shared route contract before any handler runs (ADR 0023).

export interface AppEnv {
  Bindings: HttpBindings
  Variables: { sessionIssuedAt: number }
}

/** How the app is put on a Node server. */
export const SERVER_OPTIONS = {
  // An answer given before the body has arrived (a 401 or 409 to a large
  // upload) must still reach the client: the adapter's cleanup would cut the
  // connection after half a second, where Node itself reads the rest.
  autoCleanupIncoming: false,
  // For requests without a Host header, which the adapter refuses otherwise:
  // health probes over HTTP/1.0 send none.
  hostname: 'localhost',
} as const

export type AppContext = Context<AppEnv>
export type Router = OpenAPIHono<AppEnv>
export type Middleware = MiddlewareHandler<AppEnv>

/** 400 `invalid_request` for input a schema refused. */
export function refusal(
  error: z.core.$ZodError,
  input: unknown,
  unknownName: UnknownName = 'field',
): LibraryError {
  const { param, message } = requestIssue(error, input, unknownName)
  return new LibraryError(400, 'invalid_request', message, { param })
}

const refuseInvalid: Hook<unknown, AppEnv, string, unknown> = (result) => {
  if (result.success) return
  // An id that can't exist is an unknown item, not a malformed request.
  if (result.target === 'param') throw notFound()
  // The validator passes the input along, though its type doesn't say so.
  const { data } = result as typeof result & { data?: unknown }
  throw refusal(
    result.error,
    data,
    result.target === 'query' ? 'parameter' : 'field',
  )
}

export function createRouter(): Router {
  return new OpenAPIHono<AppEnv>({ strict: false, defaultHook: refuseInvalid })
}

/** The context of a handler, with the route's validated input. */
export type RouteContext<R extends RouteConfig> = Parameters<
  RouteHandler<R, AppEnv>
>[0]

interface RouteOptions {
  /** run before the request is validated */
  before?: Middleware[]
  /** the most bytes a JSON body may have */
  maxBodyBytes?: number
}

/**
 * Registers a route of the contract. A multipart body is left to the handler:
 * reading or measuring it here would hold the file in memory.
 */
export function addRoute<R extends RouteConfig>(
  router: Router,
  route: R,
  handler: (c: RouteContext<R>) => Response | Promise<Response>,
  { before = [], maxBodyBytes = LIMITS.jsonBodyBytes }: RouteOptions = {},
): void {
  const content = route.request?.body?.content
  const middleware = [...before]
  let request = route.request
  if (content && 'application/json' in content) {
    middleware.push(receiveJson(maxBodyBytes))
  } else if (content) {
    const { body: _multipart, ...rest } = route.request ?? {}
    request = rest
  }
  router.openapi(
    { ...route, request, middleware } as RouteConfig,
    handler as never,
  )
}

/**
 * Reads a JSON body before validation can refuse the request. A refusal that
 * left part of the body unread would leave a keep-alive connection on which
 * the next request never gets an answer.
 */
function receiveJson(maxBytes: number): Middleware {
  return async (c, next) => {
    // Refused without touching the body, Node discards it by itself.
    if (Number(c.req.header('Content-Length') ?? 0) > maxBytes) throw tooLarge()
    const body = await readWhole(c.env.incoming, maxBytes)
    const headers = new Headers(c.req.raw.headers)
    // An empty body is no body, whatever its declared type.
    if (body.length === 0) headers.delete('Content-Type')
    // A Request can't be made from a URL with credentials, which a request
    // line may carry.
    const url = new URL(c.req.url)
    url.username = ''
    url.password = ''
    c.req.raw = new Request(url, { method: c.req.method, headers, body })
    await next()
  }
}

/** The whole body; one that turns out too large is read to its end, not kept. */
async function readWhole(
  request: IncomingMessage,
  maxBytes: number,
): Promise<Buffer<ArrayBuffer>> {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of request as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size <= maxBytes) chunks.push(chunk)
      else chunks.length = 0
    }
  } catch {
    // The client went away: nobody gets this answer, and it isn't a bug to log.
    throw new LibraryError(400, 'invalid_json', 'The request was cut short.')
  }
  if (size > maxBytes) throw tooLarge()
  return Buffer.concat(chunks)
}

function tooLarge(): LibraryError {
  return new LibraryError(
    413,
    'invalid_request_body',
    'request entity too large',
  )
}

/**
 * Streams a file as the answer. An error part-way cuts the connection, the
 * only way left to say the file is incomplete; a HEAD gets no bytes, so its
 * stream is closed right away.
 */
export function streamAnswer(
  c: Context,
  stream: Readable,
  headers: Record<string, string>,
): Response {
  if (c.req.method === 'HEAD') {
    stream.destroy()
    return c.body(null, 200, headers)
  }
  return c.body(Readable.toWeb(stream) as ReadableStream, 200, headers)
}
