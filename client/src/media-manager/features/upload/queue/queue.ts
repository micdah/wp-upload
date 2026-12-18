// The upload scheduler, a plain class with no React or DOM, so its rules are
// unit tested:
//
// - each file gets its own duplicate check (a few in flight), so a slow
//   answer for one doesn't hold up the others; a failed check counts as no
//   duplicate (fail open), except after an expired session;
// - an upload counts against the parallel-uploads setting from the start of
//   its transfer until its server job settles (transferring plus
//   processing); transfers and duplicate checks together hold at most
//   MAX_PARALLEL_CONNECTIONS connections (#37);
// - one batched job poll per tick follows every processing upload; a failed
//   poll is transient and simply tries again next tick;
// - cancel: a queued file leaves the queue; a transfer still sending is
//   aborted; one whose body was fully sent waits for the 202 and cancels
//   that job; a processing job is cancelled. Its slot frees the next file.
//
// What the app does around it (tiles, pending rows, folder counts, the
// cache) watches the snapshot; see runtime.ts.

import type {
  DuplicateMatch,
  JobAccepted,
  JobsResponse,
  UploadCheckResponse,
  UploadJob,
} from '../../../../../../shared/library-api'
import {
  clampConcurrency,
  isActive,
  JOB_LOST_CODE,
  JOB_LOST_MESSAGE,
  JOB_POLL_INTERVAL_MS,
  JOB_POLL_TIMEOUT_MS,
  MAX_PARALLEL_CHECKS,
  MAX_PARALLEL_CONNECTIONS,
  maxConcurrency,
  readStoredConcurrency,
  SESSION_EXPIRED_CODE,
  SESSION_EXPIRED_MESSAGE,
  storeConcurrency,
  type UploadEntry,
  type UploadFailure,
} from './model'

/** The wire, as core/uploads provides it. */
export interface UploadTransport {
  start(
    file: File,
    options: {
      folder: number
      onProgress(progress: { loaded: number; total: number }): void
      signal: AbortSignal
    },
  ): Promise<JobAccepted>
  jobs(ids: readonly string[], signal: AbortSignal): Promise<JobsResponse>
  /** Fire and forget: false or a failure only means it had already finished. */
  cancel(jobId: string): Promise<unknown>
  check(filename: string, signal: AbortSignal): Promise<UploadCheckResponse>
}

type Timer = ReturnType<typeof setTimeout>

export interface QueueOptions {
  transport: UploadTransport
  /** Where the parallel-uploads setting lives (localStorage). */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  now?(): number
  setTimer?(run: () => void, ms: number): Timer
  clearTimer?(timer: Timer): void
  /** The pause before each job poll. Default JOB_POLL_INTERVAL_MS. */
  pollMs?(): number
  /**
   * A transfer failure that is a rejection (the server's 413 and 415): no
   * tile and no Retry. Null for an ordinary, retryable failure.
   */
  rejectionFor?(error: unknown, entry: UploadEntry): UploadFailure | null
}

export interface NewUpload {
  file: File
  kind: UploadEntry['kind']
  folder: number
  /** Refused before sending (type or size from bootstrap). */
  rejection?: UploadFailure | null
  previewUrl?: string | null
}

export type DuplicateDecision = 'upload' | 'skip'

export interface QueueSnapshot {
  /** Oldest first. */
  entries: readonly UploadEntry[]
  /** The parallel-uploads setting in effect. */
  concurrency: number
  /** The setting's range: 1 to this. */
  maxConcurrency: number
  /** The server's UPLOAD_CONCURRENCY when bootstrap reported it. */
  serverLimit: number | null
}

function errorStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === 'number' ? status : null
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** A 401: the session cookie is gone (LibraryError `kind: 'session'`). */
function isSessionExpired(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return errorStatus(error) === 401 || code === SESSION_EXPIRED_CODE
}

const SESSION_EXPIRED: UploadFailure = {
  code: SESSION_EXPIRED_CODE,
  message: SESSION_EXPIRED_MESSAGE,
}

const JOB_LOST: UploadFailure = {
  code: JOB_LOST_CODE,
  message: JOB_LOST_MESSAGE,
}

function failureOf(error: unknown, fallback: string): UploadFailure {
  const { code, message } = (error ?? {}) as {
    code?: unknown
    message?: unknown
  }
  return {
    code: typeof code === 'string' ? code : 'upload_error',
    message: typeof message === 'string' && message ? message : fallback,
  }
}

