import { backoffDelay } from '../../../core/data/connectivity'
import { secondsUntil } from '../shared/time'

/**
 * The offline banner's countdown: "Retrying in 15 s", "Still offline ·
 * retrying in 30 s" once a retry failed ("Still rejected · …" for the app
 * password), "Reconnecting…" while a probe runs or is due.
 */
export function retryLabel({
  probing,
  nextRetryAt,
  failures,
  now,
  reason,
}: {
  probing: boolean
  nextRetryAt: number | null
  failures: number
  now: number
  reason: string | null
}): string {
  if (probing) {
    return 'Reconnecting…'
  }
  if (nextRetryAt === null) {
    // The browser itself is offline: the poll resumes when it's back.
    return reason === 'browser_offline' ? 'Waiting for the network' : ''
  }
  // The poll arms its next try a moment after connectivity reports the
  // failure, so a tick taken in between would count a second too many.
  const seconds = Math.min(
    secondsUntil(nextRetryAt, now),
    backoffDelay(failures) / 1000,
  )
  if (seconds === 0) {
    return 'Reconnecting…'
  }
  if (failures <= 1) {
    return `Retrying in ${seconds} s`
  }
  return reason === 'wp_auth_failed'
    ? `Still rejected · retrying in ${seconds} s`
    : `Still offline · retrying in ${seconds} s`
}
