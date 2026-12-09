// Texts of the editor's outcomes that don't need the app: why something
// failed, and what Regenerate says for several images.

import type { ApiError } from '../../../../../shared/library-api'
import type { RegenerateOutcome } from '../../core/data/editor'
import { plural } from '../../core/ui/announce'
import type { ToastTone } from '../../core/ui/toast'

const CONNECTIVITY = new Set([
  'wp_unreachable',
  'wp_timeout',
  'network_error',
  'wp_unexpected_response',
])

/** Why something failed, as a sentence. */
export function reasonOf(error: ApiError): string {
  if (CONNECTIVITY.has(error.code)) {
    return 'WordPress didn’t respond.'
  }
  if (error.code === 'wpu_locked') {
    return 'Another change to this image is still running. Try again in a moment.'
  }
  const message = error.message.trim()
  return message.endsWith('.') ? message : `${message}.`
}

function count(value: number): string {
  return value.toLocaleString('en')
}

/**
 * "Thumbnails regenerated for 4 of 5 images (38 sizes) · 1 failed (…)":
 * `requested` counts every image asked for, `notAllowed` those the user may
 * not regenerate (reported as skipped).
 */
export function regenerateSummary(
  outcome: RegenerateOutcome,
  requested: number,
  notAllowed: number,
): { message: string; tone: ToastTone } {
  const done = outcome.done.length
  const sizes = outcome.done.reduce(
    (sum, entry) => sum + entry.sizesRegenerated,
    0,
  )
  const images =
    done === requested
      ? plural(done, 'image')
      : `${count(done)} of ${plural(requested, 'image')}`
  const parts = [
    done === 0
      ? 'No thumbnails regenerated'
      : `Thumbnails regenerated for ${images} (${plural(sizes, 'size')})`,
  ]
  const skipped = outcome.skipped.length + notAllowed
  if (skipped > 0) {
    parts.push(`${count(skipped)} skipped`)
  }
  if (outcome.failed.length > 0) {
    const first = outcome.failed[0]?.error
    parts.push(
      `${count(outcome.failed.length)} failed${first ? ` (${reasonOf(first).replace(/\.$/, '')})` : ''}`,
    )
  }
  if (outcome.lost.length > 0) {
    parts.push(`${count(outcome.lost.length)} unknown`)
  }
  if (outcome.error) {
    parts.push(`stopped: ${reasonOf(outcome.error).replace(/\.$/, '')}`)
  }
  const clean =
    outcome.failed.length === 0 &&
    outcome.lost.length === 0 &&
    outcome.error === null
  return {
    message: parts.join(' · '),
    tone:
      clean && done > 0 ? 'success' : clean || done > 0 ? 'warning' : 'error',
  }
}
