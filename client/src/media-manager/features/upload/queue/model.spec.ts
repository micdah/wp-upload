import { describe, expect, it } from 'vitest'
import {
  allSucceeded,
  computeUploadStats,
  hasTile,
  overallProgress,
  settled,
  trayHeading,
  trayOrder,
  type UploadEntry,
  type UploadStatus,
} from './model'

let sequence = 0

function entry(
  status: UploadStatus,
  patch: Partial<UploadEntry> = {},
): UploadEntry {
  sequence += 1
  return {
    key: `upload-${sequence}`,
    batch: 1,
    file: new File(['x'], `file-${sequence}.jpg`),
    name: `file-${sequence}.jpg`,
    size: 1000,
    kind: 'image',
    folder: 0,
    status,
    progress: 0,
    error: null,
    retryable: status !== 'rejected',
    jobId: null,
    processingSince: null,
    matches: [],
    itemId: null,
    result: null,
    previewUrl: null,
    ...patch,
  }
}

function heading(...statuses: UploadStatus[]): string {
  return trayHeading(computeUploadStats(statuses.map((s) => entry(s)))).title
}

describe('tray counts (uploadStats)', () => {
  it('buckets every status, rejections outside the file count', () => {
    const stats = computeUploadStats(
      (
        [
          'rejected',
          'checking',
          'duplicate',
          'queued',
          'uploading',
          'waiting',
          'processing',
          'success',
          'error',
          'skipped',
        ] as const
      ).map((status) => entry(status)),
    )
    expect(stats).toEqual({
      files: 9,
      checking: 1,
      duplicate: 1,
      queued: 1,
      uploading: 1,
      waiting: 1,
      processing: 1,
      uploaded: 1,
      skipped: 1,
      failed: 1,
      rejected: 1,
      bytes: 9000,
    })
  })

  it('reads "Uploading n of m", then "Processing", then done or failed', () => {
    expect(heading('success', 'uploading', 'queued', 'queued', 'queued')).toBe(
      'Uploading 2 of 5',
    )
    expect(heading('processing', 'waiting', 'success')).toBe(
      'Processing 2 of 3',
    )
    expect(heading('success', 'duplicate', 'duplicate')).toBe(
      '2 waiting for you',
    )
    expect(heading('success', 'success', 'error', 'rejected')).toBe(
      '2 uploaded · 2 failed',
    )
    expect(heading('error')).toBe('1 upload failed')
    expect(heading('success', 'skipped')).toBe('Done · 1 uploaded')
  })

  it('may hide only when everything succeeded or was skipped', () => {
    const stats = (...statuses: UploadStatus[]) =>
      computeUploadStats(statuses.map((status) => entry(status)))
    expect(allSucceeded(stats('success', 'skipped'))).toBe(true)
    expect(allSucceeded(stats('success', 'rejected'))).toBe(false)
    expect(allSucceeded(stats('success', 'duplicate'))).toBe(false)
    expect(allSucceeded(stats('success', 'processing'))).toBe(false)
    expect(allSucceeded(stats())).toBe(false)
    expect(settled(stats('success', 'error', 'duplicate'))).toBe(true)
    expect(settled(stats('success', 'waiting'))).toBe(false)
  })
})

describe('tray order and progress', () => {
  it('puts rows waiting for the user first, then the newest batch in pick order', () => {
    const rows = [
      entry('success', { batch: 1, name: 'a' }),
      entry('error', { batch: 1, name: 'b' }),
      entry('queued', { batch: 2, name: 'c' }),
      entry('uploading', { batch: 2, name: 'd' }),
      entry('duplicate', { batch: 2, name: 'e' }),
      entry('rejected', { batch: 3, name: 'f' }),
    ]
    expect(trayOrder(rows).map((row) => row.name)).toEqual([
      'f',
      'e',
      'b',
      'c',
      'd',
      'a',
    ])
  })

  it('weighs transfers 90 % and processing the rest', () => {
    expect(
      overallProgress([
        entry('uploading', { progress: 0.5 }),
        entry('processing'),
        entry('success'),
        entry('rejected'),
      ]),
    ).toBeCloseTo((0.45 + 0.9 + 1) / 3)
    expect(overallProgress([])).toBe(1)
  })

  it('shows a pending tile for everything WordPress doesn’t have yet', () => {
    expect(
      (
        [
          'checking',
          'duplicate',
          'queued',
          'uploading',
          'waiting',
          'processing',
          'error',
        ] as const
      ).every(hasTile),
    ).toBe(true)
    expect((['rejected', 'success', 'skipped'] as const).some(hasTile)).toBe(
      false,
    )
  })
})
