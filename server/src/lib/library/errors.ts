import axios from 'axios'
import type { ErrorCode } from '../../../../shared/constants.ts'
import { ERRORS } from '../../../../shared/routes/responses.ts'
import type { ApiError, ItemError } from '../../../../shared/schemas/index.ts'
import { invalidateConnection } from '../../config/wpClient.ts'

// Error handling for /api/library/* (`docs/server-api.md`, "Errors"). Every
// non-2xx JSON answer has the `ApiError` envelope, and every upstream
// (WordPress or companion plugin) failure goes through toLibraryError(), which
// applies the mapping table ("Mapping upstream errors") top-down.

/** An error the library routes answer with as-is. */
export class LibraryError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown> | undefined

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'LibraryError'
    this.status = status
    this.code = code
    this.details = details
  }

  get body(): ApiError {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details }
  }
}

/** 404 `not_found`, e.g. for a non-numeric id in a path. */
export function notFound(message = 'The requested item does not exist.') {
  return new LibraryError(404, 'not_found', message)
}

export interface MappedError {
  status: number
  body: ApiError
}

export const MESSAGES = {
  authFailed: 'WordPress rejected the configured credentials.',
  timeout: 'WordPress did not respond in time.',
  pluginMissing: 'The companion plugin is not installed on the WordPress site.',
  forbidden: 'WordPress refused the request for lack of permission.',
  internal: 'Something went wrong on the server.',
} as const

// What came back from upstream, reduced to what the mapping table looks at.
type Upstream =
  | { kind: 'timeout' }
  | { kind: 'no-response'; message: string }
  | { kind: 'redirect'; message: string }
  | {
      kind: 'response'
      status: number
      /** null when the body isn't a WordPress JSON error */
      json: UpstreamJson | null
      unexpectedMessage: string
    }

interface UpstreamJson {
  code: string
  message: string
  data: Record<string, unknown> | null
}

const TIMEOUT_CODES = new Set(['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED'])

/**
 * Maps any error from a library route or a WordPress/plugin call to the
 * status and `ApiError` body the browser gets. Also
 * marks the WordPress connection down when WordPress answered 401.
 *
 * Accepts `LibraryError`s (answered as they are) and axios errors from
 * `wpAxios`. Anything else is a bug: 500 `internal_error`.
 */
export function toLibraryError(err: unknown): MappedError {
  if (err instanceof LibraryError) {
    return { status: err.status, body: err.body }
  }

  const upstream = describeUpstream(err)
  if (!upstream) {
    return {
      status: 500,
      body: { code: 'internal_error', message: MESSAGES.internal },
    }
  }
  return mapUpstream(upstream)
}

function describeUpstream(err: unknown): Upstream | null {
  if (axios.isAxiosError(err)) {
    if (err.code && TIMEOUT_CODES.has(err.code)) return { kind: 'timeout' }
    if (!err.response) {
      return { kind: 'no-response', message: normaliseWpError(err).message }
    }
    const { status, data } = err.response
    if (status >= 300 && status < 400) {
      return { kind: 'redirect', message: normaliseWpError(err).message }
    }
    return {
      kind: 'response',
      status,
      json: readWpErrorBody(data),
      unexpectedMessage: normaliseWpError(err).message,
    }
  }

  return null
}

// A WordPress REST error is `{code, message, data: {status, …}}`. Anything
// else (a WAF page, a PHP fatal, a maintenance page) is "not JSON".
function readWpErrorBody(data: unknown): UpstreamJson | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const body = data as Record<string, unknown>
  if (typeof body.code !== 'string' || typeof body.message !== 'string') {
    return null
  }
  const extra =
    body.data && typeof body.data === 'object' && !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : null
  return { code: body.code, message: body.message, data: extra }
}

export interface WpError {
  status: number
  code: string
  message: string
}

/** The status, code and message of a failed WordPress call, for people to read. */
export function normaliseWpError(err: unknown): WpError {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ECONNABORTED') {
      return {
        status: 504,
        code: 'wp_timeout',
        message:
          'WordPress did not respond in time. The upload was aborted so it would not block others.',
      }
    }

    if (err.response) {
      const { status, data, headers } = err.response
      // Requests to WordPress don't follow redirects (maxRedirects: 0), so a
      // redirect means WP_URL doesn't point at where the site actually
      // lives - e.g. http:// for an https:// site.
      if (status >= 300 && status < 400) {
        const location = headers?.location
        return {
          status: 502,
          code: 'wp_redirect',
          message:
            `WordPress redirected the request (HTTP ${status}` +
            (location ? ` to ${location}` : '') +
            '). Set WP_URL to the address WordPress redirects to.',
        }
      }
      // WordPress normally returns JSON like { code, message }, but a WAF,
      // maintenance mode, or a PHP fatal can return an HTML page instead.
      if (data && typeof data === 'object' && data.message) {
        return { status, code: data.code || 'wp_error', message: data.message }
      }
      return {
        status,
        code: 'wp_unexpected_response',
        message:
          `WordPress returned an unexpected response (HTTP ${status}). ` +
          'This can happen if the host has a size limit, WAF rule, or maintenance mode enabled.',
      }
    }

    return {
      status: 502,
      code: 'wp_unreachable',
      message: `Could not reach WordPress (${err.code || err.message}).`,
    }
  }

  const message = err instanceof Error ? err.message : String(err)
  return {
    status: 502,
    code: 'wp_unreachable',
    message: `Could not reach WordPress (${message}).`,
  }
}

