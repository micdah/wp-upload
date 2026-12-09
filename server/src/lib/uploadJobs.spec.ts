import { describe, expect, it, vi } from 'vitest'
import {
  acquireSlot,
  fileIntoFolder,
  getActiveUploadCount,
  releaseSlot,
} from './uploadJobs.ts'

const CAP = 8 // env.uploadConcurrency default when UPLOAD_CONCURRENCY is unset

// Plain describe: every test here shares the module-scoped concurrency gate,
// so running them concurrently would race on its counters.
describe('acquireSlot / releaseSlot', () => {
  it('grants slots immediately while under the concurrency cap', async () => {
    await Promise.all([acquireSlot(), acquireSlot(), acquireSlot()])
    expect(getActiveUploadCount()).toBe(3)
    releaseSlot()
    releaseSlot()
    releaseSlot()
    expect(getActiveUploadCount()).toBe(0)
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
    expect(getActiveUploadCount()).toBe(0)
  })
})

describe('fileIntoFolder', () => {
  it('reports the folder once the item is filed', async () => {
    const fileInto = vi.fn(async () => {})
    await expect(fileIntoFolder(1, 40, fileInto)).resolves.toEqual({
      id: 40,
      assigned: true,
    })
    expect(fileInto).toHaveBeenCalledWith(1, 40)
  })

  it('reports why filing failed instead of throwing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fileInto = vi.fn(async () => {
      throw { status: 404, code: 'wpu_folder_not_found', message: 'Gone.' }
    })
    await expect(fileIntoFolder(1, 40, fileInto)).resolves.toEqual({
      id: 40,
      assigned: false,
      message: 'Gone.',
    })
  })

  it('falls back to a generic reason for an unexpected error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fileInto = vi.fn(async () => {
      throw new Error('boom')
    })
    await expect(fileIntoFolder(1, 40, fileInto)).resolves.toMatchObject({
      assigned: false,
      message: 'Could not file the upload into the FileBird folder.',
    })
  })
})
