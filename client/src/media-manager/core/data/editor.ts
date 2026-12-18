// The image editor's data layer: image jobs (edit, undo, restore, replace,
// regenerate), polled until they settle,
// and the replacement upload with byte progress.
//
// - Every job records its write with beginItemWrite() when the request
//   starts and ends it when the job settles, before the caller applies the
//   result: the user's own change doesn't flash, and a read in flight
//   can't put the old item back.
// - No client timeout: WordPress may take minutes to make the sub-sizes.
//   Polling goes on until the job settles, the server forgets it (a restart:
//   `lost`) or the signal aborts (a logout).
// - The replacement goes up with XMLHttpRequest, like core/uploads, because
//   fetch() can't report upload progress.

import type { QueryClient } from '@tanstack/react-query'
import type {
  ApiError,
  ImageJobResult,
  JobAccepted,
  JobLookup,
  JobProgress,
} from '../../../../../shared/library-api'
import { notifyUnauthorized } from '../../../lib/api'
import { unreadableFile, uploadError } from '../uploads/transport'
import { libraryApi } from './api'
import { jobPollMsOf } from './client'
import { isAbortError, LibraryError } from './errors'
import { libraryUrl } from './http'
import { invalidateFor } from './invalidate'
import { beginItemWrite } from './itemWrites'
import { sendMultipart } from './multipartSend'
import { applyJobItem } from './results'

/** Image jobs are polled every 1.5 s. */
export const JOB_POLL_MS = 1500
/** Polls that fail (the network, our server) back off up to this. */
const MAX_POLL_BACKOFF_MS = 10_000

