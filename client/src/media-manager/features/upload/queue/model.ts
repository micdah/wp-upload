// The upload queue's data and its pure rules, carried over from the earlier
// upload page (whose pipeline was proven in production) and adapted to the
// media manager's job states, rejections from bootstrap limits and held
// duplicates.

import type { MediaKind } from '../../../../../../shared/constants'
import type {
  DuplicateMatch,
  UploadJobResult,
} from '../../../../../../shared/schemas'

/** Kept from the earlier upload page, so an existing setting carries over. */
export const CONCURRENCY_KEY = 'wp-upload.concurrency'
export const DEFAULT_CONCURRENCY = 3
/** The range when the server's limit isn't known. */
export const FALLBACK_MAX_CONCURRENCY = 6

// Browsers allow ~6 concurrent HTTP/1.1 connections per origin. Transfers and
// duplicate checks share a budget below that, so one stays free for job
// polls and the app's own requests. This only limits the browser -> server
// leg: once the server has a file, its WordPress upload runs as a
// server-side job that no longer holds a connection, so the parallel-uploads
// setting can exceed this (#37).
export const MAX_PARALLEL_CONNECTIONS = 5

/**
 * Duplicate checks in flight at once, within MAX_PARALLEL_CONNECTIONS. There
 * is no batch form, so a large drop costs one request per file; this cap
 * leaves transfers part of the budget while a drop is being checked.
 */
export const MAX_PARALLEL_CHECKS = 3

export const JOB_POLL_INTERVAL_MS = 1000
export const JOB_POLL_TIMEOUT_MS = 10_000

/** When the processing row says busy sites can take a few minutes. */
export const STILL_PROCESSING_AFTER_MS = 8000

export const JOB_LOST_CODE = 'job_lost'
export const JOB_LOST_MESSAGE =
  'The server lost track of this upload (it may have restarted). Check WordPress before retrying.'

/** The code the server's 401 carries (the session cookie is gone). */
export const SESSION_EXPIRED_CODE = 'unauthorized'
export const SESSION_EXPIRED_MESSAGE =
  'Your session expired. Log in again, then retry.'

/**
 * - `rejected`: refused before it was sent (type, size, or the server's 413
 *   and 415): no tile, no Retry.
 * - `checking`: its duplicate check is on the way.
 * - `duplicate`: held, a likely duplicate waiting for Upload anyway or Skip.
 * - `queued`: waiting for a slot in this browser.
 * - `uploading`: bytes on the way to our server.
 * - `waiting`: on our server, waiting for a slot there (job `queued`).
 * - `processing`: going to WordPress, which generates the sub-sizes (job
 *   `running` or `processing`).
 * - `skipped`: a duplicate the user skipped.
 */
export type UploadStatus =
  | 'rejected'
  | 'checking'
  | 'duplicate'
  | 'queued'
  | 'uploading'
  | 'waiting'
  | 'processing'
  | 'success'
  | 'error'
  | 'skipped'

export interface UploadFailure {
  code: string
  message: string
}

/**
 * - `here`: added in this page.
 * - `before`: a server job that started before this page opened (a reload).
 * - `elsewhere`: a server job another tab or device started meanwhile.
 */
export type UploadOrigin = 'here' | 'before' | 'elsewhere'

export interface UploadEntry {
  /** Also the tile upload state's and the pending row's key. */
  key: string
  /** Files added together share a batch; later batches have higher numbers. */
  batch: number
  /** The batch id sent with each file, so other tabs can group them. */
  serverBatch: string | null
  origin: UploadOrigin
  /** When the batch started (ms): a drop here, or another page's server job. */
  startedAt: number | null
  /** Null for a server job this page didn't start: it can't be sent again. */
  file: File | null
  name: string
  size: number
  kind: MediaKind
  /**
   * The FileBird folder (0 = Uncategorized), taken when the files were
   * added, not the live selection: changing folders only affects later
   * drops (#38).
   */
  folder: number
  status: UploadStatus
  /** The transfer's progress, 0–1. */
  progress: number
  error: UploadFailure | null
  /** Retry can help: false for rejections. */
  retryable: boolean
  jobId: string | null
  /** When processing began (the queue's clock), for "Still processing…". */
  processingSince: number | null
  /** A likely duplicate's matches (at most 5). */
  matches: readonly DuplicateMatch[]
  /** The created item once WordPress has it. */
  itemId: number | null
  result: UploadJobResult | null
  /** The local picture's object URL (the app's; the queue only carries it). */
  previewUrl: string | null
  /** The image's pixel size when known, for the pending tile. */
  width: number | null
  height: number | null
}

