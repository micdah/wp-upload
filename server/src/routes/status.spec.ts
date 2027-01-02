import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../config/wpClient.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/wpClient.ts')>()
  return { ...actual, refreshConnectionIfStale: vi.fn() }
})

import {
  connectionState,
  refreshConnectionIfStale,
} from '../config/wpClient.ts'
import { listenerFor } from '../lib/library/specSupport.ts'
import { statusRouter } from './status.ts'

// Plain describe: both tests read/reset the shared `connectionState` object
// and assert on the shared `refreshConnectionIfStale` spy across a real
// (async) supertest request cycle.
describe('GET /api/status', () => {
  const app = listenerFor(statusRouter)

  beforeEach(() => {
    Object.assign(connectionState, {
      connected: true,
      user: 'Jane',
      reason: null,
      lastCheckedAt: Date.now(),
    })
  })

  it('returns the current connection state', async () => {
    const res = await request(app).get('/api/status')

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ connected: true, user: 'Jane', reason: null })
  })

  it('triggers a stale-refresh check on every request', async () => {
    await request(app).get('/api/status')

    expect(refreshConnectionIfStale).toHaveBeenCalledTimes(1)
  })
})
