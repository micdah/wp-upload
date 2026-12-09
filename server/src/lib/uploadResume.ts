import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import axios from 'axios'
import { PLUGIN_NAMESPACE } from '../../../shared/plugin-api.ts'
import { wpAxios } from '../config/wpClient.ts'

// `POST /wp/v2/media` creates the attachment first and makes its sub-sizes
// afterwards. For big photos under parallel load that can outlast PHP's
// max_execution_time (30 s on many hosts): the request dies with a 500, or a
// proxy's 502 when PHP kills the process outright, and the attachment stays
// without its sub-sizes. Failing the upload then invited a retry that
// uploaded a duplicate (`photo-1.jpg`). Instead, like the block editor, we
// find exactly that attachment and finish it with
// `POST /wp/v2/media/<id>/post-process`, which resumes where the last call
// stopped. Shared by the legacy upload jobs (wpUpload.ts) and the media
// manager's (routes/library/upload.ts); a job keeps its concurrency slot
// throughout.
//
// Finding it (D92): WordPress's X-WP-Upload-Attachment-ID header, sent before
// the sub-sizes, so a PHP fatal keeps it; else the upload's token, which
// every create stores as meta right after the insert and the companion
// plugin looks up (`upload-token`). Looked up after any failed create, as
// even a 4xx can come after the insert. Nothing else: never a guess. While
// that lookup can't answer, or when the create was cancelled, the token is
// remembered, so a re-upload of the file asks again before uploading.

/** Sent by WordPress before it makes the sub-sizes, so even a fatal error carries it. */
export const ATTACHMENT_ID_HEADER = 'x-wp-upload-attachment-id'

/** What create and post-process answer (only what the callers read). */
export interface WpAttachment {
  id: number
  status?: string
  title?: { rendered?: string }
  source_url?: string
  mime_type?: string
}

/** The uploaded temp file, as multer describes it. */
export interface UploadedFile {
  path: string
  size: number
  originalname: string
}

/** Tunables; specs shorten the waits. */
export const resumePolicy = {
  /** post-process calls before giving up; each one makes progress */
  attempts: 8,
  /** waits before the 2nd, 3rd, … call (the last value repeats) */
  backoffMs: [2_000, 5_000, 10_000, 20_000, 30_000] as readonly number[],
  /** wall-clock limit for finishing one item while the job holds its slot */
  budgetMs: 10 * 60_000,
  /** token lookups before concluding nothing was created */
  lookupAttempts: 3,
  /** how long a failed upload's attachment waits for a retry of the same file */
  rememberMs: 24 * 60 * 60_000,
}

/**
 * The attachment exists but WordPress kept failing to finish its sub-sizes.
 * Shaped like a WpError; `attachmentId` lets a retry of the same file resume
 * it rather than upload again.
 */
export class UnfinishedUploadError extends Error {
  readonly status = 502
  readonly code = 'wp_upload_unfinished'
  readonly attachmentId: number

  constructor(attachmentId: number, cause: unknown) {
    super(
      `WordPress saved the file (media item ${attachmentId}) but kept failing to make its smaller sizes` +
        `${causeSuffix(cause)}. Retry the upload to finish it; it won’t upload the file again.`,
      { cause },
    )
    this.name = 'UnfinishedUploadError'
    this.attachmentId = attachmentId
  }
}

function causeSuffix(cause: unknown): string {
  if (!axios.isAxiosError(cause)) return ''
  if (cause.response) return ` (HTTP ${cause.response.status})`
  return cause.code ? ` (${cause.code})` : ''
}

/** How a failed create's attachment was found (logged; specs assert it). */
export type FoundBy = 'header' | 'token' | 'retry'

/** What the token lookup can say. */
type Lookup =
  | { kind: 'found'; id: number; status: string }
  | { kind: 'none' }
  /** WordPress kept failing (5xx, no answer): it may well have the item. */
  | { kind: 'unknown'; error: unknown }

