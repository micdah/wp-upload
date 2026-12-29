// Response declarations the routes share: JSON bodies, and the errors a route
// can answer, each with its status and meaning.

import type { ErrorCode } from '../constants.ts'
import { ApiErrorSchema } from '../schemas/errors.ts'
import type { z } from '../schemas/primitives.ts'

/** A JSON answer. */
export function json<T extends z.ZodType>(description: string, schema: T) {
  return { description, content: { 'application/json': { schema } } }
}

/** A required JSON request body. */
export function jsonBody<T extends z.ZodType>(schema: T) {
  return {
    required: true as const,
    content: { 'application/json': { schema } },
  }
}

/** Codes of the login endpoint, outside the library's contract. */
export type SessionErrorCode = 'invalid_credentials' | 'too_many_attempts'
export type DocumentedCode = ErrorCode | SessionErrorCode

/** Every error code: the status it is answered with, and what it means. */
export const ERRORS = {
  // The server's own
  invalid_request: {
    status: 400,
    meaning:
      'a parameter or field is missing, unknown, malformed or over a limit; `details.param` names it',
  },
  invalid_json: { status: 400, meaning: 'the body isn’t valid JSON' },
  invalid_request_body: { status: 413, meaning: 'the JSON body is too large' },
  upload_error: {
    status: 400,
    meaning: 'the multipart body can’t be read, or has no file',
  },
  file_too_large: {
    status: 413,
    meaning: 'the file is over the server’s `MAX_FILE_SIZE_MB`',
  },
  unauthorized: {
    status: 401,
    meaning: 'no valid session, the only 401 under `/api`',
  },
  invalid_credentials: {
    status: 401,
    meaning: 'wrong username or password',
  },
  too_many_attempts: {
    status: 429,
    meaning:
      'too many failed logins from this address; `Retry-After` says how many seconds to wait',
  },
  cross_site_request: {
    status: 403,
    meaning: 'the browser says another site sent the request',
  },
  forbidden: {
    status: 403,
    meaning: 'the WordPress user may not do that',
  },
  not_found: { status: 404, meaning: 'no such item' },
  job_not_found: {
    status: 404,
    meaning: 'the upload job is unknown or has expired',
  },
  plugin_not_bundled: {
    status: 404,
    meaning: 'the app has no plugin zip, e.g. in development',
  },
  plugin_missing: {
    status: 409,
    meaning: 'WordPress no longer knows the plugin’s routes',
  },
  plugin_incompatible: {
    status: 409,
    meaning: 'the plugin is missing or doesn’t fit this app',
  },
  feature_unavailable: {
    status: 409,
    meaning: 'the installed plugin lacks `details.feature`',
  },
  internal_error: { status: 500, meaning: 'a bug in the server' },
  wp_auth_failed: {
    status: 502,
    meaning: 'WordPress rejected the Application Password',
  },
  wp_unreachable: { status: 502, meaning: 'no answer from WordPress' },
  wp_redirect: {
    status: 502,
    meaning: 'WordPress redirected: `WP_URL` is wrong',
  },
  wp_unexpected_response: {
    status: 502,
    meaning:
      'the answer isn’t WordPress’s, e.g. from a firewall or a PHP fatal error',
  },
  wp_error: { status: 502, meaning: 'WordPress failed' },
  wp_upload_unfinished: {
    status: 502,
    meaning:
      'in upload jobs: WordPress created `details.itemId` but kept failing to make its sizes',
  },
  wp_timeout: { status: 504, meaning: 'WordPress didn’t answer in time' },

  // The plugin's
  wpu_forbidden: {
    status: 403,
    meaning: 'the WordPress user may not do that',
  },
  wpu_invalid_param: {
    status: 400,
    meaning: 'the plugin refused a parameter; `details.param` names it',
  },
  wpu_too_many_items: { status: 400, meaning: 'too many items' },
  wpu_not_found: { status: 404, meaning: 'no such item' },
  wpu_folder_not_found: { status: 404, meaning: 'no such folder' },
  wpu_post_not_found: { status: 404, meaning: 'no such post to attach to' },
  wpu_invalid_parent: {
    status: 400,
    meaning: 'items can’t be attached to that kind of post',
  },
  wpu_collection_too_large: {
    status: 422,
    meaning: 'more items than one collection can hold',
  },
  wpu_stale: {
    status: 409,
    meaning:
      'the item changed since `expectedModified`; `details.modifiedAt` is its current time',
  },
  wpu_locked: {
    status: 409,
    meaning: 'another image operation on the item is still running',
  },
  wpu_filebird_inactive: { status: 409, meaning: 'FileBird isn’t active' },
  wpu_filebird_per_user: {
    status: 409,
    meaning: 'FileBird’s per-user mode refuses changes over the API',
  },
  wpu_folder_cycle: {
    status: 409,
    meaning: 'a folder can’t move into itself or its subfolders',
  },
  wpu_invalid_folder_name: {
    status: 400,
    meaning: 'nothing is left of the name after FileBird’s sanitising',
  },
  wpu_folder_name_exhausted: {
    status: 409,
    meaning: 'FileBird found no free “Name (N)”',
  },
  wpu_pro_required: { status: 409, meaning: 'colours need FileBird Pro' },
  wpu_trash_disabled: {
    status: 409,
    meaning: 'the site’s media trash is off',
  },
  wpu_not_trashed: { status: 409, meaning: 'the item isn’t in the Trash' },
  wpu_unsupported_type: {
    status: 415,
    meaning: 'the file type doesn’t support the operation',
  },
  wpu_mime_mismatch: {
    status: 415,
    meaning: 'the replacement has another MIME type',
  },
  wpu_file_too_large: {
    status: 413,
    meaning: 'the file is over WordPress’s upload limit',
  },
  wpu_invalid_edit: {
    status: 400,
    meaning: 'the edit is out of bounds, not proportional, or does nothing',
  },
  wpu_nothing_to_undo: { status: 409, meaning: 'no edit to undo' },
  wpu_not_edited: { status: 409, meaning: 'no original to restore' },
  wpu_upload_token_conflict: {
    status: 409,
    meaning: 'several items carry the upload token',
  },
  wpu_image_error: { status: 500, meaning: 'WordPress’s image editor failed' },
  wpu_io_error: { status: 500, meaning: 'a file couldn’t be written' },
  wpu_time_budget: { status: 503, meaning: 'reserved' },
  wpu_not_implemented: {
    status: 501,
    meaning: 'the installed FileBird lacks what the operation needs',
  },
  wpu_internal: { status: 500, meaning: 'the plugin hit a bug' },
} as const satisfies Record<DocumentedCode, { status: number; meaning: string }>

