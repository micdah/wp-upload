import { describe, expect, it } from 'vitest'
import type {
  ApiError,
  JobAccepted,
  JobLookup,
  JobsResponse,
  LibraryItemTile,
  UploadCheckResponse,
  UploadJob,
} from '../../../../../../shared/library-api'
import {
  CONCURRENCY_KEY,
  JOB_LOST_MESSAGE,
  MAX_PARALLEL_CHECKS,
  MAX_PARALLEL_CONNECTIONS,
  SESSION_EXPIRED_MESSAGE,
  type UploadStatus,
} from './model'
import { type NewUpload, UploadQueue, type UploadTransport } from './queue'

// --- A scripted transport and a manual clock -----------------------------

interface Deferred<T> {
  resolve(value: T): void
  reject(error: unknown): void
}

function deferred<T>(): Deferred<T> & { promise: Promise<T> } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

interface StartCall extends Deferred<JobAccepted> {
  name: string
  folder: number
  batch: string
  width: number | null
  signal: AbortSignal
  progress(loaded: number, total: number): void
}

class FakeTransport implements UploadTransport {
  readonly starts: StartCall[] = []
  readonly checks: (Deferred<UploadCheckResponse> & {
    name: string
    signal: AbortSignal
  })[] = []
  readonly polls: (Deferred<JobsResponse> & {
    ids: readonly string[]
    signal: AbortSignal
  })[] = []
  /** Job ids dismissed on the server (cancelled while running). */
  readonly cancelled: string[] = []

  start: UploadTransport['start'] = (file, options) => {
    const call = deferred<JobAccepted>()
    options.signal.addEventListener('abort', () =>
      call.reject(new DOMException('Upload cancelled', 'AbortError')),
    )
    this.starts.push({
      ...call,
      name: file.name,
      folder: options.folder,
      batch: options.batch,
      width: options.width,
      signal: options.signal,
      progress: (loaded, total) => options.onProgress({ loaded, total }),
    })
    return call.promise
  }

  jobs: UploadTransport['jobs'] = (ids, signal) => {
    const call = deferred<JobsResponse>()
    this.polls.push({ ...call, ids, signal })
    return call.promise
  }

  dismiss: UploadTransport['dismiss'] = (jobId) => {
    this.cancelled.push(jobId)
    return Promise.resolve(true)
  }

  check: UploadTransport['check'] = (name, signal) => {
    const call = deferred<UploadCheckResponse>()
    signal.addEventListener('abort', () =>
      call.reject(new DOMException('Aborted', 'AbortError')),
    )
    this.checks.push({ ...call, name, signal })
    return call.promise
  }

  /** Answers every open check: no duplicate. */
  async clearChecks(): Promise<void> {
    for (let round = 0; round < 50; round++) {
      const open = this.checks.splice(0)
      if (open.length === 0) return
      for (const call of open) call.resolve({ duplicate: false, matches: [] })
      await flush()
    }
  }

  startOf(name: string): StartCall {
    const call = this.starts.find((start) => start.name === name)
    if (!call) throw new Error(`${name} never started`)
    return call
  }
}

class ManualTimers {
  private timers: { id: number; run: () => void; ms: number }[] = []
  private next = 1

  set = (run: () => void, ms: number) => {
    const id = this.next++
    this.timers.push({ id, run, ms })
    return id as unknown as ReturnType<typeof setTimeout>
  }

  clear = (timer: ReturnType<typeof setTimeout>) => {
    this.timers = this.timers.filter(
      (entry) => entry.id !== (timer as unknown as number),
    )
  }

  pending(ms: number): number {
    return this.timers.filter((entry) => entry.ms === ms).length
  }

  /** Runs the timers of this duration that are set now. */
  fire(ms: number): void {
    const due = this.timers.filter((entry) => entry.ms === ms)
    this.timers = this.timers.filter((entry) => entry.ms !== ms)
    for (const entry of due) entry.run()
  }
}

