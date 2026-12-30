import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import multer from 'multer'
import type { ApiError } from '../../../shared/schemas/index.ts'
import { type MappedError, toLibraryError } from '../lib/library/errors.ts'
import type { AppEnv } from '../lib/router.ts'

/** Answers every error with the `ApiError` envelope. */
export const errorHandler: ErrorHandler<AppEnv> = (err) => {
  const { status, body } = describe(err)
  if (body.code === 'internal_error') console.error(err)
  const json = JSON.stringify(body)
  return new Response(json, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      // Lets the compression skip it: a small one only grows.
      'Content-Length': String(Buffer.byteLength(json)),
    },
  })
}

function describe(err: unknown): MappedError {
  if (err instanceof multer.MulterError) {
    return err.code === 'LIMIT_FILE_SIZE'
      ? answer(
          413,
          'file_too_large',
          'File exceeds the configured maximum size (MAX_FILE_SIZE_MB).',
        )
      : answer(400, 'upload_error', err.message)
  }
  // Raised by Hono before validation: 415 for a body that isn't declared as
  // JSON, 400 for one that doesn't parse.
  if (err instanceof HTTPException) {
    return err.status === 415
      ? answer(400, 'invalid_request', 'The request body must be JSON.', {
          param: 'body',
        })
      : answer(400, 'invalid_json', 'Request body is not valid JSON.')
  }
  return toLibraryError(err)
}

function answer(
  status: number,
  code: string,
  message: string,
  details?: ApiError['details'],
): MappedError {
  return {
    status,
    body: details ? { code, message, details } : { code, message },
  }
}
