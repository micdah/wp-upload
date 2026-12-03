// The `system` feature (track B4): onboarding, the plugin-state screens and
// the banners row (offline, plugin update, Author, loading hairline).
// Boot and the shell import these exports directly: keep their names.
//
// Everything visible is a lazy chunk (plan §9's initial-chunk budget, D82):
// SystemBanners only decides whether anything is due, then loads the
// banners; the screens load only in their plugin states.

import { useIsFetching } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { isFirstViewLoad } from '../../core/data/system'
import { type CoreState, useCore } from '../../core/state'
import type { PluginScreenProps } from './screens/types'

const loadUi = () => import('./ui')
const LazyScreen = lazy(() =>
  loadUi().then((m) => ({ default: m.PluginScreen })),
)
const LazyBanners = lazy(() => loadUi().then((m) => ({ default: m.Banners })))

/**
 * A blocking plugin state: the onboarding (`missing`), or the `outdated`,
 * `too-new` and `forbidden` screens. Boot's Suspense shows its hairline
 * while the chunk loads.
 */
export function Onboarding(props: PluginScreenProps) {
  return <LazyScreen {...props} />
}

/** The same component: it picks the screen by `plugin.state`. */
export const PluginStateScreen = Onboarding

/** Something for the banners row besides the hairline (dismissals aside). */
const bannerDue = (state: CoreState) =>
  state.connectivity.state !== 'online' ||
  state.bootstrap?.plugin?.state === 'update-available' ||
  state.bootstrap?.site?.user.caps.editOthersPosts === false

export function SystemBanners() {
  const due = useCore(bannerDue)
  const loading = useIsFetching({ predicate: isFirstViewLoad }) > 0
  return due || loading ? (
    <Suspense fallback={null}>
      <LazyBanners loading={loading} />
    </Suspense>
  ) : null
}

export function register(): void {}
