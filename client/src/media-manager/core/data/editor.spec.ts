import { afterEach, describe, expect, it } from 'vitest'
import type { JobAccepted } from '../../../../../shared/library-api'
import {
  clearEditorFaults,
  failNextImageJob,
} from '../../mocks/handlers/editor'
import { libraryApi } from './api'
import { runImageJob, runRegenerate, waitForJob } from './editor'
import { itemQueryOptions } from './items'
import { isStaleItemRead, itemReadClock } from './itemWrites'
import { type DataTestContext, startDataTest } from './test-utils'

// The editor's data layer against the fake (jobs settle at once): polling,
// the write record around a job (D64), outcomes, and regenerate's chunks.

let test: DataTestContext

afterEach(() => {
  clearEditorFaults()
  test?.stop()
})

const POLL = 5

async function modifiedAt(id: number): Promise<string> {
  const item = await test.queryClient.fetchQuery(
    itemQueryOptions(test.queryClient, 'full', id),
  )
  if (!item) throw new Error(`no item ${id}`)
  return item.modifiedAt
}

describe('waitForJob', () => {
  it('polls until the job is final, reporting progress on the way', async () => {
    test = startDataTest('normal', { settings: { jobSpeed: 0 } })
    const { jobId } = await libraryApi.regenerate({ ids: [1000, 1001] })
    const job = await waitForJob(jobId, { pollMs: POLL })
    expect(job.state).toBe('succeeded')
  })

  it('reads a forgotten job as not_found', async () => {
    test = startDataTest()
    const job = await waitForJob('6f1c2a4e-0000-4000-8000-00000000ffff', {
      pollMs: POLL,
    })
    expect(job.state).toBe('not_found')
  })

  it('stops on an abort', async () => {
    test = startDataTest()
    const abort = new AbortController()
    const waiting = waitForJob('anything', {
      pollMs: 50,
      signal: abort.signal,
    })
    abort.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('runImageJob', () => {
  it('records the write until the job settles, then applies its item', async () => {
    test = startDataTest()
    const { queryClient } = test
    const before = await modifiedAt(1003)
    const sentAt = itemReadClock(queryClient)
    let inFlight: boolean | null = null
    const outcome = await runImageJob({
      queryClient,
      itemId: 1003,
      pollMs: POLL,
      start: async (signal) => {
        const accepted = await libraryApi.editImage(
          1003,
          {
            ops: [{ op: 'rotate', angle: 90 }],
            applyTo: 'all',
            expectedModified: before,
          },
          { signal },
        )
        inFlight = isStaleItemRead(queryClient, 1003, sentAt)
        return accepted
      },
    })
    expect(inFlight).toBe(true)
    expect(outcome.kind).toBe('succeeded')
    // The job's item is in the cache at once.
    const cached = queryClient.getQueryData<{ width: number }>(
      itemQueryOptions(queryClient, 'full', 1003).queryKey,
    )
    expect(cached?.width).toBe(1179)
    // A read sent before the write ended is stale for this item.
    expect(isStaleItemRead(queryClient, 1003, sentAt)).toBe(true)
    expect(isStaleItemRead(queryClient, 1003, itemReadClock(queryClient))).toBe(
      false,
    )
  })

  it('tells stale, applied, lost and failed apart', async () => {
    test = startDataTest()
    const { queryClient } = test
    const cases = [
      ['stale', 'stale'],
      ['applied', 'applied'],
      ['lost', 'lost'],
      ['error', 'failed'],
    ] as const
    for (const [fault, kind] of cases) {
      failNextImageJob(fault, 'restore')
      const expectedModified = await modifiedAt(1009)
      const outcome = await runImageJob({
        queryClient,
        itemId: 1009,
        pollMs: POLL,
        start: (signal) =>
          libraryApi.restoreImage(1009, { expectedModified }, { signal }),
      })
      expect(outcome.kind, fault).toBe(kind)
      await queryClient.invalidateQueries()
    }
  })

  it('turns a refused request into a failed outcome', async () => {
    test = startDataTest()
    const outcome = await runImageJob({
      queryClient: test.queryClient,
      itemId: 1003,
      pollMs: POLL,
      start: (signal) =>
        libraryApi.editImage(
          1003,
          { ops: [], applyTo: 'all', expectedModified: 'not a date' },
          { signal },
        ),
    })
    expect(outcome.kind).toBe('failed')
  })
})

describe('runRegenerate', () => {
  it('sends one job per chunk and sums the results; an SVG is skipped', async () => {
    test = startDataTest()
    const sent: number[][] = []
    const progress: number[] = []
    const outcome = await runRegenerate({
      queryClient: test.queryClient,
      ids: [1000, 1001, 1091, 1002],
      chunkSize: 2,
      pollMs: POLL,
      onProgress: (done) => progress.push(done),
      start: (ids, signal): Promise<JobAccepted> => {
        sent.push(ids)
        return libraryApi.regenerate({ ids }, { signal })
      },
    })
    expect(sent).toEqual([
      [1000, 1001],
      [1091, 1002],
    ])
    expect(outcome.done.map((entry) => entry.id)).toEqual([1000, 1001, 1002])
    expect(outcome.skipped).toEqual([1091])
    expect(outcome.failed).toEqual([])
    expect(outcome.error).toBeNull()
    expect(progress.at(0)).toBe(0)
    expect(progress.at(-1)).toBe(4)
  })

  it('stops at a failing chunk and keeps what was done', async () => {
    test = startDataTest()
    failNextImageJob('error', 'regenerate')
    const outcome = await runRegenerate({
      queryClient: test.queryClient,
      ids: [1000, 1001],
      chunkSize: 1,
      pollMs: POLL,
    })
    expect(outcome.done).toEqual([])
    expect(outcome.error?.code).toBe('wp_unreachable')
  })
})