export function isActive(status: UploadStatus): boolean {
  return (
    status === 'checking' ||
    status === 'queued' ||
    status === 'uploading' ||
    status === 'waiting' ||
    status === 'processing'
  )
}

/** Shown as a pending tile: everything WordPress doesn't have yet. */
export function hasTile(status: UploadStatus): boolean {
  return isActive(status) || status === 'duplicate' || status === 'error'
}

export interface UploadStats {
  /** Not counting rejections. */
  files: number
  checking: number
  duplicate: number
  queued: number
  uploading: number
  waiting: number
  processing: number
  uploaded: number
  skipped: number
  failed: number
  rejected: number
  bytes: number
}

export function computeUploadStats(
  entries: readonly UploadEntry[],
): UploadStats {
  const stats: UploadStats = {
    files: 0,
    checking: 0,
    duplicate: 0,
    queued: 0,
    uploading: 0,
    waiting: 0,
    processing: 0,
    uploaded: 0,
    skipped: 0,
    failed: 0,
    rejected: 0,
    bytes: 0,
  }
  for (const entry of entries) {
    switch (entry.status) {
      case 'rejected':
        stats.rejected += 1
        continue
      case 'checking':
        stats.checking += 1
        break
      case 'duplicate':
        stats.duplicate += 1
        break
      case 'queued':
        stats.queued += 1
        break
      case 'uploading':
        stats.uploading += 1
        break
      case 'waiting':
        stats.waiting += 1
        break
      case 'processing':
        stats.processing += 1
        break
      case 'success':
        stats.uploaded += 1
        break
      case 'skipped':
        stats.skipped += 1
        break
      case 'error':
        stats.failed += 1
        break
      default: {
        // A new status must land in a bucket above, or it silently drops
        // out of every count (how 'duplicate' first slipped through, #28).
        const exhaustive: never = entry.status
        throw new Error(`Unhandled upload status: ${exhaustive}`)
      }
    }
    stats.files += 1
    stats.bytes += entry.size
  }
  return stats
}

/** Files only this browser has: a reload or a closed page loses them. */
export function sendingCount(entries: readonly UploadEntry[]): number {
  let count = 0
  for (const entry of entries) {
    if (
      entry.status === 'checking' ||
      entry.status === 'duplicate' ||
      entry.status === 'queued' ||
      entry.status === 'uploading'
    ) {
      count += 1
    }
  }
  return count
}

/** The tray's line on whether the page may be closed; null when nothing runs. */
export function trayNote(
  entries: readonly UploadEntry[],
): { tone: 'busy' | 'ok'; text: string } | null {
  const sending = sendingCount(entries)
  if (sending > 0) {
    return {
      tone: 'busy',
      text:
        sending === 1
          ? '1 file is still being sent from this browser. Keep this page open until it reaches the server.'
          : `${sending} files are still being sent from this browser. Keep this page open until they reach the server.`,
    }
  }
  const running = entries.filter(
    (entry) => entry.status === 'waiting' || entry.status === 'processing',
  )
  if (running.length === 0) return null
  const counted = entries.filter(
    (entry) =>
      entry.status === 'waiting' ||
      entry.status === 'processing' ||
      entry.status === 'success',
  )
  if (counted.every((entry) => entry.origin !== 'here')) {
    return {
      tone: 'ok',
      text: 'These uploads run on the server. You can close this page, and they finish without it.',
    }
  }
  return {
    tone: 'ok',
    text:
      counted.length === 1
        ? 'The file is on the server. You can close this page, and it finishes uploading without it.'
        : `All ${counted.length} files are on the server. You can close this page, and they finish uploading without it.`,
  }
}

/**
 * Where and when a batch started: "Started before this page opened · 14:02",
 * "Started in another window or device · 14:31" or "Started on this page ·
 * 14:35". The tray labels batches only while one came from another page.
 */