function mapUpstream(upstream: Upstream): MappedError {
  // Rows 1–3: no usable answer at all.
  if (upstream.kind === 'timeout') {
    return error(504, 'wp_timeout', MESSAGES.timeout)
  }
  if (upstream.kind === 'no-response') {
    return error(502, 'wp_unreachable', upstream.message)
  }
  if (upstream.kind === 'redirect') {
    return error(502, 'wp_redirect', upstream.message)
  }

  const { status, json } = upstream
  const upstreamDetails = {
    upstreamStatus: status,
    ...(json ? { upstreamCode: json.code } : {}),
  }

  // Row 4: nothing under /api may answer 401 except the session check.
  if (status === 401) {
    invalidateConnection(MESSAGES.authFailed)
    return error(502, 'wp_auth_failed', MESSAGES.authFailed, upstreamDetails)
  }

  // Row 5: everything below needs a WordPress JSON error body.
  // A 403 without one is a WAF or host block, not a capability answer.
  if (!json) {
    return error(502, 'wp_unexpected_response', upstream.unexpectedMessage, {
      upstreamStatus: status,
    })
  }

  // Row 6.
  if (status === 403) {
    return error(
      403,
      'forbidden',
      json.message || MESSAGES.forbidden,
      upstreamDetails,
    )
  }
  // Row 7.
  if (status === 404 && json.code === 'rest_no_route') {
    return error(409, 'plugin_missing', MESSAGES.pluginMissing, upstreamDetails)
  }
  // Row 8: the plugin's own codes pass through unchanged.
  if (json.code.startsWith('wpu_') && status >= 400 && status <= 599) {
    return error(status, json.code, json.message, dataWithoutStatus(json.data))
  }
  // Row 9.
  if (status === 409 || status === 413 || status === 415) {
    return error(status, json.code, json.message, dataWithoutStatus(json.data))
  }
  // Row 10.
  if (status === 400) {
    const params = json.data?.params
    return error(400, 'invalid_request', json.message, {
      ...upstreamDetails,
      ...(params !== undefined ? { params } : {}),
    })
  }
  // Row 11.
  if (status === 404) {
    return error(404, 'not_found', json.message, upstreamDetails)
  }
  // Row 12.
  if (status >= 500) {
    return error(
      502,
      'wp_error',
      `WordPress failed with HTTP ${status}.`,
      upstreamDetails,
    )
  }
  // Row 13 (e.g. 405, 410, 429): an error of WordPress the app can't
  // act on, reported like a 5xx.
  return error(
    502,
    'wp_error',
    `WordPress answered HTTP ${status}: ${json.message}`,
    upstreamDetails,
  )
}

function dataWithoutStatus(
  data: Record<string, unknown> | null,
): Record<string, unknown> | undefined {
  if (!data) return undefined
  const { status: _status, ...rest } = data
  return Object.keys(rest).length > 0 ? rest : undefined
}

function error(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): MappedError {
  return {
    status,
    body:
      details === undefined ? { code, message } : { code, message, details },
  }
}

/**
 * Turns a per-item failure from a plugin batch route into the error of a
 * whole request, as if the plugin had answered with that error: e.g.
 * `wpu_forbidden` → 403 `forbidden`, `wpu_not_found` → 404 `wpu_not_found`.
 */
export function itemErrorToLibraryError(itemError: ItemError): LibraryError {
  const status = statusOf(itemError.code)
  const mapped = mapUpstream({
    kind: 'response',
    status,
    json: { code: itemError.code, message: itemError.message, data: null },
    unexpectedMessage: itemError.message,
  })
  return new LibraryError(
    mapped.status,
    mapped.body.code,
    mapped.body.message,
    mapped.body.details,
  )
}

/** The status the plugin answers a code with; 500 for one we don't know. */
function statusOf(code: string): number {
  return Object.hasOwn(ERRORS, code) ? ERRORS[code as ErrorCode].status : 500
}
