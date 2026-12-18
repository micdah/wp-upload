import { describe, expect, it } from 'vitest'
import {
  bootstrapPluginOutdated,
  bootstrapPluginUpdateAvailable,
} from '../../../../../shared/fixtures/bootstrap'
import type { PluginStatus } from '../../../../../shared/library-api'
import { updateKey } from './banners/dismissal'
import { retryLabel } from './banners/retryLabel'
import {
  bundleIsNewer,
  installedVersion,
  missingFeaturesText,
  requiredApi,
} from './shared/plugin'
import { clockTime, secondsUntil } from './shared/time'

const outdated = bootstrapPluginOutdated.plugin as PluginStatus
const updateAvailable = bootstrapPluginUpdateAvailable.plugin as PluginStatus

describe('retryLabel', () => {
  const base = {
    probing: false,
    nextRetryAt: 20_000,
    failures: 1,
    now: 5_000,
    reason: 'wp_unreachable',
  }

  it('counts down to the rev poll’s next try', () => {
    expect(retryLabel(base)).toBe('Retrying in 15 s')
    expect(retryLabel({ ...base, now: 5_001 })).toBe('Retrying in 15 s')
    expect(retryLabel({ ...base, now: 19_100 })).toBe('Retrying in 1 s')
  })

  it('never counts more than the back-off, from a tick taken before the try was armed', () => {
    expect(retryLabel({ ...base, now: 4_999 })).toBe('Retrying in 15 s')
    expect(
      retryLabel({ ...base, failures: 2, nextRetryAt: 35_000, now: 4_000 }),
    ).toBe('Still offline · retrying in 30 s')
  })

  it('says it is still offline once a retry failed', () => {
    expect(retryLabel({ ...base, failures: 2, nextRetryAt: 35_000 })).toBe(
      'Still offline · retrying in 30 s',
    )
  })

  it('says it is reconnecting while a probe runs or is due', () => {
    expect(retryLabel({ ...base, probing: true })).toBe('Reconnecting…')
    expect(retryLabel({ ...base, now: 20_000 })).toBe('Reconnecting…')
    expect(retryLabel({ ...base, now: 25_000 })).toBe('Reconnecting…')
  })

  it('keeps the rejected app password’s own wording', () => {
    expect(retryLabel({ ...base, failures: 2, reason: 'wp_auth_failed' })).toBe(
      'Still rejected · retrying in 15 s',
    )
  })

  it('waits for the network while the browser is offline', () => {
    expect(
      retryLabel({ ...base, nextRetryAt: null, reason: 'browser_offline' }),
    ).toBe('Waiting for the network')
    expect(retryLabel({ ...base, nextRetryAt: null })).toBe('')
  })
})

describe('time', () => {
  it('formats the check time as HH:MM', () => {
    expect(clockTime(new Date(2026, 11, 2, 14, 5, 59))).toBe('14:05')
    expect(clockTime(new Date(2026, 11, 2, 9, 0))).toBe('09:00')
  })

  it('rounds the seconds left up and never below zero', () => {
    expect(secondsUntil(15_000, 0)).toBe(15)
    expect(secondsUntil(15_000, 1)).toBe(15)
    expect(secondsUntil(15_000, 14_001)).toBe(1)
    expect(secondsUntil(15_000, 16_000)).toBe(0)
  })
})

describe('plugin wording', () => {
  it('names missing optional features in the user’s terms', () => {
    expect(missingFeaturesText([])).toBeNull()
    expect(missingFeaturesText(['facets-controls'])).toBe(
      'The companion plugin lacks features this app can use (filter counts ' +
        'that follow the other active filters). Update it to get them.',
    )
    // A feature this build has no words for keeps its name.
    expect(missingFeaturesText(['facets-controls', 'future-thing'])).toContain(
      'active filters, future-thing)',
    )
  })

  it('describes the installed and required versions', () => {
    expect(installedVersion(outdated)).toBe('1.0.3 (API 1.1)')
    expect(installedVersion({ ...outdated, api: null })).toBe('1.0.3')
    expect(installedVersion({ ...outdated, version: null })).toBe('unknown')
    expect(requiredApi(outdated)).toBe('API 1.2 or newer')
  })

  it('knows whether the bundled zip is newer', () => {
    expect(bundleIsNewer(updateAvailable)).toBe(true)
    expect(
      bundleIsNewer({
        ...updateAvailable,
        bundled: {
          ...bootstrapPluginOutdated.plugin.bundled,
          version: '1.0.0',
        },
      }),
    ).toBe(false)
    expect(bundleIsNewer({ ...updateAvailable, bundled: null })).toBe(false)
  })

  it('compares versions by semver, not as strings', () => {
    const withVersions = (installed: string | null, bundled: string) => ({
      ...updateAvailable,
      version: installed,
      bundled: { ...bootstrapPluginOutdated.plugin.bundled, version: bundled },
    })
    expect(bundleIsNewer(withVersions('1.0.9', '1.0.10'))).toBe(true)
    expect(bundleIsNewer(withVersions('1.2.0', '1.1.9'))).toBe(false)
    // An installed build newer than the bundle (missing features only).
    expect(bundleIsNewer(withVersions('1.0.0-dev.6', '1.0.0'))).toBe(false)
    expect(bundleIsNewer(withVersions('2.0.0', '1.9.0'))).toBe(false)
    expect(bundleIsNewer(withVersions(null, '1.0.0'))).toBe(true)
  })
})

describe('updateKey', () => {
  it('remembers a dismissal by the bundled version', () => {
    expect(updateKey('1.0.1', '1.0.0')).toBe('1.0.1')
    expect(updateKey('1.0.2', '1.0.0')).not.toBe(updateKey('1.0.1', '1.0.0'))
  })

  it('falls back to the installed version without a bundled zip', () => {
    expect(updateKey(null, '1.0.0')).toBe('installed-1.0.0')
    expect(updateKey(null, null)).toBe('installed-unknown')
  })
})
