// The upload transport against `api/library/upload*`.
// The upload feature owns the queue, the tray and polling policy; this
// is only the wire: send one file with progress, read job states, cancel,
// and the duplicate check.
//
// Uploads use XMLHttpRequest because fetch() can't report upload progress.
// A 401 triggers the app's session-expired dialog, like apiFetch. Failures
// are the data layer's LibraryError, so one error path (kind, code, toast
// text) covers uploads and every other library call.

import type {
  ApiError,
  JobAccepted,
  JobsResponse,
  UploadCheckResponse,
  UploadJobList,
} from '../../../../../shared/library-api'
import { LIMITS } from '../../../../../shared/library-api'
import { apiFetch, notifyUnauthorized } from '../../../lib/api'
import { CLIENT_ERROR_CODES, LibraryError } from '../data/errors'
import { type MultipartField, sendMultipart } from '../data/multipartSend'

const BASE = 'api/library/upload'

/**
 * A failed upload request as a LibraryError: the server's ApiError, or a
 * client code when there is none (status 0: the server wasn't reached).
 */
export function uploadError(
  status: number,
  body: Partial<ApiError> | null,
  fallback: string,
): LibraryError {
  const code =
    body?.code ??
    (status === 0
      ? CLIENT_ERROR_CODES.network
      : CLIENT_ERROR_CODES.invalidResponse)
  const envelope: ApiError = { code, message: body?.message ?? fallback }
  if (body?.details !== undefined) {
    envelope.details = body.details
  }
  return new LibraryError(status, envelope)
}

export interface UploadProgress {
  /** Bytes sent to our server so far. */
  loaded: number
  total: number
}

export interface StartUploadOptions {
  /** FileBird folder to file it in; 0 or absent = Uncategorized. */
  folder?: number | null
  /** Groups the files of one drop in the server's upload list. */
  batch?: string | null
  /** The image's pixel size, for other tabs' pending tiles. */
  width?: number | null
  height?: number | null
  onProgress?(progress: UploadProgress): void
  signal?: AbortSignal
}

function parseError(xhr: XMLHttpRequest): Partial<ApiError> | null {
  try {
    return JSON.parse(xhr.responseText) as ApiError
  } catch {
    return null
  }
}

/** A measured size as the server takes it: whole pixels, within its limit. */
function pixels(value: number | null | undefined): string | null {
  if (value == null) return null
  const rounded = Math.round(value)
  return rounded >= 1 && rounded <= LIMITS.uploadDimension
    ? String(rounded)
    : null
}

/**
 * Sends one file. Resolves with the job id once the file is on the server
 * (202); WordPress processing continues as a job (poll fetchUploadJobs).
 */
export function startUpload(
  file: File,
  options: StartUploadOptions = {},
): Promise<JobAccepted> {
  const { signal } = options
  // Checked before opening: an XHR aborted before send() fires no abort
  // event, so it would never settle.
  if (signal?.aborted) {
    return Promise.reject(abortError())
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const fields: MultipartField[] = [['file', file]]
    if (options.folder) {
      fields.push(['folder', String(options.folder)])
    }
    if (options.batch) {
      fields.push(['batch', options.batch])
    }
    const width = pixels(options.width)
    const height = pixels(options.height)
    if (width !== null && height !== null) {
      fields.push(['width', width])
      fields.push(['height', height])
    }
    const onAbort = () => xhr.abort()
    // Settled: a later abort of the (possibly long-lived) signal has nothing
    // left to cancel, and the listener must not keep the XHR alive.
    const detach = () => signal?.removeEventListener('abort', onAbort)
    xhr.open('POST', BASE)
    xhr.responseType = 'text'
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        options.onProgress?.({ loaded: event.loaded, total: event.total })
      }
    }
    xhr.onload = () => {
      detach()
      if (xhr.status === 401) {
        notifyUnauthorized()
      }
      if (xhr.status === 202 || xhr.status === 200) {
        try {
          resolve(JSON.parse(xhr.responseText) as JobAccepted)
        } catch {
          reject(
            uploadError(
              xhr.status,
              null,
              'The server sent an unreadable response.',
            ),
          )
        }
        return
      }
      reject(
        uploadError(
          xhr.status,
          parseError(xhr),
          `Upload failed (HTTP ${xhr.status}).`,
        ),
      )
    }
    xhr.onerror = () => {
      detach()
      reject(
        uploadError(
          0,
          null,
          'Could not reach the server. Check your connection.',
        ),
      )
    }
    xhr.onabort = () => {
      detach()
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    sendMultipart(xhr, fields, signal, (error) => {
      detach()
      reject(unreadableFile(error))
    })
  })
}

/**
 * A file the mock build couldn't read before sending it: an error of that
 * one upload, not of the connection.
 */
export function unreadableFile(error: unknown): LibraryError {
  return uploadError(
    0,
    {
      code: 'upload_error',
      message: `The file could not be read: ${error instanceof Error ? error.message : String(error)}`,
    },
    'The file could not be read.',
  )
}

function abortError(): DOMException {
  return new DOMException('Upload cancelled', 'AbortError')
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) {
    let body: Partial<ApiError> | null = null
    try {
      body = (await response.json()) as ApiError
    } catch {
      // Non-JSON error page.
    }
    throw uploadError(response.status, body, fallback)
  }
  return (await response.json()) as T
}

/** Job states for up to LIMITS.jobIds upload jobs (more are chunked). */
export async function fetchUploadJobs(
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<JobsResponse> {
  const jobs: JobsResponse['jobs'] = []
  for (let start = 0; start < ids.length; start += LIMITS.jobIds) {
    const chunk = ids.slice(start, start + LIMITS.jobIds)
    const query = new URLSearchParams({ ids: chunk.join(',') })
    const response = await apiFetch(`${BASE}/jobs?${query}`, {
      signal,
      cache: 'no-store',
    })
    const body = await readJson<JobsResponse>(
      response,
      'Could not read the upload status.',
    )
    jobs.push(...body.jobs)
  }
  return { jobs }
}

/** Every upload job the server still lists, in the order they started. */
export async function listUploadJobs(
  signal?: AbortSignal,
): Promise<UploadJobList> {
  const response = await apiFetch(`${BASE}/jobs`, { signal, cache: 'no-store' })
  return readJson<UploadJobList>(response, 'Could not read the uploads.')
}

/**
 * Removes an upload job from the server's list, everywhere: a queued or
 * running one is cancelled. False when the server no longer knows it.
 */
export async function dismissUploadJob(id: string): Promise<boolean> {
  const response = await apiFetch(`${BASE}/jobs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (response.status === 204) {
    return true
  }
  if (response.status === 404) {
    return false
  }
  await readJson<never>(response, 'Could not remove the upload.')
  return false
}

/** Best-effort duplicate check before queueing a file. */
export async function checkDuplicate(
  filename: string,
  signal?: AbortSignal,
): Promise<UploadCheckResponse> {
  const query = new URLSearchParams({ filename })
  const response = await apiFetch(`${BASE}/check?${query}`, {
    signal,
    cache: 'no-store',
  })
  return readJson<UploadCheckResponse>(
    response,
    'Could not check for duplicates.',
  )
}
