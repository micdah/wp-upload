import { describe, expect, it } from 'vitest'
import { acquireSlot, activeSlotCount, releaseSlot } from './concurrency.ts'

const CAP = 8 // env.uploadConcurrency default when UPLOAD_CONCURRENCY is unset

// Plain describe: every test here shares the module-scoped concurrency budget,
// so running them concurrently would race on its counters.
describe('acquireSlot / releaseSlot', () => {
  it('grants slots immediately while under the concurrency cap', async () => {
    await Promise.all([acquireSlot(), acquireSlot(), acquireSlot()])
    expect(activeSlotCount()).toBe(3)
    releaseSlot()
    releaseSlot()
    releaseSlot()
    expect(activeSlotCount()).toBe(0)
  })

  it('queues an acquire once the cap is reached, and releases it on the next free slot', async () => {
    for (let i = 0; i < CAP; i++) await acquireSlot()

    let queuedResolved = false
    const queued = acquireSlot().then(() => {
      queuedResolved = true
    })

    await Promise.resolve()
    expect(queuedResolved).toBe(false)

    releaseSlot()
    await queued
    expect(queuedResolved).toBe(true)

    // The release above closed one of the original 8 acquisitions and
    // handed it straight to the queued one, so `CAP` outstanding slots
    // (not `CAP - 1`) still need releasing to return to baseline.
    for (let i = 0; i < CAP; i++) releaseSlot()
    expect(activeSlotCount()).toBe(0)
  })
})