type ErrorStatus = (typeof ERRORS)[DocumentedCode]['status']
type ErrorResponse = ReturnType<typeof json<typeof ApiErrorSchema>>
type ErrorResponses = Partial<Record<ErrorStatus, ErrorResponse>>

/** The error responses for these codes, grouped by status. */
export function errorResponses(
  ...codes: readonly DocumentedCode[]
): ErrorResponses {
  const meanings = new Map<ErrorStatus, string[]>()
  for (const code of new Set(codes)) {
    const { status, meaning } = ERRORS[code]
    const list = meanings.get(status) ?? []
    meanings.set(status, [...list, `- \`${code}\`: ${meaning}.`])
  }
  return Object.fromEntries(
    [...meanings].map(([status, list]) => [
      status,
      json(list.join('\n'), ApiErrorSchema),
    ]),
  )
}

/** What every route behind the plugin check can answer. */
const ALWAYS = [
  'invalid_request',
  'unauthorized',
  'forbidden',
  'plugin_missing',
  'plugin_incompatible',
  'internal_error',
  'wp_auth_failed',
  'wp_unreachable',
  'wp_redirect',
  'wp_unexpected_response',
  'wp_error',
  'wp_timeout',
] as const satisfies readonly DocumentedCode[]

const JSON_BODY = ['invalid_json', 'invalid_request_body'] as const

/** The errors of a library route that only reads. */
export function readErrors(...codes: readonly DocumentedCode[]) {
  return errorResponses(...ALWAYS, ...codes)
}

/** The errors of a library route that takes a JSON body. */
export function writeErrors(...codes: readonly DocumentedCode[]) {
  return errorResponses(...ALWAYS, 'cross_site_request', ...JSON_BODY, ...codes)
}

/** The 304 of a cached read. */
export const notModified = {
  304: { description: '`If-None-Match` names the current ETag.' },
}