export function batchLabel(entry: UploadEntry): string | null {
  if (entry.startedAt === null) return null
  const time = new Date(entry.startedAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
  switch (entry.origin) {
    case 'before':
      return `Started before this page opened · ${time}`
    case 'elsewhere':
      return `Started in another window or device · ${time}`
    case 'here':
      return `Started on this page · ${time}`
  }
}

export type TrayTone = 'busy' | 'ok' | 'error' | 'ask'

/** The tray header: "Uploading 3 of 5" → "Processing 2 of 5" → "Done · 5 uploaded". */
export function trayHeading(stats: UploadStats): {
  title: string
  tone: TrayTone
} {
  const { files, uploaded, duplicate, processing, waiting } = stats
  const failed = stats.failed + stats.rejected
  const toSend = stats.checking + stats.queued + stats.uploading
  if (toSend > 0) {
    // The next file whose bytes are still on the way.
    const sent = files - toSend - stats.failed - duplicate - stats.skipped
    return {
      title: `Uploading ${Math.min(files, sent + 1)} of ${files}`,
      tone: 'busy',
    }
  }
  if (processing + waiting > 0) {
    return {
      title: `Processing ${processing + waiting} of ${files}`,
      tone: 'busy',
    }
  }
  if (duplicate > 0) {
    return { title: `${duplicate} waiting for you`, tone: 'ask' }
  }
  if (failed > 0) {
    return {
      title:
        uploaded > 0
          ? `${uploaded} uploaded · ${failed} failed`
          : `${failed} ${failed === 1 ? 'upload' : 'uploads'} failed`,
      tone: 'error',
    }
  }
  return { title: `Done · ${uploaded} uploaded`, tone: 'ok' }
}

/** Everything is settled and nothing needs the user: the tray may hide. */
export function allSucceeded(stats: UploadStats): boolean {
  return (
    stats.files > 0 &&
    stats.rejected === 0 &&
    stats.uploaded + stats.skipped === stats.files
  )
}

/** Nothing is still on its way (failures and held duplicates may remain). */
export function settled(stats: UploadStats): boolean {
  return (
    stats.checking +
      stats.queued +
      stats.uploading +
      stats.waiting +
      stats.processing ===
    0
  )
}

/** The overall progress hairline, 0–1: transfers count 90 %, processing the rest. */
export function overallProgress(entries: readonly UploadEntry[]): number {
  let sum = 0
  let count = 0
  for (const entry of entries) {
    if (entry.status === 'rejected' || entry.status === 'skipped') continue
    count += 1
    if (entry.status === 'uploading') sum += 0.9 * entry.progress
    else if (entry.status === 'waiting' || entry.status === 'processing')
      sum += 0.9
    else if (entry.status === 'success' || entry.status === 'error') sum += 1
  }
  return count === 0 ? 1 : sum / count
}

/** Rows waiting for the user first (duplicates, failures), then the newest batch, each in pick order. */
export function trayOrder(entries: readonly UploadEntry[]): UploadEntry[] {
  const needsUser = (entry: UploadEntry) =>
    entry.status === 'duplicate' ||
    entry.status === 'error' ||
    entry.status === 'rejected'
      ? 1
      : 0
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort(
      (a, b) =>
        needsUser(b.entry) - needsUser(a.entry) ||
        b.entry.batch - a.entry.batch ||
        a.index - b.index,
    )
    .map(({ entry }) => entry)
}

/** The setting's upper bound: the server's limit, else 6. */
export function maxConcurrency(serverLimit: number | null): number {
  return serverLimit !== null && serverLimit >= 1
    ? Math.floor(serverLimit)
    : FALLBACK_MAX_CONCURRENCY
}

export function clampConcurrency(value: number, max: number): number {
  return Math.min(max, Math.max(1, Math.floor(value)))
}

type ConcurrencyStorage = Pick<Storage, 'getItem' | 'setItem'>

/** The stored setting; no upper bound here (the server's limit clamps it). */
export function readStoredConcurrency(
  storage: ConcurrencyStorage | null,
): number {
  try {
    const stored = Number(storage?.getItem(CONCURRENCY_KEY))
    return Number.isInteger(stored) && stored >= 1
      ? stored
      : DEFAULT_CONCURRENCY
  } catch {
    return DEFAULT_CONCURRENCY
  }
}

export function storeConcurrency(
  storage: ConcurrencyStorage | null,
  value: number,
): void {
  try {
    storage?.setItem(CONCURRENCY_KEY, String(value))
  } catch {
    // localStorage may be unavailable (private browsing); non-fatal.
  }
}