/**
 * Creates a media item with `send` (the `POST /wp/v2/media`, which must
 * store `token` as `meta[_wpu_upload_token]`), finishing its sub-sizes
 * through post-process when WordPress dies after creating it. When an
 * earlier upload of this very file left an unfinished attachment, that one
 * is finished instead and nothing is sent (`onResume` fires first).
 *
 * Throws `send`'s own error when no attachment is known to exist, an
 * UnfinishedUploadError when post-process kept failing, or post-process's
 * own 4xx (e.g. a 401) unchanged. When WordPress answered the create with a
 * 4xx after all, the item is finished and `onWarning` says so.
 */
export async function createAttachment(
  file: UploadedFile,
  send: (token: string) => Promise<WpAttachment>,
  options: {
    signal?: AbortSignal
    onResume?: () => void
    onFound?: (how: FoundBy, id: number) => void
    onWarning?: (message: string) => void
  } = {},
): Promise<WpAttachment> {
  const { signal } = options
  const earlier = await resumeEarlier(file, signal, options)
  // Otherwise none, or deleted or trashed since: upload afresh.
  if (earlier !== null) return earlier

  const token = randomUUID()
  try {
    return await send(token)
  } catch (err) {
    if (signal?.aborted) {
      // WordPress may have created it all the same.
      await remember(file, { token })
      throw err
    }
    const found = await createdBy(err, token, file, signal)
    if (found === null) throw err
    const { id, how } = found
    options.onFound?.(how, id)
    console.warn(
      `WordPress failed (${describe(err)}) after creating media item ${id} from "${file.originalname}" (found by ${how}); finishing its sub-sizes.`,
    )
    const finished = await finish(id, file, signal)
    if (finished === 'gone') throw err
    const refused = refusal(err)
    if (refused !== null) options.onWarning?.(refused)
    return finished
  }
}

/**
 * The item a failed create made, by its header, else by its token. Null
 * when none is known (or it is in the Trash); remembers the token while
 * the lookup can't answer, or is cancelled.
 */
async function createdBy(
  err: unknown,
  token: string,
  file: UploadedFile,
  signal: AbortSignal | undefined,
): Promise<{ id: number; how: FoundBy } | null> {
  const fromHeader = attachmentIdOf(err)
  if (fromHeader !== null) return { id: fromHeader, how: 'header' }
  const found = await findByToken(token, signal).catch(
    async (aborted: unknown) => {
      await remember(file, { token })
      throw aborted
    },
  )
  if (found.kind === 'unknown') {
    await remember(file, { token })
    return null
  }
  if (found.kind === 'none' || found.status === 'trash') return null
  return { id: found.id, how: 'token' }
}

/**
 * The warning for an item finished after WordPress answered its create
 * with a 4xx: what failed after the insert (meta, REST fields, terms, a
 * hook) may be missing. Null after a 5xx or no answer, which post-process
 * repairs.
 */
function refusal(err: unknown): string | null {
  const status = statusOf(err)
  if (status === undefined || status < 400 || status >= 500) return null
  const data = axios.isAxiosError(err)
    ? (err.response?.data as { message?: unknown } | null | undefined)
    : undefined
  const message = typeof data?.message === 'string' ? `: ${data.message}` : ''
  return `WordPress saved the file but then refused part of the upload (HTTP ${status}${message}). Some of its details may be missing.`
}