export class UploadQueue {
  private readonly transport: UploadTransport
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null
  private readonly now: () => number
  private readonly setTimer: (run: () => void, ms: number) => Timer
  private readonly clearTimer: (timer: Timer) => void
  private readonly pollMs: () => number
  private readonly rejectionFor: NonNullable<QueueOptions['rejectionFor']>

  /** Insertion order is the pick order. */
  private readonly entries = new Map<string, UploadEntry>()
  private snapshot: QueueSnapshot | null = null
  private readonly listeners = new Set<() => void>()
  private sequence = 0
  private batchSequence = 0

  private stored: number
  private serverLimit: number | null = null

  /** Files that passed the check (or were confirmed), waiting for a slot. */
  private waitingForSlot: string[] = []
  private readonly toCheck: string[] = []
  private readonly checks = new Map<string, AbortController>()
  /** The choice "Apply to all remaining duplicates" made, per batch. */
  private readonly batchDecisions = new Map<number, DuplicateDecision>()

  // An upload counts against the setting from the start of its transfer
  // until its server job settles: first in `transferring`, then in
  // `processing` (entry key -> job id).
  private readonly transferring = new Set<string>()
  private readonly processing = new Map<string, string>()
  private readonly controllers = new Map<string, AbortController>()
  // Transfers whose body has been fully sent. Aborting one of those can no
  // longer stop the server from creating its job (it only throws away the
  // 202 carrying the job id), so removal instead waits for that id
  // (removedAfterSend) and cancels the job.
  private readonly bodySent = new Set<string>()
  private readonly removedAfterSend = new Set<string>()
  // What cancelAll() waits for: transfers under way (one whose body was sent
  // cancels its job when the 202 arrives) and job cancels in flight.
  private readonly transfersInFlight = new Set<Promise<void>>()
  private readonly cancels = new Set<Promise<unknown>>()

  private pollTimer: Timer | null = null
  private pollInFlight = false

