import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { IncomingMessage } from 'node:http'
import os from 'node:os'
import { Readable } from 'node:stream'
import multer from 'multer'
import {
  type ApiError,
  type ImageJob,
  type ImageJobResult,
  type ItemView,
  type Job,
  type JobKind,
  type JobLookup,
  type JobProgress,
  LIMITS,
  type LibraryItemFull,
  type LibraryItemTile,
  type RegenerateJobResult,
  type UploadJob,
  type UploadJobResult,
} from '../../../../shared/library-api.ts'
import type { z } from '../../../../shared/schemas/primitives.ts'
import { env } from '../../config/env.ts'
import { type AppContext, refusal } from '../router.ts'
import { acquireSlot, releaseSlot } from './concurrency.ts'
import { LibraryError, toLibraryError } from './errors.ts'
import { multipartFilename } from './fileNames.ts'
import { hydrateItems } from './normalise/items.ts'
import type { MultipartBody } from './pluginClient.ts'

// The job registry of /api/library/*: uploads and the
// long image operations run as in-memory background jobs that the client
// polls with `jobs` and `upload/jobs`, and the upload jobs can also be
// listed, so any tab finds them again (ADR 0006). A job waits in `queued` for a slot of
// the server's WordPress concurrency budget (acquireSlot/releaseSlot in
// concurrency.ts). Most jobs hold that slot until they finish; a long job of
// many small steps (regenerate) takes it per step instead, so uploads
// interleave. Finished jobs stay readable for
// LIMITS.finishedJobTtlMs; a restart forgets every job.
//
// Also here: the streamed multipart bodies the upload and replace jobs send.

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/** What a running job may do while it talks to WordPress. */
export interface JobContext {
  /** aborted when an upload job is cancelled */
  signal: AbortSignal
  /** reports progress (bytes for uploads, items for regenerate) */
  setProgress(progress: JobProgress): void
  /** an upload has sent every byte and WordPress is making sub-sizes */
  setProcessing(): void
  /**
   * Runs one unit of work (one WordPress call) while holding a slot of the
   * concurrency budget. In a `slots: 'per-step'` job, each step waits for a
   * slot and releases it when done, also when it throws, so whatever queued
   * for a slot meanwhile (acquireSlot is first come, first served) runs
   * before the job's next step. In any other job it just runs `work`: the job
   * already holds its slot.
   */
  step<T>(work: () => Promise<T>): Promise<T>
}

type ImageKind = ImageJob['kind']

/**
 * How a job uses the concurrency budget: one slot from start to finish
 * (`per-job`, the default), or one slot per `context.step` and none in
 * between (`per-step`). A `per-step` job is `queued` until its first step
 * gets a slot, then `running` until it finishes, also while it waits for the
 * next step's slot.
 */
export type SlotUse = 'per-job' | 'per-step'

/** What an upload job records about its file, as `upload/jobs` lists it. */
export type UploadFacts = Pick<
  UploadJob,
  'filename' | 'folder' | 'size' | 'mime' | 'width' | 'height' | 'batch'
>

/** What to run, by job kind. `run` resolves with the job's `result`. */
export type JobSpec = { slots?: SlotUse } & (
  | ({
      kind: 'upload'
      run: (context: JobContext) => Promise<UploadJobResult>
    } & UploadFacts)
  | {
      kind: ImageKind
      itemId: number
      run: (context: JobContext) => Promise<ImageJobResult>
    }
  | {
      kind: 'regenerate'
      itemIds: number[]
      run: (context: JobContext) => Promise<RegenerateJobResult>
    }
)

interface JobRecord {
  /** the public view, updated in place */
  job: Job
  controller: AbortController
  /** releases what the job holds (a temp file); idempotent, may be null */
  cleanup: (() => void) | null
  /** an upload a user removed: unlisted, and looked up as `dismissed` */
  dismissed: boolean
}

const jobs = new Map<string, JobRecord>()
const running = new Set<Promise<void>>()

// The uploads revision: changes whenever the upload list gains or loses a
// job. The boot id makes a restart a change too.
const bootId = randomUUID()
let uploadListChanges = 0