/** The X-WP-Upload-Attachment-ID of a failed create, if WordPress got that far. */
export function attachmentIdOf(err: unknown): number | null {
  if (!axios.isAxiosError(err) || !err.response) return null
  const headers = (err.response.headers ?? {}) as Record<string, unknown>
  const key = Object.keys(headers).find(
    (name) => name.toLowerCase() === ATTACHMENT_ID_HEADER,
  )
  const raw = key === undefined ? undefined : headers[key]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const id = Number(String(value).trim())
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/** A 5xx, or no answer at all (reset, timeout): WordPress may have died mid-way. */
function diedUpstream(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false
  return !err.response || err.response.status >= 500
}

function statusOf(err: unknown): number | undefined {
  return axios.isAxiosError(err) ? err.response?.status : undefined
}

function describe(err: unknown): string {
  if (!axios.isAxiosError(err)) return String(err)
  return err.response
    ? `HTTP ${err.response.status}`
    : (err.code ?? err.message)
}

/**
 * The item a create with this token made, through the plugin's
 * `GET /media/by-upload-token/{token}`. 'none' for any 4xx (404, a 409
 * conflict, 403) or an odd answer; 'unknown' while WordPress keeps failing.
 * Throws when aborted.
 */
async function findByToken(
  token: string,
  signal: AbortSignal | undefined,
): Promise<Lookup> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < resumePolicy.lookupAttempts; attempt++) {
    if (attempt > 0) await wait(backoff(attempt), undefined, { signal })
    try {
      const { data } = await wpAxios.request<unknown>({
        method: 'GET',
        url: `/wp-json/${PLUGIN_NAMESPACE}/media/by-upload-token/${token}`,
        timeout: 30_000,
        maxRedirects: 0,
        signal,
      })
      const match = data as { id?: unknown; status?: unknown } | null
      if (typeof match?.id !== 'number') return { kind: 'none' }
      return { kind: 'found', id: match.id, status: String(match.status) }
    } catch (err) {
      if (signal?.aborted) throw err
      if (!diedUpstream(err)) return { kind: 'none' }
      lastError = err
    }
  }
  return { kind: 'unknown', error: lastError }
}

/**
 * Whether a remembered attachment can still be finished: not when it is
 * deleted (404, 410) or in the Trash, as core would redo its sub-sizes
 * there. Any other answer leaves it to post-process.
 */
async function stillThere(
  id: number,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  try {
    const { data } = await wpAxios.request<unknown>({
      method: 'GET',
      url: `/wp-json/wp/v2/media/${id}`,
      params: { context: 'edit', _fields: 'id,status' },
      timeout: 30_000,
      maxRedirects: 0,
      signal,
    })
    return (data as { status?: unknown } | null)?.status !== 'trash'
  } catch (err) {
    if (signal?.aborted) throw err
    const status = statusOf(err)
    return status !== 404 && status !== 410
  }
}

// ---------------------------------------------------------------------------
// post-process
// ---------------------------------------------------------------------------

/**
 * Calls post-process until it answers 200, backing off between calls and
 * within resumePolicy.budgetMs; each call continues where the last one died.
 * Remembers the attachment for a retry when it stops short (also when the
 * job is cancelled), forgets it once finished. 'gone' when the attachment
 * no longer exists or is in the Trash.
 */
async function finish(
  id: number,
  file: UploadedFile,
  signal: AbortSignal | undefined,
): Promise<WpAttachment | 'gone'> {
  const deadline = Date.now() + resumePolicy.budgetMs
  let lastError: unknown = null
  try {
    for (let attempt = 0; attempt < resumePolicy.attempts; attempt++) {
      if (attempt > 0) {
        const pause = backoff(attempt)
        if (Date.now() + pause >= deadline) break
        await wait(pause, undefined, { signal })
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) break
      try {
        const finished = await postProcess(id, signal, remaining)
        forget(id)
        return finished.status === 'trash' ? 'gone' : finished
      } catch (err) {
        if (signal?.aborted) throw err
        const status = statusOf(err)
        if (status === 404 || status === 410) {
          forget(id)
          return 'gone'
        }
        lastError = err
        if (status !== undefined && status < 500) {
          // e.g. 401/403: the caller maps it as any other WordPress answer.
          await remember(file, { attachmentId: id })
          throw err
        }
        if (!diedUpstream(err)) break
        console.warn(
          `post-process of media item ${id} failed (${describe(err)}), attempt ${attempt + 1} of ${resumePolicy.attempts}.`,
        )
      }
    }
  } catch (err) {
    if (signal?.aborted) await remember(file, { attachmentId: id })
    throw err
  }
  await remember(file, { attachmentId: id })
  throw new UnfinishedUploadError(id, lastError)
}

function backoff(attempt: number): number {
  const waits = resumePolicy.backoffMs
  return waits[Math.min(attempt - 1, waits.length - 1)] ?? 0
}