class MemoryStorage {
  readonly values = new Map<string, string>()
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function file(name: string, size = 1000): File {
  return new File([new Uint8Array(size)], name, { type: 'image/jpeg' })
}

function uploads(...names: string[]): NewUpload[] {
  return names.map((name) => ({ file: file(name), kind: 'image', folder: 0 }))
}

function job(
  id: string,
  state: UploadJob['state'],
  patch: Partial<UploadJob> = {},
): UploadJob {
  return {
    id,
    kind: 'upload',
    state,
    createdAt: '2026-11-22T12:00:00Z',
    updatedAt: '2026-11-22T12:00:00Z',
    progress: null,
    error: null,
    filename: 'x.jpg',
    folder: null,
    size: 1000,
    mime: 'image/jpeg',
    width: null,
    height: null,
    batch: null,
    result: null,
    ...patch,
  }
}

function succeeded(id: string, itemId: number): UploadJob {
  return job(id, 'succeeded', {
    result: {
      item: { id: itemId } as LibraryItemTile,
      folder: null,
    },
  })
}

function setup(options: { stored?: string; serverLimit?: number | null } = {}) {
  const transport = new FakeTransport()
  const timers = new ManualTimers()
  const storage = new MemoryStorage()
  if (options.stored !== undefined) {
    storage.setItem(CONCURRENCY_KEY, options.stored)
  }
  let clock = 1_000
  let batches = 0
  const queue = new UploadQueue({
    transport,
    storage,
    newBatchId: () => `batch-${++batches}`,
    now: () => clock,
    setTimer: timers.set,
    clearTimer: timers.clear,
    rejectionFor: (error) =>
      (error as { status?: number }).status === 413
        ? { code: 'file_too_large', message: 'Larger than the limit' }
        : null,
  })
  if (options.serverLimit !== undefined) {
    queue.setServerLimit(options.serverLimit)
  }
  const statusOf = (key: string): UploadStatus | undefined =>
    queue.get(key)?.status
  const statuses = () =>
    queue.getSnapshot().entries.map((entry) => `${entry.name}:${entry.status}`)
  /** The upload was accepted (202) with this job id. */
  const accept = async (name: string, jobId: string) => {
    transport.startOf(name).resolve({ jobId })
    await flush()
  }
  /** Runs the next poll and answers it. */
  const poll = async (jobs: JobLookup[]) => {
    timers.fire(1000)
    const call = transport.polls.at(-1)
    if (!call) throw new Error('no poll was sent')
    call.resolve({ jobs })
    await flush()
    return call
  }
  return {
    transport,
    timers,
    storage,
    queue,
    statusOf,
    statuses,
    accept,
    poll,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

// --- The parallel-uploads setting ---------------------------------------

describe('the parallel-uploads setting', () => {
  it('defaults to 3 and reads the old page’s storage key', () => {
    expect(setup().queue.getSnapshot().concurrency).toBe(3)
    expect(setup({ stored: '5' }).queue.getSnapshot().concurrency).toBe(5)
    expect(setup({ stored: 'many' }).queue.getSnapshot().concurrency).toBe(3)
    expect(setup({ stored: '0' }).queue.getSnapshot().concurrency).toBe(3)
  })

  it('stores a change under wp-upload.concurrency', () => {
    const { queue, storage } = setup({ serverLimit: 8 })
    queue.setConcurrency(7)
    expect(storage.getItem('wp-upload.concurrency')).toBe('7')
    expect(queue.getSnapshot().concurrency).toBe(7)
  })

  it('ranges from 1 to the server’s limit, clamping a stored value down', () => {
    const { queue, storage } = setup({ stored: '12', serverLimit: 8 })
    expect(queue.getSnapshot()).toMatchObject({
      concurrency: 8,
      maxConcurrency: 8,
      serverLimit: 8,
    })
    expect(storage.getItem(CONCURRENCY_KEY)).toBe('8')
    queue.setConcurrency(20)
    expect(queue.getSnapshot().concurrency).toBe(8)
    queue.setConcurrency(0)
    expect(queue.getSnapshot().concurrency).toBe(1)
  })

  it('falls back to 1–6 without a server limit, keeping the stored value', () => {
    const { queue, storage } = setup({ stored: '8', serverLimit: null })
    expect(queue.getSnapshot()).toMatchObject({
      concurrency: 6,
      maxConcurrency: 6,
      serverLimit: null,
    })
    expect(storage.getItem(CONCURRENCY_KEY)).toBe('8')
  })
})

// --- Scheduling ------------------------------------------------------------

describe('scheduling', () => {
  it('caps transfers at 5 even when the setting is higher (#37)', async () => {
    const { queue, transport, accept } = setup({
      stored: '8',
      serverLimit: 8,
    })
    queue.add(uploads('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'))
    await transport.clearChecks()
    expect(transport.starts).toHaveLength(MAX_PARALLEL_CONNECTIONS)
    // Once the server has a file, its job holds no connection: the next
    // transfer starts while the job still counts against the setting.
    await accept('a', 'job-a')
    await transport.clearChecks()
    expect(queue.transfers).toBe(5)
    expect(queue.busySlots).toBe(6)
    expect(transport.starts).toHaveLength(6)
    await accept('b', 'job-b')
    await accept('c', 'job-c')
    await transport.clearChecks()
    expect(transport.starts).toHaveLength(8)
    expect(queue.busySlots).toBe(8)
    // The setting is the limit now: 3 jobs + 5 transfers.
    await accept('d', 'job-d')
    await transport.clearChecks()
    expect(transport.starts).toHaveLength(8)
  })

  it('shares one connection budget between transfers and duplicate checks', async () => {
    const { queue, transport, accept } = setup({
      stored: '8',
      serverLimit: 8,
    })
    const settled = new Set<object>()
    const open = () => ({
      checks: transport.checks.filter((call) => !settled.has(call)).length,
      transfers: transport.starts.filter((call) => !settled.has(call)).length,
    })
    const answerNextCheck = async () => {
      const call = transport.checks.find((check) => !settled.has(check))
      if (!call) throw new Error('no open check')
      settled.add(call)
      call.resolve({ duplicate: false, matches: [] })
      await flush()
    }
    const expectWithinBudget = () => {
      const { checks, transfers } = open()
      expect(checks + transfers).toBeLessThanOrEqual(MAX_PARALLEL_CONNECTIONS)
      expect(queue.connections).toBe(checks + transfers)
    }

    queue.add(uploads('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'))
    expect(open()).toEqual({ checks: MAX_PARALLEL_CHECKS, transfers: 0 })
    // Each clear file starts its transfer; the checks still to run get only
    // what the transfers leave.
    for (let step = 0; step < 4; step++) {
      await answerNextCheck()
      expectWithinBudget()
    }
    expect(open()).toEqual({ checks: 1, transfers: 4 })
    await answerNextCheck()
    // Five transfers fill the budget: the next check waits for a slot.
    expect(open()).toEqual({ checks: 0, transfers: 5 })
    expectWithinBudget()
    settled.add(transport.startOf('a'))
    await accept('a', 'job-a')
    expect(open()).toEqual({ checks: 1, transfers: 4 })
    expectWithinBudget()
  })

  it('counts an upload from its transfer until its job settles', async () => {
    const { queue, transport, accept, poll, statusOf } = setup({
      stored: '2',
    })
    const [a, b, c] = queue.add(uploads('a', 'b', 'c')) as [
      string,
      string,
      string,
    ]
    await transport.clearChecks()
    expect(transport.starts.map((start) => start.name)).toEqual(['a', 'b'])
    expect(statusOf(c)).toBe('queued')
    await accept('a', 'job-a')
    expect(statusOf(a)).toBe('processing')
    // Still two in use (one transferring, one processing).
    expect(transport.starts).toHaveLength(2)
    await poll([job('job-a', 'processing')])
    expect(transport.starts).toHaveLength(2)
    await poll([succeeded('job-a', 501)])
    expect(statusOf(a)).toBe('success')
    expect(queue.get(a)?.itemId).toBe(501)
    expect(transport.starts.map((start) => start.name)).toEqual(['a', 'b', 'c'])
    expect(statusOf(b)).toBe('uploading')
  })

  it('starts more at once when the setting is raised mid-queue', async () => {
    const { queue, transport } = setup({ stored: '1', serverLimit: 8 })
    queue.add(uploads('a', 'b', 'c', 'd'))
    await transport.clearChecks()
    expect(transport.starts).toHaveLength(1)
    queue.setConcurrency(3)
    expect(transport.starts.map((start) => start.name)).toEqual(['a', 'b', 'c'])
  })

  it('sends each file with the folder it was added with (#38)', async () => {
    const { queue, transport } = setup()
    queue.add([{ file: file('a'), kind: 'image', folder: 12 }])
    queue.add([{ file: file('b'), kind: 'image', folder: 0 }])
    await transport.clearChecks()
    expect(transport.starts.map((start) => [start.name, start.folder])).toEqual(
      [
        ['a', 12],
        ['b', 0],
      ],
    )
  })

  it('reports the server’s queue as waiting, then processing', async () => {
    const { queue, transport, accept, poll, statusOf, advance } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    await accept('a', 'job-a')
    expect(queue.get(a)?.processingSince).toBe(1_000)
    await poll([job('job-a', 'queued')])
    expect(statusOf(a)).toBe('waiting')
    expect(queue.get(a)?.processingSince).toBeNull()
    advance(5_000)
    await poll([job('job-a', 'running')])
    expect(statusOf(a)).toBe('processing')
    expect(queue.get(a)?.processingSince).toBe(6_000)
  })
})

// --- Cancel ----------------------------------------------------------------

describe('cancel', () => {
  it('takes a queued file out of the queue', async () => {
    const { queue, transport } = setup({ stored: '1' })
    const [, b] = queue.add(uploads('a', 'b', 'c')) as [string, string]
    await transport.clearChecks()
    queue.remove([b])
    expect(queue.get(b)).toBeNull()
    await transport.startOf('a').resolve({ jobId: 'job-a' })
    await flush()
    expect(transport.starts.map((start) => start.name)).toEqual(['a'])
  })

  it('aborts a transfer still sending and starts the next', async () => {
    const { queue, transport } = setup({ stored: '1' })
    const [a] = queue.add(uploads('a', 'b')) as [string]
    await transport.clearChecks()
    const first = transport.startOf('a')
    first.progress(400, 1000)
    expect(queue.get(a)?.progress).toBe(0.4)
    queue.remove([a])
    expect(first.signal.aborted).toBe(true)
    await flush()
    expect(transport.cancelled).toEqual([])
    expect(transport.starts.map((start) => start.name)).toEqual(['a', 'b'])
  })

  it('cancels the job of a transfer whose body was already sent', async () => {
    const { queue, transport, statuses } = setup({ stored: '1' })
    const [a] = queue.add(uploads('a', 'b')) as [string]
    await transport.clearChecks()
    const first = transport.startOf('a')
    first.progress(1000, 1000)
    queue.remove([a])
    // Aborting now would only lose the job id; the slot stays taken.
    expect(first.signal.aborted).toBe(false)
    expect(transport.starts).toHaveLength(1)
    first.resolve({ jobId: 'job-a' })
    await flush()
    expect(transport.cancelled).toEqual(['job-a'])
    expect(transport.starts.map((start) => start.name)).toEqual(['a', 'b'])
    expect(statuses()).toEqual(['b:uploading'])
  })

  it('cancels a processing job and frees its slot', async () => {
    const { queue, transport, accept, timers } = setup({ stored: '1' })
    const [a] = queue.add(uploads('a', 'b')) as [string]
    await transport.clearChecks()
    await accept('a', 'job-a')
    expect(transport.starts).toHaveLength(1)
    queue.remove([a])
    expect(transport.cancelled).toEqual(['job-a'])
    expect(transport.starts).toHaveLength(2)
    // Nothing else is processing: the poll finds nothing to ask.
    timers.fire(1000)
    expect(transport.polls).toHaveLength(0)
  })

  it('ignores a poll answer for a job removed meanwhile', async () => {
    const { queue, transport, accept, timers } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    await accept('a', 'job-a')
    timers.fire(1000)
    queue.remove([a])
    transport.polls[0]?.resolve({ jobs: [succeeded('job-a', 9)] })
    await flush()
    expect(queue.getSnapshot().entries).toEqual([])
  })
})

// --- Polling ---------------------------------------------------------------

describe('job polling', () => {
  it('asks for every job in one request per tick and retries a failed poll', async () => {
    const { queue, transport, accept, timers, statusOf } = setup({
      stored: '3',
    })
    const keys = queue.add(uploads('a', 'b', 'c'))
    await transport.clearChecks()
    await accept('a', 'job-a')
    await accept('b', 'job-b')
    await accept('c', 'job-c')
    // One timer for all three.
    expect(timers.pending(1000)).toBe(1)
    timers.fire(1000)
    expect(transport.polls).toHaveLength(1)
    expect(transport.polls[0]?.ids).toEqual(['job-a', 'job-b', 'job-c'])
    // A poll times out after 10 s.
    expect(timers.pending(10_000)).toBe(1)
    transport.polls[0]?.reject(new TypeError('Failed to fetch'))
    await flush()
    expect(keys.map(statusOf)).toEqual([
      'processing',
      'processing',
      'processing',
    ])
    expect(timers.pending(10_000)).toBe(0)
    // Transient: the next tick asks again.
    timers.fire(1000)
    expect(transport.polls).toHaveLength(2)
    transport.polls[1]?.resolve({
      jobs: [
        succeeded('job-a', 1),
        succeeded('job-b', 2),
        succeeded('job-c', 3),
      ],
    })
    await flush()
    expect(keys.map(statusOf)).toEqual(['success', 'success', 'success'])
    // Nothing is processing: polling stops.
    expect(timers.pending(1000)).toBe(0)
  })

  it('aborts a poll that takes longer than 10 s', async () => {
    const { queue, transport, accept, timers } = setup()
    queue.add(uploads('a'))
    await transport.clearChecks()
    await accept('a', 'job-a')
    timers.fire(1000)
    timers.fire(10_000)
    expect(transport.polls[0]?.signal.aborted).toBe(true)
  })

  it('says the server lost track of a job that reads not_found', async () => {
    const { queue, transport, accept, poll } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    await accept('a', 'job-a')
    await poll([{ id: 'job-a', state: 'not_found' }])
    expect(queue.get(a)).toMatchObject({
      status: 'error',
      retryable: true,
      error: { code: 'job_lost', message: JOB_LOST_MESSAGE },
    })
    expect(transport.starts).toHaveLength(1)
  })

  it('reports a failed job with its error, retryable', async () => {
    const { queue, transport, accept, poll } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    await accept('a', 'job-a')
    const error: ApiError = { code: 'wp_error', message: 'Disk full.' }
    await poll([job('job-a', 'failed', { error })])
    expect(queue.get(a)).toMatchObject({
      status: 'error',
      retryable: true,
      error,
    })
  })

  it('never retries an upload WordPress already has (details.applied)', async () => {
    const { queue, transport, accept, poll } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    await accept('a', 'job-a')
    await poll([
      job('job-a', 'failed', {
        error: {
          code: 'wp_timeout',
          message: 'Timed out',
          details: { applied: true, itemId: 77 },
        },
      }),
    ])
    expect(queue.get(a)).toMatchObject({
      status: 'success',
      retryable: false,
      itemId: 77,
      result: null,
    })
    queue.retry([a])
    expect(transport.starts).toHaveLength(1)
  })
})

// --- Duplicate checks ------------------------------------------------------

describe('the duplicate check', () => {
  it('checks each file on its own, a few at a time', async () => {
    const { queue, transport, statusOf } = setup()
    const keys = queue.add(uploads('a', 'b', 'c', 'd', 'e'))
    expect(transport.checks.map((call) => call.name)).toEqual(
      ['a', 'b', 'c', 'd', 'e'].slice(0, MAX_PARALLEL_CHECKS),
    )
    // A slow answer for `a` doesn't hold up `b`.
    transport.checks[1]?.resolve({ duplicate: false, matches: [] })
    await flush()
    expect(statusOf(keys[1] as string)).toBe('uploading')
    expect(statusOf(keys[0] as string)).toBe('checking')
    expect(transport.checks.map((call) => call.name)).toContain('d')
  })

  it('fails open: a failed check uploads as if there were no duplicate', async () => {
    const { queue, transport, statusOf } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    transport.checks[0]?.reject(
      Object.assign(new Error('Could not reach the server.'), {
        status: 0,
        code: 'network_error',
      }),
    )
    await flush()
    expect(statusOf(a)).toBe('uploading')
  })

  it('holds a likely duplicate, which takes no slot', async () => {
    const { queue, transport, statusOf } = setup({ stored: '1' })
    const [a, b] = queue.add(uploads('logo.png', 'other.png')) as [
      string,
      string,
    ]
    const match = { id: 9, title: 'logo', filename: 'logo.png', thumb: null }
    transport.checks[0]?.resolve({ duplicate: true, matches: [match] })
    transport.checks[1]?.resolve({ duplicate: false, matches: [] })
    await flush()
    expect(statusOf(a)).toBe('duplicate')
    expect(queue.get(a)?.matches).toEqual([match])
    expect(statusOf(b)).toBe('uploading')
    queue.decide(a, 'upload')
    expect(statusOf(a)).toBe('queued')
  })

  it('skips a duplicate on request', async () => {
    const { queue, transport, statusOf } = setup()
    const [a] = queue.add(uploads('logo.png')) as [string]
    transport.checks[0]?.resolve({
      duplicate: true,
      matches: [{ id: 9, title: 'logo', filename: 'logo.png', thumb: null }],
    })
    await flush()
    queue.decide(a, 'skip')
    expect(statusOf(a)).toBe('skipped')
    expect(transport.starts).toHaveLength(0)
  })

  it('applies one answer to every held duplicate and the rest of the batch', async () => {
    const { queue, transport, statusOf } = setup()
    const keys = queue.add(uploads('a', 'b', 'c', 'd')) as string[]
    const duplicate = {
      duplicate: true,
      matches: [{ id: 1, title: 't', filename: 'f', thumb: null }],
    }
    transport.checks[0]?.resolve(duplicate)
    transport.checks[1]?.resolve(duplicate)
    await flush()
    expect(keys.slice(0, 2).map(statusOf)).toEqual(['duplicate', 'duplicate'])
    queue.decideAll('skip')
    expect(keys.slice(0, 2).map(statusOf)).toEqual(['skipped', 'skipped'])
    // Still to come in the batch: `c` and `d` are skipped as their checks
    // report duplicates; a clear check still uploads.
    const open = transport.checks.filter((call) => call.name !== 'a')
    for (const call of open) {
      if (call.name === 'c') call.resolve(duplicate)
      if (call.name === 'd') call.resolve({ duplicate: false, matches: [] })
    }
    await flush()
    expect(statusOf(keys[2] as string)).toBe('skipped')
    expect(statusOf(keys[3] as string)).toBe('uploading')
    // A later batch asks again.
    const [later] = queue.add(uploads('e')) as [string]
    transport.checks.at(-1)?.resolve(duplicate)
    await flush()
    expect(statusOf(later)).toBe('duplicate')
  })
})

describe('apply to all', () => {
  it('leaves a batch without held duplicates to ask for itself', async () => {
    const { queue, transport, statusOf } = setup()
    const duplicate = {
      duplicate: true,
      matches: [{ id: 1, title: 't', filename: 'f', thumb: null }],
    }
    const [a] = queue.add(uploads('a')) as [string]
    transport.checks[0]?.resolve(duplicate)
    await flush()
    // A second drop is still being checked when the first is answered.
    const [b] = queue.add(uploads('b')) as [string]
    queue.decideAll('skip')
    expect(statusOf(a)).toBe('skipped')
    transport.checks.find((call) => call.name === 'b')?.resolve(duplicate)
    await flush()
    expect(statusOf(b)).toBe('duplicate')
  })
})

// --- Errors and Retry ------------------------------------------------------

describe('errors and Retry', () => {
  it('sends a file that failed on an expired session back through the check', async () => {
    const { queue, transport, statusOf } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    transport.startOf('a').reject(
      Object.assign(new Error('Log in to continue.'), {
        status: 401,
        code: 'unauthorized',
      }),
    )
    await flush()
    expect(queue.get(a)).toMatchObject({
      status: 'error',
      error: { message: SESSION_EXPIRED_MESSAGE },
    })
    const checksBefore = transport.checks.length
    queue.retry([a])
    expect(statusOf(a)).toBe('checking')
    expect(transport.checks).toHaveLength(checksBefore + 1)
    await transport.clearChecks()
    expect(statusOf(a)).toBe('uploading')
  })

  it('does not fail open when the check itself finds the session expired', async () => {
    const { queue, transport, statusOf } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    transport.checks[0]?.reject(
      Object.assign(new Error('Log in'), { status: 401, code: 'unauthorized' }),
    )
    await flush()
    expect(statusOf(a)).toBe('error')
    expect(queue.get(a)?.error?.message).toBe(SESSION_EXPIRED_MESSAGE)
    expect(transport.starts).toHaveLength(0)
  })

  it('reads the server’s 413 as a rejection without Retry', async () => {
    const { queue, transport } = setup()
    const [a] = queue.add(uploads('a')) as [string]
    await transport.clearChecks()
    transport.startOf('a').reject(
      Object.assign(new Error('Too large'), {
        status: 413,
        code: 'file_too_large',
      }),
    )
    await flush()
    expect(queue.get(a)).toMatchObject({
      status: 'rejected',
      retryable: false,
      error: { message: 'Larger than the limit' },
    })
  })

  it('keeps a rejection from bootstrap out of the checks and the queue', () => {
    const { queue, transport, statusOf } = setup()
    const [a] = queue.add([
      {
        file: file('setup.exe'),
        kind: 'other',
        folder: 0,
        rejection: { code: 'type', message: '.exe files aren’t allowed' },
      },
    ]) as [string]
    expect(statusOf(a)).toBe('rejected')
    expect(transport.checks).toHaveLength(0)
    queue.retry([a])
    expect(statusOf(a)).toBe('rejected')
  })

  it('puts every failed upload back in line with Retry all failed', async () => {
    const { queue, transport, statusOf } = setup({ stored: '3' })
    const keys = queue.add(uploads('a', 'b', 'c'))
    await transport.clearChecks()
    transport.startOf('a').reject(new Error('Network'))
    transport.startOf('b').reject(new Error('Network'))
    await flush()
    expect(keys.map(statusOf)).toEqual(['error', 'error', 'uploading'])
    queue.retryAllFailed()
    expect(keys.map(statusOf)).toEqual(['uploading', 'uploading', 'uploading'])
    expect(transport.starts.map((start) => start.name)).toEqual([
      'a',
      'b',
      'c',
      'a',
      'b',
    ])
  })
})

describe('clearing', () => {
  it('drops finished rows, then everything settled, and resets on logout', async () => {
    const { queue, transport, accept, poll, statuses } = setup({
      stored: '3',
    })
    queue.add(uploads('a', 'b', 'c'))
    await transport.clearChecks()
    await accept('a', 'job-a')
    await poll([succeeded('job-a', 1)])
    transport.startOf('b').reject(new Error('Network'))
    await flush()
    expect(statuses()).toEqual(['a:success', 'b:error', 'c:uploading'])
    queue.clearFinished()
    expect(statuses()).toEqual(['b:error', 'c:uploading'])
    queue.clearSettled()
    expect(statuses()).toEqual(['c:uploading'])
    const transfer = transport.startOf('c')
    queue.reset()
    expect(statuses()).toEqual([])
    expect(transfer.signal.aborted).toBe(true)
  })

  it('cancelAll settles once every job cancel was answered (before a logout)', async () => {
    const { queue, transport, accept, statuses } = setup({ stored: '3' })
    queue.add(uploads('a', 'b', 'c'))
    await transport.clearChecks()
    await accept('a', 'job-a')
    transport.startOf('b').progress(1000, 1000)
    const sending = transport.startOf('c')
    const answers = new Map<string, Deferred<boolean>>()
    transport.dismiss = (jobId) => {
      transport.cancelled.push(jobId)
      const answer = deferred<boolean>()
      answers.set(jobId, answer)
      return answer.promise
    }
    let settled = false
    void queue.cancelAll().then(() => {
      settled = true
    })
    expect(statuses()).toEqual([])
    expect(sending.signal.aborted).toBe(true)
    expect(transport.cancelled).toEqual(['job-a'])
    await flush()
    expect(settled).toBe(false)

    // The sent body's 202 arrives: its job is cancelled too.
    transport.startOf('b').resolve({ jobId: 'job-b' })
    await flush()
    expect(transport.cancelled).toEqual(['job-a', 'job-b'])
    answers.get('job-a')?.resolve(true)
    await flush()
    expect(settled).toBe(false)
    // A failed cancel still settles it.
    answers.get('job-b')?.reject(new Error('Network'))
    await flush()
    expect(settled).toBe(true)
  })
})

// --- Server jobs from other pages ------------------------------------------

describe('adopting server jobs', () => {
  it('adds rows in the job’s state, grouped by batch, without a file', async () => {
    const { queue, statuses } = setup()
    const keys = queue.adopt(
      [
        job('j1', 'succeeded', {
          ...succeeded('j1', 7),
          filename: 'a.jpg',
          batch: 'x',
        }),
        job('j2', 'processing', { filename: 'b.jpg', batch: 'x', folder: 15 }),
        job('j4', 'failed', {
          filename: 'd.pdf',
          mime: 'application/pdf',
          error: { code: 'wp_error', message: 'WordPress said no.' },
        }),
      ],
      'before',
    )
    keys.push(
      ...queue.adopt(
        [
          job('j3', 'queued', {
            filename: 'c.png',
            batch: 'y',
            mime: 'image/png',
            width: 400,
            height: 300,
            createdAt: '2026-11-22T12:01:00Z',
          }),
          // A batch keeps the origin it was first seen with.
          job('j5', 'processing', { filename: 'e.jpg', batch: 'x' }),
        ],
        'elsewhere',
      ),
    )
    expect(keys).toHaveLength(5)
    expect(statuses()).toEqual([
      'a.jpg:success',
      'b.jpg:processing',
      'd.pdf:error',
      'c.png:waiting',
      'e.jpg:processing',
    ])
    const [a, b, d, c, e] = keys.map((key) => queue.get(key))
    expect(e).toMatchObject({ origin: 'before', batch: a?.batch })
    expect(a).toMatchObject({ file: null, origin: 'before', itemId: 7 })
    expect(b).toMatchObject({ folder: 15, batch: a?.batch, jobId: 'j2' })
    expect(c).toMatchObject({
      origin: 'elsewhere',
      kind: 'image',
      width: 400,
      height: 300,
      startedAt: Date.parse('2026-11-22T12:01:00Z'),
    })
    expect(c?.batch).not.toBe(a?.batch)
    expect(d).toMatchObject({
      kind: 'document',
      retryable: false,
      error: { message: 'WordPress said no.' },
    })
  })

  it('follows adopted jobs with the poll, outside the parallel-uploads setting', async () => {
    const { queue, transport, poll, statuses } = setup({ stored: '1' })
    queue.adopt([job('j1', 'processing', { filename: 'a.jpg' })], 'before')
    expect(queue.busySlots).toBe(0)
    queue.add(uploads('mine'))
    await transport.clearChecks()
    expect(transport.starts.map((start) => start.name)).toEqual(['mine'])
    const call = await poll([succeeded('j1', 3)])
    expect(call.ids).toEqual(['j1'])
    expect(statuses()).toEqual(['a.jpg:success', 'mine:uploading'])
  })

  it('never adopts a job twice, one it dropped, or one from its own batches', async () => {
    const { queue, transport, accept } = setup()
    const [mine] = queue.add(uploads('mine')) as [string]
    await transport.clearChecks()
    const own = transport.startOf('mine')
    // Listed before its 202 arrived: its batch gives it away.
    expect(
      queue.adopt(
        [job('job-mine', 'running', { batch: own.batch })],
        'elsewhere',
      ),
    ).toEqual([])
    await accept('mine', 'job-mine')
    expect(queue.get(mine)?.jobId).toBe('job-mine')

    const [other] = queue.adopt([succeeded('j1', 1)], 'before') as [string]
    expect(queue.adopt([succeeded('j1', 1)], 'before')).toEqual([])
    queue.clearFinished()
    expect(queue.get(other)).toBeNull()
    expect(queue.adopt([succeeded('j1', 1)], 'before')).toEqual([])
  })

  it('adopts again after a logout: a new session starts from the list afresh', () => {
    const { queue, statuses } = setup()
    queue.adopt([succeeded('j1', 1)], 'before')
    queue.reset()
    expect(statuses()).toEqual([])
    expect(queue.adopt([succeeded('j1', 1)], 'before')).toHaveLength(1)
  })

  it('drops a settled row whose job was removed in another tab, but keeps one a restart lost', async () => {
    const { queue, transport, statuses } = setup()
    queue.adopt(
      [
        job('j1', 'succeeded', { ...succeeded('j1', 1), filename: 'a.jpg' }),
        job('j2', 'failed', { filename: 'b.jpg' }),
        job('j3', 'processing', { filename: 'c.jpg' }),
      ],
      'before',
    )
    queue.adopt([job('j3', 'processing', { filename: 'c.jpg' })], 'before')
    const lookup = transport.polls.at(-1)
    expect(lookup?.ids).toEqual(['j1', 'j2'])
    lookup?.resolve({
      jobs: [
        { id: 'j1', state: 'dismissed' },
        { id: 'j2', state: 'not_found' },
      ],
    })
    await flush()
    expect(statuses()).toEqual(['b.jpg:error', 'c.jpg:processing'])
  })

  it('drops a polled row whose job was dismissed elsewhere, without telling the server', async () => {
    const { queue, transport, poll, statuses } = setup()
    queue.adopt([job('j1', 'processing')], 'before')
    await poll([{ id: 'j1', state: 'dismissed' }])
    expect(statuses()).toEqual([])
    expect(transport.cancelled).toEqual([])
  })

  it('reports a lost adopted job without Retry', async () => {
    const { queue, poll } = setup()
    const [key] = queue.adopt([job('j1', 'processing')], 'before') as [string]
    await poll([{ id: 'j1', state: 'not_found' }])
    expect(queue.get(key)).toMatchObject({
      status: 'error',
      retryable: false,
      error: { message: JOB_LOST_MESSAGE },
    })
    queue.retryAllFailed()
    expect(queue.get(key)?.status).toBe('error')
  })
})

describe('removing rows from the server’s list', () => {
  it('a logout cancels this page’s uploads, not those other pages started', async () => {
    const { queue, transport, accept } = setup()
    queue.adopt([job('j-other', 'processing')], 'elsewhere')
    queue.add(uploads('mine'))
    await transport.clearChecks()
    await accept('mine', 'job-mine')
    await queue.cancelAll()
    expect(transport.cancelled).toEqual(['job-mine'])
  })

  it('removing an adopted row that is still running cancels it everywhere', () => {
    const { queue, transport } = setup()
    const [key] = queue.adopt([job('j1', 'processing')], 'elsewhere') as [
      string,
    ]
    queue.remove([key], { forget: true })
    expect(transport.cancelled).toEqual(['j1'])
  })

  it('sends the batch id and measured size with each file', async () => {
    const { queue, transport } = setup()
    queue.add([
      { file: file('a'), kind: 'image', folder: 0, width: 640, height: 480 },
    ])
    queue.add(uploads('b'))
    await transport.clearChecks()
    expect(transport.startOf('a')).toMatchObject({
      batch: 'batch-1',
      width: 640,
    })
    expect(transport.startOf('b')).toMatchObject({
      batch: 'batch-2',
      width: null,
    })
  })

  it('a row’s removal and Close dismiss finished jobs; the tray hiding does not', async () => {
    const { queue, transport } = setup()
    const [a, b] = queue.adopt(
      [succeeded('j1', 1), succeeded('j2', 2), succeeded('j3', 3)],
      'before',
    ) as [string, string]
    queue.remove([a], { forget: true })
    expect(transport.cancelled).toEqual(['j1'])
    queue.remove([b])
    expect(transport.cancelled).toEqual(['j1'])
    queue.clearSettled()
    expect(transport.cancelled).toEqual(['j1', 'j3'])

    queue.adopt([succeeded('j4', 4)], 'before')
    queue.clearFinished()
    expect(transport.cancelled).toEqual(['j1', 'j3'])
  })
})
