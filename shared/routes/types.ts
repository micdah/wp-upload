// The request and response types of a route, for the server's handlers and the
// client's calls. Types only.

import type { RouteConfig } from '@hono/zod-openapi'
import type { z } from '../schemas/primitives.ts'
import type * as libraryRoutes from './library.ts'

type SuccessStatus = 200 | 201 | 202

/** The JSON body of a route's success answer; undefined for a 204. */
export type ResponseBody<R extends RouteConfig> = {
  [Status in keyof R['responses'] &
    SuccessStatus]: R['responses'][Status] extends {
    content: { 'application/json': { schema: infer Schema extends z.ZodType } }
  }
    ? z.infer<Schema>
    : undefined
}[keyof R['responses'] & SuccessStatus]

type BodySchema<R extends RouteConfig> = R extends {
  request: {
    body: {
      content: {
        'application/json': { schema: infer Schema extends z.ZodType }
      }
    }
  }
}
  ? Schema
  : never

/** The JSON body a client sends to a route. */
export type RequestBody<R extends RouteConfig> = z.input<BodySchema<R>>

/** The JSON body as the route's handler gets it. */
export type ParsedBody<R extends RouteConfig> = z.output<BodySchema<R>>

/** A route's query parameters, parsed. */
export type ParsedQuery<R extends RouteConfig> = R extends {
  request: { query: infer Schema extends z.ZodType }
}
  ? z.output<Schema>
  : Record<never, never>

/** A route's path parameters, parsed. */
export type ParsedParams<R extends RouteConfig> = R extends {
  request: { params: infer Schema extends z.ZodType }
}
  ? z.output<Schema>
  : Record<never, never>

export type LibraryRoutes = typeof libraryRoutes
export type LibraryRoute = LibraryRoutes[keyof LibraryRoutes]
