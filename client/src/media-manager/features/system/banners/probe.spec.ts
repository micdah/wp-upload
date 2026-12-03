import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  OFFLINE_BACKOFF_MS,
  REV_POLL_MS,
} from '../../../core/data/connectivity'
import { libraryKeys } from '../../../core/data/keys'
import { nextProbeAt, retryConnection } from './probe'

const REV = libraryKeys.rev()

let client: QueryClient

afterEach(() => {
  client?.clear()
})

describe('nextProbeAt', () => {
  it('is null without a rev poll', () => {
    client = new QueryClient()
    expect(nextProbeAt(client, 1)).toBeNull()
  })

  it('follows the poll’s last fetch, not a later failed read', () => {
    client = new QueryClient()
    client.setQueryData(REV, { rev: '1' }, { updatedAt: 1_000 })
    // The poll succeeded at 1 s; a read failing later doesn't move it.
    expect(nextProbeAt(client, 1)).toBe(1_000 + REV_POLL_MS)
  })

  it('backs off from the last failed probe', async () => {
    client = new QueryClient()
    client.setQueryData(REV, { rev: '1' }, { updatedAt: 1_000 })
    await client
      .fetchQuery({
        queryKey: REV,
        queryFn: () => Promise.reject(new Error('offline')),
        retry: false,
      })
      .catch(() => {})
    const errorAt = client.getQueryState(REV)?.errorUpdatedAt
    expect(nextProbeAt(client, 2)).toBe((errorAt ?? 0) + OFFLINE_BACKOFF_MS[1])
  })
})

describe('retryConnection', () => {
  it('refetches the active rev poll, joining a probe in flight', async () => {
    client = new QueryClient()
    const queryFn = vi.fn(async () => ({ rev: '1' }))
    const observer = new QueryObserver(client, {
      queryKey: REV,
      queryFn,
    })
    const unsubscribe = observer.subscribe(() => {})
    await vi.waitFor(() =>
      expect(observer.getCurrentResult().status).toBe('success'),
    )
    await Promise.all([retryConnection(client), retryConnection(client)])
    expect(queryFn).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('does nothing without a rev poll (the shell is gone)', async () => {
    client = new QueryClient()
    await expect(retryConnection(client)).resolves.toBeUndefined()
  })
})
