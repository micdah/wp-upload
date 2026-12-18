// The offline banner's view of the rev poll (core/data/rev.ts), which owns
// the back-off; nothing here schedules a retry of its own.

import type { QueryClient } from '@tanstack/react-query'
import { backoffDelay } from '../../../core/data/connectivity'
import { libraryKeys } from '../../../core/data/keys'

/**
 * "Retry now": refetches the rev poll's query, a probe whose success brings
 * the app back online (connectivity.ts). A probe already in flight is
 * joined, not restarted. Nothing happens without a rev poll.
 */
export function retryConnection(queryClient: QueryClient): Promise<void> {
  return queryClient.refetchQueries(
    { queryKey: libraryKeys.rev(), type: 'active' },
    { cancelRefetch: false },
  )
}

/**
 * When the rev poll really probes next, for the countdown: TanStack arms
 * its interval at each fetch, with the back-off of that moment. A read that
 * fails without being a probe moves connectivity's `nextRetryAt`, not the
 * poll. Null without a rev poll.
 */
export function nextProbeAt(
  queryClient: QueryClient,
  failures: number,
): number | null {
  const state = queryClient.getQueryState(libraryKeys.rev())
  if (!state) {
    return null
  }
  const failed = state.errorUpdatedAt > state.dataUpdatedAt
  return (
    Math.max(state.dataUpdatedAt, state.errorUpdatedAt) +
    backoffDelay(failed ? failures : 0)
  )
}
