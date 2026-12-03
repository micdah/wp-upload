// The offline banner (system.md §3 `offline`): WordPress can't be reached,
// or (mid-session) rejected the app password. The rev poll owns the
// back-off (15 → 30 → 60 s, core/data/rev.ts); this only counts down to its
// next try (`nextRetryAt`) and offers a probe now. Disabling mutations is
// can()'s job.

import { Button } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useConnectivity } from '../../../core/data/connectivity'
import { coreStore, useCore } from '../../../core/state'
import { announce } from '../../../core/ui/announce'
import { LockIcon, OfflineIcon, RetryIcon } from '../../../core/ui/icons'
import { Banner } from './Banner'
import classes from './Banners.module.css'
import { nextProbeAt, retryConnection } from './probe'
import { retryLabel } from './retryLabel'

export const OFFLINE_ANNOUNCEMENT =
  'Can’t reach WordPress. Uploads and edits are paused.'
export const AUTH_FAILED_ANNOUNCEMENT =
  'WordPress rejected the app password. Uploads and edits are paused.'
export const BACK_ONLINE_ANNOUNCEMENT = 'Connected to WordPress again'

/**
 * The current time for the countdown to `target`, re-rendering every second
 * until then (display only: the rev poll does the retrying).
 */
function useNow(target: number | null): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    setNow(Date.now())
    if (target === null) {
      return
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [target])
  return now
}

export function OfflineBanner() {
  const queryClient = useQueryClient()
  const reason = useCore((state) => state.connectivity.reason)
  const authFailed = reason === 'wp_auth_failed'
  const { nextRetryAt, failures } = useConnectivity()
  const [probing, setProbing] = useState(false)
  const now = useNow(nextRetryAt)
  // The poll's own schedule; nextRetryAt alone can run up to 15 s late.
  const probeAt =
    nextRetryAt === null
      ? null
      : (nextProbeAt(queryClient, failures) ?? nextRetryAt)

  useEffect(() => {
    announce(authFailed ? AUTH_FAILED_ANNOUNCEMENT : OFFLINE_ANNOUNCEMENT)
  }, [authFailed])

  // The banner goes when the connection is back (or the shell unmounts,
  // which leaves the state as it was).
  useEffect(
    () => () => {
      if (coreStore.getState().connectivity.state === 'online') {
        announce(BACK_ONLINE_ANNOUNCEMENT)
      }
    },
    [],
  )

  const retry = async () => {
    setProbing(true)
    try {
      await retryConnection(queryClient)
    } finally {
      setProbing(false)
    }
    if (coreStore.getState().connectivity.state !== 'online') {
      announce(
        authFailed
          ? 'WordPress still rejects the app password'
          : 'Still offline',
      )
    }
  }

  return (
    <Banner
      kind='offline'
      tone='warn'
      label='Connection problem'
      icon={authFailed ? <LockIcon size={18} /> : <OfflineIcon size={18} />}
      actions={
        <>
          <span className={classes.meta} data-mm-retry-label=''>
            {retryLabel({
              probing,
              nextRetryAt: probeAt,
              failures,
              now,
              reason,
            })}
          </span>
          <Button
            type='button'
            size='xs'
            variant='default'
            leftSection={<RetryIcon size={14} aria-hidden />}
            onClick={() => {
              void retry()
            }}
          >
            Retry now
          </Button>
        </>
      }
    >
      {authFailed ? (
        <p className={classes.text}>
          <strong>WordPress rejected the app password.</strong> You’re browsing
          the copy loaded earlier; uploads and edits are paused. Ask an
          administrator to give this app a new Application Password.
        </p>
      ) : (
        <p className={classes.text}>
          <strong>Can’t reach WordPress.</strong> You’re browsing the copy
          loaded earlier; uploads and edits are paused until the connection is
          back.
        </p>
      )}
    </Banner>
  )
}