/** ISO 8601 UTC with whole seconds. */
export function isoNow(): string {
  return `${new Date().toISOString().slice(0, 19)}Z`
}

function newJob(spec: JobSpec, id: string): Job {
  const now = isoNow()
  const base = {
    id,
    state: 'queued' as const,
    createdAt: now,
    updatedAt: now,
    progress: null,
    error: null,
    result: null,
  }
  switch (spec.kind) {
    case 'upload': {
      const { kind, run, slots, ...facts } = spec
      return { ...base, kind, ...facts }
    }
    case 'regenerate':
      return { ...base, kind: 'regenerate', itemIds: spec.itemIds }
    default:
      return { ...base, kind: spec.kind, itemId: spec.itemId }
  }
}

/**
 * Registers a job and starts it in the background. Returns its id at once;
 * the job waits for a concurrency slot, then runs `spec.run` (a `per-step`
 * job calls `spec.run` at once and waits for a slot in each step). `cleanup`
 * runs once the job settles (or is cancelled while queued).
 */
export function startJob(
  spec: JobSpec,
  cleanup: (() => void) | null = null,
): string {
  const id = randomUUID()
  const record: JobRecord = {
    job: newJob(spec, id),
    controller: new AbortController(),
    cleanup,
    dismissed: false,
  }
  jobs.set(id, record)
  if (spec.kind === 'upload') uploadListChanges++
  const run = runJob(
    record,
    spec.run as (c: JobContext) => Promise<unknown>,
    spec.slots ?? 'per-job',
  )
  running.add(run)
  void run.finally(() => running.delete(run))
  return id
}

function touch(record: JobRecord): void {
  record.job.updatedAt = isoNow()
}

function markRunning(record: JobRecord): void {
  record.job.state = 'running'
  touch(record)
}

async function runJob(
  record: JobRecord,
  run: (context: JobContext) => Promise<unknown>,
  slots: SlotUse,
): Promise<void> {
  const { signal } = record.controller
  const holdsSlot = slots === 'per-job'
  if (holdsSlot) await acquireSlot()
  try {
    if (holdsSlot) {
      // Cancelled while it waited for a slot: never start.
      if (signal.aborted) return
      markRunning(record)
    }
    const result = await run({
      signal,
      setProgress(progress) {
        record.job.progress = progress
        touch(record)
      },
      setProcessing() {
        record.job.state = 'processing'
        touch(record)
      },
      step: holdsSlot ? (work) => work() : (work) => runStep(record, work),
    })
    ;(record.job as { result: unknown }).result = result
    record.job.state = 'succeeded'
  } catch (err) {
    record.job.state = 'failed'
    // A cancelled upload is dismissed: nothing to report or log.
    record.job.error = signal.aborted ? toLibraryError(err).body : jobError(err)
  } finally {
    touch(record)
    if (holdsSlot) releaseSlot()
    runCleanup(record)
    forgetLater(record)
  }
}

/**
 * One step of a `per-step` job: waits for a slot (behind everything already
 * waiting), runs `work` and releases the slot again, whatever happens. The
 * first step moves the job from `queued` to `running`, where it stays.
 */
async function runStep<T>(
  record: JobRecord,
  work: () => Promise<T>,
): Promise<T> {
  await acquireSlot()
  try {
    // Cancelled while it waited for this slot: don't start the step.
    record.controller.signal.throwIfAborted()
    if (record.job.state === 'queued') markRunning(record)
    return await work()
  } finally {
    releaseSlot()
  }
}

/** A failed job's `error`: the request error the browser would have got. */
function jobError(err: unknown): ApiError {
  const mapped = toLibraryError(err)
  if (mapped.body.code === 'internal_error') console.error(err)
  return mapped.body
}

function runCleanup(record: JobRecord): void {
  const cleanup = record.cleanup
  record.cleanup = null
  cleanup?.()
}

function forgetLater(record: JobRecord): void {
  setTimeout(() => {
    if (jobs.get(record.job.id) !== record) return
    jobs.delete(record.job.id)
    if (record.job.kind === 'upload' && !record.dismissed) uploadListChanges++
  }, LIMITS.finishedJobTtlMs).unref()
}