  constructor(options: QueueOptions) {
    this.transport = options.transport
    this.storage = options.storage ?? null
    this.now = options.now ?? Date.now
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms))
    this.clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer))
    this.pollMs = options.pollMs ?? (() => JOB_POLL_INTERVAL_MS)
    this.rejectionFor = options.rejectionFor ?? (() => null)
    this.stored = readStoredConcurrency(this.storage)
  }

  // --- Reading --------------------------------------------------------------

  getSnapshot = (): QueueSnapshot => {
    if (this.snapshot === null) {
      const max = maxConcurrency(this.serverLimit)
      this.snapshot = {
        entries: [...this.entries.values()],
        concurrency: clampConcurrency(this.stored, max),
        maxConcurrency: max,
        serverLimit: this.serverLimit,
      }
    }
    return this.snapshot
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get(key: string): UploadEntry | null {
    return this.entries.get(key) ?? null
  }

  /** Slots in use: transfers plus server jobs not settled yet. */
  get busySlots(): number {
    return this.transferring.size + this.processing.size
  }

  get transfers(): number {
    return this.transferring.size
  }

  /** Browser connections held: transfers plus duplicate checks. */
  get connections(): number {
    return this.transferring.size + this.checks.size
  }

  private get concurrency(): number {
    return this.getSnapshot().concurrency
  }

  private changed(): void {
    this.snapshot = null
    for (const listener of [...this.listeners]) listener()
  }

  private update(key: string, patch: Partial<UploadEntry>): void {
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.set(key, { ...entry, ...patch })
    this.changed()
  }

  // --- Adding ---------------------------------------------------------------

  /** Adds a batch in pick order; returns the entries' keys. */
  add(files: readonly NewUpload[]): string[] {
    if (files.length === 0) return []
    const batch = ++this.batchSequence
    const keys: string[] = []
    for (const { file, kind, folder, rejection, previewUrl } of files) {
      const key = `upload-${++this.sequence}`
      keys.push(key)
      this.entries.set(key, {
        key,
        batch,
        file,
        name: file.name,
        size: file.size,
        kind,
        folder,
        status: rejection ? 'rejected' : 'checking',
        progress: 0,
        error: rejection ?? null,
        retryable: !rejection,
        jobId: null,
        processingSince: null,
        matches: [],
        itemId: null,
        result: null,
        previewUrl: previewUrl ?? null,
      })
      if (!rejection) this.toCheck.push(key)
    }
    this.changed()
    this.runChecks()
    return keys
  }

  // --- Duplicate checks -----------------------------------------------------

  private runChecks(): void {
    while (
      this.checks.size < MAX_PARALLEL_CHECKS &&
      this.connections < MAX_PARALLEL_CONNECTIONS &&
      this.toCheck.length > 0
    ) {
      const key = this.toCheck.shift() as string
      if (this.entries.get(key)?.status === 'checking') this.check(key)
    }
  }

  private check(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const controller = new AbortController()
    this.checks.set(key, controller)
    const settle = (
      outcome:
        | { kind: 'clear' }
        | { kind: 'duplicate'; matches: DuplicateMatch[] }
        | { kind: 'session' }
        | { kind: 'aborted' },
    ) => {
      if (this.checks.get(key) !== controller) return
      this.checks.delete(key)
      if (outcome.kind !== 'aborted' && this.get(key)?.status === 'checking') {
        if (outcome.kind === 'session') {
          // The upload would fail too; the check runs again on Retry.
          this.fail(key, SESSION_EXPIRED)
        } else if (outcome.kind === 'duplicate') {
          this.hold(key, outcome.matches)
        } else {
          this.enqueue(key)
        }
      }
      this.runChecks()
      this.pump()
    }
    this.transport.check(entry.name, controller.signal).then(
      (response) =>
        settle(
          response.duplicate
            ? { kind: 'duplicate', matches: response.matches }
            : { kind: 'clear' },
        ),
      (error: unknown) => {
        // Best effort: a failed check (network hiccup, WordPress down)
        // counts as "no duplicate" rather than blocking the upload on a
        // nicety. A lost session is the exception: the upload would fail
        // too, and the check must run again once the user has logged in.
        if (isAbort(error)) settle({ kind: 'aborted' })
        else if (isSessionExpired(error)) settle({ kind: 'session' })
        else settle({ kind: 'clear' })
      },
    )
  }

  private hold(key: string, matches: readonly DuplicateMatch[]): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const decision = this.batchDecisions.get(entry.batch)
    if (decision === 'upload') {
      this.enqueue(key)
    } else if (decision === 'skip') {
      this.update(key, { status: 'skipped', matches })
    } else {
      this.update(key, { status: 'duplicate', matches })
    }
  }

  // --- Scheduling -----------------------------------------------------------

  /** Enters a file into the upload queue proper. */
  private enqueue(key: string): void {
    this.update(key, {
      status: 'queued',
      progress: 0,
      error: null,
      jobId: null,
      processingSince: null,
    })
    this.waitingForSlot.push(key)
    this.pump()
  }

  private pump(): void {
    while (
      this.connections < MAX_PARALLEL_CONNECTIONS &&
      this.busySlots < this.concurrency &&
      this.waitingForSlot.length > 0
    ) {
      const key = this.waitingForSlot.shift() as string
      if (this.entries.get(key)?.status === 'queued') this.runUpload(key)
    }
  }

  private runUpload(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    this.transferring.add(key)
    const controller = new AbortController()
    this.controllers.set(key, controller)
    this.update(key, { status: 'uploading', progress: 0 })

    const transfer = this.transport
      .start(entry.file, {
        folder: entry.folder,
        signal: controller.signal,
        onProgress: ({ loaded, total }) => {
          if (!this.entries.has(key) || controller.signal.aborted) return
          if (total > 0 && loaded >= total) {
            this.bodySent.add(key)
            this.update(key, { progress: 1 })
          } else {
            this.update(key, { progress: total > 0 ? loaded / total : 0 })
          }
        },
      })
      .then(
        ({ jobId }) => {
          // Removed once the body was sent (or right as the transfer
          // completed): too late to stop the server creating the job, so
          // cancel that instead.
          if (
            controller.signal.aborted ||
            this.removedAfterSend.has(key) ||
            !this.entries.has(key)
          ) {
            this.cancelJob(jobId)
            return
          }
          this.processing.set(key, jobId)
          this.update(key, {
            status: 'processing',
            progress: 1,
            jobId,
            processingSince: this.now(),
          })
          this.schedulePoll()
        },
        (error: unknown) => {
          if (!this.entries.has(key) || isAbort(error)) return
          this.failTransfer(key, error)
        },
      )
      .finally(() => {
        this.transfersInFlight.delete(transfer)
        this.transferring.delete(key)
        this.controllers.delete(key)
        this.bodySent.delete(key)
        this.removedAfterSend.delete(key)
        this.pump()
        this.runChecks()
      })
    this.transfersInFlight.add(transfer)
  }

  private failTransfer(key: string, error: unknown): void {
    const entry = this.entries.get(key)
    if (!entry) return
    if (isSessionExpired(error)) {
      this.fail(key, SESSION_EXPIRED)
      return
    }
    const rejection = this.rejectionFor(error, entry)
    if (rejection) {
      this.update(key, {
        status: 'rejected',
        error: rejection,
        retryable: false,
      })
      return
    }
    this.fail(key, failureOf(error, 'The upload failed.'))
  }

  private fail(key: string, error: UploadFailure): void {
    this.update(key, { status: 'error', error, retryable: true })
  }

  private cancelJob(jobId: string): void {
    // Fire and forget: if it fails, the upload simply finishes in
    // WordPress; the row is gone either way.
    const cancel = this.transport
      .cancel(jobId)
      .catch(() => {})
      .finally(() => this.cancels.delete(cancel))
    this.cancels.add(cancel)
  }

  // --- Polling --------------------------------------------------------------

  private schedulePoll(): void {
    if (
      this.pollTimer !== null ||
      this.pollInFlight ||
      this.processing.size === 0
    ) {
      return
    }
    this.pollTimer = this.setTimer(() => this.poll(), this.pollMs())
  }

  /** Follows every processing job with a single batched request per tick. */
  private poll(): void {
    this.pollTimer = null
    const polled = [...this.processing]
    if (polled.length === 0) return
    this.pollInFlight = true
    const keyByJob = new Map(polled.map(([key, jobId]) => [jobId, key]))
    const controller = new AbortController()
    const timeout = this.setTimer(() => controller.abort(), JOB_POLL_TIMEOUT_MS)
    this.transport
      .jobs([...keyByJob.keys()], controller.signal)
      .then(({ jobs }) => {
        for (const job of jobs) {
          const key = keyByJob.get(job.id)
          // Removed by the user while this poll was in flight.
          if (!key || this.processing.get(key) !== job.id) continue
          if (job.state === 'not_found') {
            this.processing.delete(key)
            this.fail(key, JOB_LOST)
          } else if (job.kind !== 'upload') {
            // upload/jobs only finds upload jobs.
          } else if (job.state === 'succeeded') {
            this.processing.delete(key)
            this.succeed(key, job)
          } else if (job.state === 'failed') {
            this.processing.delete(key)
            this.jobFailed(key, job)
          } else if (job.state === 'queued') {
            if (this.get(key)?.status !== 'waiting') {
              this.update(key, { status: 'waiting', processingSince: null })
            }
          } else if (this.get(key)?.status !== 'processing') {
            this.update(key, {
              status: 'processing',
              processingSince: this.now(),
            })
          }
        }
        this.pump()
      })
      .catch(() => {
        // Transient (network blip, server briefly unreachable): the jobs
        // keep running server-side, so just ask again next tick.
      })
      .finally(() => {
        this.clearTimer(timeout)
        this.pollInFlight = false
        this.schedulePoll()
      })
  }

  private succeed(key: string, job: UploadJob): void {
    this.update(key, {
      status: 'success',
      progress: 1,
      error: null,
      itemId: job.result?.item.id ?? null,
      result: job.result,
    })
  }

  private jobFailed(key: string, job: UploadJob): void {
    const details = job.error?.details
    if (details?.applied === true) {
      // WordPress has the file, but reading it back failed. Retrying would
      // create a duplicate, so it counts as uploaded; the item is refetched.
      const itemId = details.itemId
      this.update(key, {
        status: 'success',
        progress: 1,
        error: null,
        retryable: false,
        itemId: typeof itemId === 'number' ? itemId : null,
        result: null,
      })
      return
    }
    this.fail(key, failureOf(job.error, 'WordPress could not take the file.'))
  }

  // --- User actions ---------------------------------------------------------

  /**
   * Puts failed uploads back in line. Ones that failed because the session
   * was lost go through the duplicate check again: it may never have run
   * for them.
   */
  retry(keys: readonly string[]): void {
    for (const key of keys) {
      const entry = this.entries.get(key)
      if (entry?.status !== 'error' || !entry.retryable) continue
      if (entry.error?.code === SESSION_EXPIRED_CODE) {
        this.update(key, {
          status: 'checking',
          error: null,
          progress: 0,
          matches: [],
        })
        this.toCheck.push(key)
      } else {
        this.enqueue(key)
      }
    }
    this.runChecks()
  }

  retryAllFailed(): void {
    this.retry(
      [...this.entries.values()]
        .filter((entry) => entry.status === 'error')
        .map((entry) => entry.key),
    )
  }

  /** Upload anyway / Skip for one held duplicate. */
  decide(key: string, decision: DuplicateDecision): void {
    if (this.get(key)?.status !== 'duplicate') return
    if (decision === 'upload') this.enqueue(key)
    else this.update(key, { status: 'skipped' })
  }

  /**
   * "Apply to all remaining duplicates": every held one, and those still to
   * come in the same batches.
   */
  decideAll(decision: DuplicateDecision): void {
    const batches = new Set<number>()
    for (const entry of [...this.entries.values()]) {
      if (entry.status === 'duplicate') {
        batches.add(entry.batch)
        this.decide(entry.key, decision)
      }
    }
    // Only the batches that had a duplicate to answer: a later drop asks
    // again.
    for (const batch of batches) this.batchDecisions.set(batch, decision)
  }

  /** Cancels (when still going) and drops these entries. */
  remove(keys: readonly string[]): UploadEntry[] {
    const removed: UploadEntry[] = []
    for (const key of keys) {
      const entry = this.entries.get(key)
      if (!entry) continue
      removed.push(entry)
      const transfer = this.controllers.get(key)
      if (transfer) {
        if (this.bodySent.has(key)) this.removedAfterSend.add(key)
        else transfer.abort()
      }
      const jobId = this.processing.get(key)
      if (jobId !== undefined) {
        this.processing.delete(key)
        this.cancelJob(jobId)
      }
      this.checks.get(key)?.abort()
      this.entries.delete(key)
    }
    if (removed.length === 0) return removed
    const gone = new Set(keys)
    this.waitingForSlot = this.waitingForSlot.filter((key) => !gone.has(key))
    this.changed()
    this.pump()
    this.runChecks()
    return removed
  }

  /** Drops finished rows (uploaded and skipped), e.g. when the tray hides. */
  clearFinished(): UploadEntry[] {
    return this.remove(
      [...this.entries.values()]
        .filter(
          (entry) => entry.status === 'success' || entry.status === 'skipped',
        )
        .map((entry) => entry.key),
    )
  }

  /** Drops every row that isn't going anymore (close clears the failures). */
  clearSettled(): UploadEntry[] {
    return this.remove(
      [...this.entries.values()]
        .filter((entry) => !isActive(entry.status))
        .map((entry) => entry.key),
    )
  }

  /** Cancels and drops everything (logout). */
  reset(): UploadEntry[] {
    if (this.pollTimer !== null) {
      this.clearTimer(this.pollTimer)
      this.pollTimer = null
    }
    this.batchDecisions.clear()
    this.toCheck.length = 0
    return this.remove([...this.entries.keys()])
  }

  /**
   * reset(), settling once the server has been told: every job cancel has
   * been answered, including those of transfers whose body was already sent
   * (a logout, while the session still lets them through).
   */
  async cancelAll(): Promise<void> {
    const transfers = [...this.transfersInFlight]
    this.reset()
    await Promise.allSettled(transfers)
    await Promise.allSettled([...this.cancels])
  }

  // --- The parallel-uploads setting ---------------------------------------

  setConcurrency(value: number): void {
    const next = clampConcurrency(value, maxConcurrency(this.serverLimit))
    this.stored = next
    storeConcurrency(this.storage, next)
    this.changed()
    // Raised while files wait: start more at once.
    this.pump()
  }

  /**
   * The server's UPLOAD_CONCURRENCY (bootstrap's `site.upload.concurrency`),
   * or null when unknown. A stored value above a known limit is clamped down
   * (and stored).
   */
  setServerLimit(limit: number | null): void {
    const next = limit !== null && limit >= 1 ? Math.floor(limit) : null
    if (next === this.serverLimit) return
    this.serverLimit = next
    if (next !== null && this.stored > next) {
      this.stored = next
      storeConcurrency(this.storage, next)
    }
    this.changed()
    this.pump()
  }
}