async function postProcess(
  id: number,
  signal: AbortSignal | undefined,
  budgetMs: number,
): Promise<WpAttachment> {
  const budget = AbortSignal.timeout(budgetMs)
  // WP_REQUEST_TIMEOUT_MS (wpAxios' idle timeout) applies too: this is
  // sub-size work.
  const { data } = await wpAxios.request<unknown>({
    method: 'POST',
    url: `/wp-json/wp/v2/media/${id}/post-process`,
    data: { action: 'create-image-subsizes' },
    headers: { 'Content-Type': 'application/json' },
    maxRedirects: 0,
    signal: signal ? AbortSignal.any([signal, budget]) : budget,
  })
  if (!isAttachment(data)) {
    throw new Error(
      `WordPress answered post-process of media item ${id} unexpectedly.`,
    )
  }
  return data
}

function isAttachment(data: unknown): data is WpAttachment {
  return (
    typeof data === 'object' &&
    data !== null &&
    typeof (data as { id?: unknown }).id === 'number'
  )
}

// ---------------------------------------------------------------------------
// Unfinished attachments, for a retry of the same file
// ---------------------------------------------------------------------------

// A retry is a new upload of the same file (both clients just send it
// again), so the file's name, size and SHA-256 find the attachment its
// failed upload left behind, or the token of an upload whose item no lookup
// could confirm. In memory: a restart forgets them, as it forgets the jobs.

/** The attachment a failed upload left, or its token while that is unknown. */
type Target = { attachmentId: number } | { token: string }

type Remembered = Target & {
  name: string
  size: number
  sha256: string
  expiresAt: number
}

const MAX_REMEMBERED = 500
let remembered: Remembered[] = []

function sameShape(file: UploadedFile): Remembered[] {
  const now = Date.now()
  remembered = remembered.filter((entry) => entry.expiresAt > now)
  return remembered.filter(
    (entry) => entry.name === file.originalname && entry.size === file.size,
  )
}

async function rememberedEntry(file: UploadedFile): Promise<Remembered | null> {
  const candidates = sameShape(file)
  // Only hashed when a failed upload of this name and size is on record.
  if (candidates.length === 0) return null
  const sha256 = await hashFile(file.path).catch(() => null)
  if (sha256 === null) return null
  return candidates.find((candidate) => candidate.sha256 === sha256) ?? null
}

/**
 * Finishes what an earlier failed upload of this very file left: its
 * attachment, or the one its token now resolves to. Null when there is
 * none, or it was deleted or trashed since (upload afresh). Throws while
 * WordPress still can't say whether a remembered token made an item.
 */
async function resumeEarlier(
  file: UploadedFile,
  signal: AbortSignal | undefined,
  options: {
    onResume?: () => void
    onFound?: (how: FoundBy, id: number) => void
  },
): Promise<WpAttachment | null> {
  const entry = await rememberedEntry(file)
  if (entry === null) return null
  let id: number
  if ('token' in entry) {
    const found = await findByToken(entry.token, signal)
    if (found.kind === 'unknown') throw found.error
    remembered = remembered.filter((other) => other !== entry)
    if (found.kind === 'none' || found.status === 'trash') return null
    id = found.id
  } else {
    id = entry.attachmentId
    if (!(await stillThere(id, signal))) {
      forget(id)
      return null
    }
  }
  options.onResume?.()
  options.onFound?.('retry', id)
  const finished = await finish(id, file, signal)
  return finished === 'gone' ? null : finished
}

async function remember(file: UploadedFile, target: Target) {
  const sha256 = await hashFile(file.path).catch(() => null)
  if (sha256 === null) return
  remembered = remembered.filter(
    (entry) =>
      !(
        'attachmentId' in target &&
        'attachmentId' in entry &&
        entry.attachmentId === target.attachmentId
      ) &&
      !(
        entry.name === file.originalname &&
        entry.size === file.size &&
        entry.sha256 === sha256
      ),
  )
  remembered.push({
    ...target,
    name: file.originalname,
    size: file.size,
    sha256,
    expiresAt: Date.now() + resumePolicy.rememberMs,
  })
  if (remembered.length > MAX_REMEMBERED) remembered.shift()
}

function forget(attachmentId: number): void {
  remembered = remembered.filter(
    (entry) =>
      !('attachmentId' in entry) || entry.attachmentId !== attachmentId,
  )
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    fs.createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/** Forgets every remembered attachment (tests). */
export function resetUploadResumeForTests(): void {
  remembered = []
}