/**
 * A job by id as `jobs` and `upload/jobs` return it: `not_found` for an
 * unknown or expired id, or a job whose kind isn't in `kinds`; `dismissed`
 * for an upload a user removed.
 */
export function lookupJob(id: string, kinds?: readonly JobKind[]): JobLookup {
  const record = jobs.get(id)
  if (!record || (kinds && !kinds.includes(record.job.kind))) {
    return { id, state: 'not_found' }
  }
  if (record.dismissed) return { id, state: 'dismissed' }
  // A copy, so later updates never change an answer being serialised.
  return structuredClone(record.job)
}

/** The upload jobs a user hasn't removed, in the order they started. */
export function listUploadJobs(): UploadJob[] {
  const list: UploadJob[] = []
  for (const record of jobs.values()) {
    if (record.job.kind === 'upload' && !record.dismissed) {
      list.push(structuredClone(record.job))
    }
  }
  return list
}

/**
 * Changes whenever `listUploadJobs()` gains or loses a job, and with every
 * restart; null while the list is empty.
 */
export function uploadsRevision(): string | null {
  for (const record of jobs.values()) {
    if (record.job.kind === 'upload' && !record.dismissed) {
      return `${bootId}:${uploadListChanges}`
    }
  }
  return null
}

/**
 * Removes an upload job from the list: a queued one never starts, a running
 * one is aborted (WordPress may already have created the item), a finished
 * one stays as it is. Until it would have expired, lookups answer
 * `dismissed`, so other tabs polling it drop it too. False for an unknown or
 * non-upload job.
 */
export function dismissUploadJob(id: string): boolean {
  const record = jobs.get(id)
  if (record?.job.kind !== 'upload') return false
  if (record.dismissed) return true
  record.dismissed = true
  uploadListChanges++
  const { state } = record.job
  if (state === 'succeeded' || state === 'failed') return true
  record.controller.abort()
  // A queued job may wait minutes for a slot: free its temp file now.
  if (state === 'queued') runCleanup(record)
  return true
}

/** Resolves once every job started so far has settled (tests). */
export async function jobsSettled(): Promise<void> {
  while (running.size > 0) await Promise.allSettled([...running])
}

/** Forgets every job (tests). */
export function resetJobsForTests(): void {
  jobs.clear()
  uploadListChanges = 0
}

// ---------------------------------------------------------------------------
// Reading the item back
// ---------------------------------------------------------------------------

/**
 * Hydrates an item a job has just changed (or created), bypassing the
 * cache. When that read fails, WordPress has nevertheless done the work, so
 * the error says so with `details.applied: true` and `details.itemId`: the
 * client then refetches the item instead of retrying the operation (which,
 * for an upload, would create a duplicate).
 */
export async function readBack(
  id: number,
  view: 'tile',
): Promise<LibraryItemTile>
export async function readBack(
  id: number,
  view: 'full',
): Promise<LibraryItemFull>
export async function readBack(
  id: number,
  view: ItemView,
): Promise<LibraryItemTile | LibraryItemFull> {
  try {
    const { items } = await hydrateItems([id], view)
    const item = items[0]
    if (!item) {
      throw new LibraryError(
        404,
        'not_found',
        `Media item ${id} could not be read back from WordPress.`,
      )
    }
    return item
  } catch (err) {
    const { status, body } = toLibraryError(err)
    throw new LibraryError(status, body.code, body.message, {
      ...body.details,
      itemId: id,
      applied: true,
    })
  }
}

// ---------------------------------------------------------------------------
// Temp files
// ---------------------------------------------------------------------------

/** A file received by multer, as the multipart builder needs it. */
export interface TempFile {
  path: string
  size: number
  originalname: string
  mimetype: string
}

/** What multer adds to Node's request. */
interface ReceivedRequest extends IncomingMessage {
  file?: TempFile
  body?: Record<string, unknown>
}

/**
 * Receives a multipart body: its `file` part into a temp file, and its text
 * fields, validated with `schema`. multer reads Node's own request, so the
 * file streams to disk and never sits in memory: UTF-8 file names kept, at most
 * MAX_FILE_SIZE_MB (413 `file_too_large` from the error handler). Built per
 * request, so the limit is read when it applies.
 *
 * A body the multipart parser can't read (busboy's "Malformed part header",
 * "Unexpected end of form", …) is the client's fault: 400 `upload_error`,
 * not a 500.
 */