export interface JobWaitOptions {
  signal?: AbortSignal
  onProgress?: (progress: JobProgress | null, state: string) => void
  /** Default JOB_POLL_MS, or the QueryClient's `jobPollMs`. */
  pollMs?: number
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function abortError(): DOMException {
  return new DOMException('Stopped', 'AbortError')
}

/**
 * Polls `jobs?ids=` until the job is final or unknown. A failed poll is
 * retried with a growing pause; only an abort ends the wait early.
 */
export async function waitForJob(
  jobId: string,
  options: JobWaitOptions = {},
): Promise<JobLookup> {
  const pollMs = options.pollMs ?? JOB_POLL_MS
  let pause = pollMs
  for (;;) {
    await sleep(pause, options.signal)
    let lookup: JobLookup | undefined
    try {
      ;({
        jobs: [lookup],
      } = await libraryApi.jobs([jobId], { signal: options.signal }))
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      pause = Math.min(pause * 2, MAX_POLL_BACKOFF_MS)
      continue
    }
    pause = pollMs
    // `dismissed` is for uploads only; an image job never answers it.
    if (
      !lookup ||
      lookup.state === 'not_found' ||
      lookup.state === 'dismissed'
    ) {
      return lookup ?? { id: jobId, state: 'not_found' }
    }
    if (lookup.state === 'succeeded' || lookup.state === 'failed') {
      return lookup
    }
    options.onProgress?.(lookup.progress, lookup.state)
  }
}

/** How an image job ended, for the UI. */
export type ImageJobOutcome =
  | { kind: 'succeeded'; result: ImageJobResult }
  /** The image changed elsewhere (`wpu_stale`). */
  | { kind: 'stale'; error: ApiError }
  /** It happened, but reading the item back failed: refetch, never retry. */
  | { kind: 'applied'; error: ApiError }
  /** The server forgot the job (a restart): it may or may not have happened. */
  | { kind: 'lost' }
  | { kind: 'failed'; error: ApiError }

function errorOutcome(error: ApiError): ImageJobOutcome {
  if (error.details?.applied === true) {
    return { kind: 'applied', error }
  }
  if (error.code === 'wpu_stale') {
    return { kind: 'stale', error }
  }
  return { kind: 'failed', error }
}

function asApiError(error: unknown): ApiError {
  if (error instanceof LibraryError) {
    const envelope: ApiError = { code: error.code, message: error.message }
    if (error.details !== undefined) {
      envelope.details = error.details
    }
    return envelope
  }
  return {
    code: 'internal_error',
    message: error instanceof Error ? error.message : String(error),
  }
}

export interface ImageJobOptions extends JobWaitOptions {
  queryClient: QueryClient
  itemId: number
  /** Sends the request that starts the job (202 + jobId). */
  start: (signal: AbortSignal | undefined) => Promise<JobAccepted>
}

/**
 * Runs one image job of one item to its end: records the write, starts the
 * job, polls it, and applies the item it returns (or refetches the item
 * when the job's outcome is uncertain). Rejects only on an abort.
 */
export async function runImageJob(
  options: ImageJobOptions,
): Promise<ImageJobOutcome> {
  const { queryClient, itemId } = options
  const end = beginItemWrite(queryClient, [itemId])
  let outcome: ImageJobOutcome
  try {
    const { jobId } = await options.start(options.signal)
    const job = await waitForJob(jobId, {
      ...options,
      pollMs: options.pollMs ?? jobPollMsOf(queryClient),
    })
    if (job.state === 'not_found' || job.state === 'dismissed') {
      outcome = { kind: 'lost' }
    } else if (job.state === 'succeeded' && 'itemId' in job && job.result) {
      outcome = { kind: 'succeeded', result: job.result }
    } else {
      outcome = errorOutcome(
        job.error ?? { code: 'internal_error', message: 'The job failed.' },
      )
    }
  } catch (error) {
    end()
    if (isAbortError(error)) {
      throw error
    }
    return errorOutcome(asApiError(error))
  }
  end()
  if (outcome.kind === 'succeeded') {
    applyJobItem(queryClient, outcome.result.item)
  }
  // The rows (dimensions, sorts) change with the item; an uncertain outcome
  // refetches the item itself too.
  void invalidateFor(queryClient, { kind: 'image', ids: [itemId] })
  return outcome
}

export interface RegenerateOutcome {
  /** ids that were regenerated, with their size counts */
  done: { id: number; sizesRegenerated: number }[]
  /** per-item failures other than "not a raster image" */
  failed: { id: number; error: ApiError }[]
  /** items of a type that has no sizes (an SVG's `wpu_unsupported_type`) */
  skipped: number[]
  /** the job or request that stopped the run (later chunks never ran) */
  error: ApiError | null
  /** the server forgot a job: its items' fate is unknown */
  lost: number[]
}

export interface RegenerateOptions {
  queryClient: QueryClient
  ids: readonly number[]
  signal?: AbortSignal
  /** Items finished of all of them (the job counts items, not sizes). */
  onProgress?: (done: number, total: number) => void
  /** Sends one chunk (≤ 1000 ids); bulk.ts's limit. */
  start?: (
    ids: number[],
    signal: AbortSignal | undefined,
  ) => Promise<JobAccepted>
  pollMs?: number
  chunkSize?: number
}

/**
 * Regenerates any number of items: one job per 1000 ids, one after
 * another, each recorded as a write of its items until it settles. Rejects
 * only on an abort; what was done stays done.
 */
export async function runRegenerate(
  options: RegenerateOptions,
): Promise<RegenerateOutcome> {
  const { queryClient, ids, signal } = options
  const chunkSize = options.chunkSize ?? 1000
  const start =
    options.start ??
    ((chunk: number[], abort: AbortSignal | undefined) =>
      libraryApi.regenerate({ ids: chunk }, { signal: abort }))
  const outcome: RegenerateOutcome = {
    done: [],
    failed: [],
    skipped: [],
    error: null,
    lost: [],
  }
  let finished = 0
  options.onProgress?.(0, ids.length)
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize)
    const end = beginItemWrite(queryClient, chunk)
    let job: JobLookup
    try {
      const accepted = await start(chunk, signal)
      job = await waitForJob(accepted.jobId, {
        signal,
        pollMs: options.pollMs ?? jobPollMsOf(queryClient),
        onProgress: (progress) => {
          if (progress) {
            options.onProgress?.(finished + progress.done, ids.length)
          }
        },
      })
    } catch (error) {
      end()
      if (isAbortError(error)) {
        throw error
      }
      outcome.error = asApiError(error)
      break
    }
    end()
    void invalidateFor(queryClient, { kind: 'image', ids: chunk })
    if (job.state === 'not_found') {
      outcome.lost.push(...chunk)
    } else if (job.state === 'failed') {
      outcome.error = job.error
      break
    } else {
      const result = 'itemIds' in job ? job.result : null
      for (const entry of result?.results ?? []) {
        if (entry.ok) {
          outcome.done.push({
            id: entry.id,
            sizesRegenerated: entry.sizesRegenerated,
          })
        } else if (entry.error.code === 'wpu_unsupported_type') {
          outcome.skipped.push(entry.id)
        } else {
          outcome.failed.push({ id: entry.id, error: entry.error })
        }
      }
    }
    finished += chunk.length
    options.onProgress?.(finished, ids.length)
  }
  return outcome
}

export interface ReplaceProgress {
  loaded: number
  total: number
}

/**
 * Sends a replacement file (`POST items/:id/replace`) with byte progress.
 * Resolves with the job once the file is on our server; rejects with a
 * LibraryError, or an AbortError.
 */
export function uploadReplacement(
  id: number,
  file: File,
  expectedModified: string,
  options: {
    signal?: AbortSignal
    onProgress?: (progress: ReplaceProgress) => void
  } = {},
): Promise<JobAccepted> {
  const { signal } = options
  if (signal?.aborted) {
    return Promise.reject(abortError())
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const onAbort = () => xhr.abort()
    const detach = () => signal?.removeEventListener('abort', onAbort)
    xhr.open('POST', libraryUrl(`items/${id}/replace`))
    xhr.responseType = 'text'
    xhr.setRequestHeader('Accept', 'application/json')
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
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        body = null
      }
      if (xhr.status === 202 || xhr.status === 200) {
        if (body && typeof (body as JobAccepted).jobId === 'string') {
          resolve(body as JobAccepted)
        } else {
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
          body as Partial<ApiError> | null,
          `The file wasn't replaced (HTTP ${xhr.status}).`,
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
    sendMultipart(
      xhr,
      [
        ['file', file],
        ['expectedModified', expectedModified],
      ],
      signal,
      (error) => {
        detach()
        reject(unreadableFile(error))
      },
    )
  })
}
