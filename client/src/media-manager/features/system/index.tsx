// The `system` feature (track B4): onboarding, the plugin-state screens, the
// banners row (offline, plugin update, Author, loading hairline) and the
// toolbar's plugin update icon (D94).
// Boot and the shell import these exports directly: keep their names.
//
// Everything visible is a lazy chunk (plan §9's initial-chunk budget, D82):
// SystemBanners only decides whether anything is due, then loads the
// banners; the screens load only in their plugin states.

import { lazy, Suspense } from 'react'
import { useFirstViewLoading } from '../../core/data/system'
import { type CoreState, useCore } from '../../core/state'
import { loadUi } from './load'
import type { PluginScreenProps } from './screens/types'
import {
  UPDATE_LABEL,
  UpdateButton,
  UpdateIcon,
  usePluginUpdate,
} from './update/UpdateButton'

export { UPDATE_LABEL, UpdateIcon, usePluginUpdate }

const LazyScreen = lazy(() =>
  loadUi().then((m) => ({ default: m.PluginScreen })),
)
const LazyBanners = lazy(() => loadUi().then((m) => ({ default: m.Banners })))
const LazyUpdateDialog = lazy(() =>
  loadUi().then((m) => ({ default: m.UpdateDialog })),
)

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
  const loading = useFirstViewLoading()
  return due || loading ? (
    <Suspense fallback={null}>
      <LazyBanners loading={loading} />
    </Suspense>
  ) : null
}

/** The toolbar's update icon (D94), while there is an update; not on a phone. */
export function PluginUpdateButton({ className }: { className?: string }) {
  return usePluginUpdate() ? <UpdateButton className={className} /> : null
}

/** The update's content as a modal: the phone's More menu opens it. */
export function PluginUpdateDialog({ onClose }: { onClose: () => void }) {
  return (
    <Suspense fallback={null}>
      <LazyUpdateDialog onClose={onClose} />
    </Suspense>
  )
}

export function register(): void {}