export async function receiveFile<T extends z.ZodType>(
  c: AppContext,
  schema: T,
): Promise<{ file: TempFile; fields: z.output<T> }> {
  const request: ReceivedRequest = c.env.incoming
  await runMulter(request, c.env.outgoing)
  const { file } = request
  if (!file) {
    throw new LibraryError(400, 'upload_error', 'No file was provided.')
  }
  const fields = schema.safeParse(request.body ?? {})
  if (!fields.success) {
    removeTempFile(file.path)
    throw refusal(fields.error, request.body)
  }
  return { file, fields: fields.data }
}

function runMulter(
  request: IncomingMessage,
  response: AppContext['env']['outgoing'],
): Promise<void> {
  const receive = multer({
    dest: os.tmpdir(),
    limits: { fileSize: env.maxFileSizeMb * 1024 * 1024, fields: 10 },
    // Browsers send file names as raw UTF-8; multer would decode them as
    // latin1 by default, mangling any non-ASCII name.
    defParamCharset: 'utf8',
  }).single('file')
  return new Promise((resolve, reject) => {
    // multer is typed for Express, but uses only what Node's request has.
    receive(request as never, response as never, (err?: unknown) => {
      if (!err) resolve()
      else reject(err instanceof multer.MulterError ? err : unreadable(err))
    })
  })
}

function unreadable(err: unknown): LibraryError {
  const reason = err instanceof Error ? err.message : String(err)
  return new LibraryError(
    400,
    'upload_error',
    `The upload could not be read (${reason}).`,
  )
}

/** Removes a multer temp file, logging (never throwing) on failure. */
export function removeTempFile(filePath: string): void {
  fs.unlink(filePath, (err) => {
    if (err && err.code !== 'ENOENT') {
      console.error(`Failed to remove temp upload file ${filePath}:`, err)
    }
  })
}

// ---------------------------------------------------------------------------
// Streamed multipart bodies
// ---------------------------------------------------------------------------

/**
 * A `multipart/form-data` body with some text fields and one file part
 * named `file`, streamed from the temp file (never buffered whole), with an
 * exact Content-Length (chunked bodies don't work on every PHP host).
 *
 * `onProgress` gets the file bytes read so far; `onSent` fires once the
 * whole body has been handed to the connection.
 *
 * Multipart rather than a raw body: PHP spools a multipart file to disk but
 * reads a raw body whole into memory, and a part header carries a UTF-8 file
 * name intact (multipartFilename in fileNames.ts), which WordPress also uses,
 * minus its extension, as the default title. Field names and values must
 * not contain CR, LF or `"`: callers pass only validated values.
 */
export function multipartFileBody(
  file: TempFile,
  fields: Record<string, string> = {},
  hooks: {
    onProgress?: (sent: number, total: number) => void
    onSent?: () => void
  } = {},
): MultipartBody & { body: Readable } {
  const boundary = `----wp-upload-${randomUUID().replaceAll('-', '')}`
  const fieldParts = Object.entries(fields)
    .map(
      ([name, value]) =>
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${name}"\r\n` +
        '\r\n' +
        `${value}\r\n`,
    )
    .join('')
  const partType = (file.mimetype || 'application/octet-stream').replace(
    /[\r\n]/g,
    '',
  )
  const head = Buffer.from(
    fieldParts +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${multipartFilename(file.originalname)}"\r\n` +
      `Content-Type: ${partType}\r\n` +
      '\r\n',
    'utf8',
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')

  async function* parts(): AsyncGenerator<Buffer> {
    yield head
    let sent = 0
    hooks.onProgress?.(0, file.size)
    for await (const chunk of fs.createReadStream(file.path)) {
      sent += (chunk as Buffer).length
      hooks.onProgress?.(sent, file.size)
      yield chunk as Buffer
    }
    yield tail
  }

  const body = Readable.from(parts())
  if (hooks.onSent) body.once('end', hooks.onSent)
  return {
    body,
    contentType: `multipart/form-data; boundary=${boundary}`,
    contentLength: head.length + file.size + tail.length,
  }
}
