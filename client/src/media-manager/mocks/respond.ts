// How the mock answers: JSON validated against the contract's zod schemas
// (a mismatch is a bug in the mock, answered as 500 with the zod issues), the
// `ApiError` envelope, the caching headers, and request
// body validation that names the offending field like the server does.

import type { RouteConfig } from '@hono/zod-openapi'
import { HttpResponse } from 'msw'
import { LIBRARY_REV_HEADER } from '../../../../shared/library-api'
import type { ResponseBody } from '../../../../shared/routes/types'
import type { z } from '../../../../shared/schemas/primitives'
import { requestIssue, type UnknownName } from '../../../../shared/validation'
import { type FakeError, fakeError, invalidRequest } from './fake/errors'
import { hashString } from './fake/random'

/** `no-store` routes, or `etag` routes (`private, no-cache` + weak ETag). */
export type CacheMode = 'no-store' | 'etag'

export interface JsonOptions {
  status?: number
  /** sends `X-Library-Rev` */
  rev?: string
  cache?: CacheMode
  /** needed for `etag`: the request's URL and If-None-Match */
  request?: Request
}

/** Called with every response that failed its schema (tests fail on it). */
let onSchemaViolation: (message: string) => void = (message) => {
  console.error(message)
}

export function setSchemaViolationHandler(
  handler: (message: string) => void,
): void {
  onSchemaViolation = handler
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}

/** The weak ETag: rev plus a hash of the query. */
export function etagFor(rev: string, request: Request): string {
  const url = new URL(request.url)
  const params = [...url.searchParams.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  const key = `${url.pathname.replace(/^.*\/api\/library\//, '')}?${new URLSearchParams(params)}`
  return `W/"${rev}-${hashString(key).toString(16)}"`
}

export function apiError(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): Response {
  return HttpResponse.json(
    details === undefined ? { code, message } : { code, message, details },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}

export function fromFakeError(error: FakeError): Response {
  return HttpResponse.json(error.body, {
    status: error.status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

/** A JSON response whose body must satisfy `schema`. */
export function json<T>(
  schema: z.ZodType<T>,
  body: T,
  options: JsonOptions = {},
): Response {
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    const message = `Mock response violates the contract: ${formatIssues(parsed.error)}`
    onSchemaViolation(message)
    return apiError(500, 'internal_error', message)
  }
  const headers: Record<string, string> = {}
  if (options.rev !== undefined) {
    headers[LIBRARY_REV_HEADER] = options.rev
  }
  if (
    options.cache === 'etag' &&
    options.request &&
    options.rev !== undefined
  ) {
    const etag = etagFor(options.rev, options.request)
    headers['Cache-Control'] = 'private, no-cache'
    headers.ETag = etag
    if (options.request.headers.get('If-None-Match') === etag) {
      return new HttpResponse(null, { status: 304, headers })
    }
  } else {
    headers['Cache-Control'] = 'no-store'
  }
  return HttpResponse.json(body as never, {
    status: options.status ?? 200,
    headers,
  })
}

/** What `route` answers with success: its declared status and schema. */
export function answer<R extends RouteConfig>(
  route: R,
  body: ResponseBody<R>,
  options: Omit<JsonOptions, 'status'> = {},
): Response {
  const status = Math.min(...Object.keys(route.responses).map(Number))
  const response = route.responses[status] as {
    content: { 'application/json': { schema: z.ZodType<ResponseBody<R>> } }
  }
  const { schema } = response.content['application/json']
  return json(schema, body, { ...options, status })
}

/** Request input as the schema parses it; 400 `invalid_request` like the server's. */
export function parseRequest<T extends z.ZodType>(
  schema: T,
  input: unknown,
  unknownName: UnknownName = 'field',
): z.output<T> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const { param, message } = requestIssue(parsed.error, input, unknownName)
    throw invalidRequest(param, message)
  }
  return parsed.data
}

/** Parses and validates a JSON body: 400 `invalid_json` / `invalid_request`. */
export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.output<T>> {
  let body: unknown
  try {
    const text = await request.text()
    body = text === '' ? {} : JSON.parse(text)
  } catch {
    throw fakeError(400, 'invalid_json', 'The request body is not valid JSON.')
  }
  return parseRequest(schema, body)
}
