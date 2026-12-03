// Boot: the plugin check comes first (interaction-spec §13.7, system.md §9
// request 8). Only a usable plugin state renders the shell; every other
// state renders its own screen instead of covering the app.

import { lazy, Suspense, useLayoutEffect } from 'react'
import {
  PLUGIN_USABLE_STATES,
  type PluginState,
} from '../../../../../shared/library-api'
import { coreStore, useCore } from '../../core/state'
import { Onboarding, PluginStateScreen } from '../../features/system'
import { Shell } from '../../shell/Shell'
import { LoadingHairline } from '../screens/StateScreen'
import { ServerUnreachableScreen } from '../screens/screens'
import { useBootstrap } from './useBootstrap'

// Rare states: their screens load on demand (plan §9's initial-chunk budget).
// The plugin's screens are the system feature's own lazy chunk.
const loadBootScreens = () => import('../screens/bootScreens')
const WordPressUnreachableScreen = lazy(() =>
  loadBootScreens().then((m) => ({ default: m.WordPressUnreachableScreen })),
)
const AppPasswordRejectedScreen = lazy(() =>
  loadBootScreens().then((m) => ({ default: m.AppPasswordRejectedScreen })),
)

export function isUsablePluginState(state: PluginState): boolean {
  return (PLUGIN_USABLE_STATES as readonly PluginState[]).includes(state)
}

export function Boot() {
  return (
    <Suspense fallback={<LoadingHairline label='Loading the media library' />}>
      <BootState />
    </Suspense>
  )
}

function BootState() {
  const { data: bootstrap, status, refetch, isFetching } = useBootstrap()
  const stored = useCore((state) => state.bootstrap)

  // Into the core store before anything paints: commands' available() (e.g.
  // FileBird for the folders panel) read it from there. A layout effect's
  // update re-renders synchronously, before the browser paints.
  useLayoutEffect(() => {
    coreStore.getState().setBootstrap(bootstrap ?? null)
  }, [bootstrap])

  const retry = () => {
    void refetch()
  }
  // The plugin screens' Check again: the state bootstrap reports now.
  const checkPlugin = async (): Promise<PluginState | null> => {
    const result = await refetch()
    return result.isError ? null : (result.data?.plugin?.state ?? null)
  }

  if (status === 'pending') {
    return <LoadingHairline label='Loading the media library' />
  }
  if (status === 'error' || !bootstrap) {
    return <ServerUnreachableScreen onRetry={retry} />
  }
  if (bootstrap.wp.state === 'unreachable') {
    return (
      <WordPressUnreachableScreen
        message={bootstrap.wp.message}
        onRetry={retry}
        retrying={isFetching}
      />
    )
  }
  if (bootstrap.wp.state === 'auth_failed') {
    return (
      <AppPasswordRejectedScreen
        message={bootstrap.wp.message}
        onRetry={retry}
      />
    )
  }
  const plugin = bootstrap.plugin
  if (!plugin) {
    return <ServerUnreachableScreen onRetry={retry} />
  }
  if (plugin.state === 'missing') {
    return <Onboarding plugin={plugin} onCheck={checkPlugin} />
  }
  if (!isUsablePluginState(plugin.state)) {
    return <PluginStateScreen plugin={plugin} onCheck={checkPlugin} />
  }
  if (!bootstrap.site) {
    // A usable plugin always comes with `site` (server-api.md §7.1).
    return <ServerUnreachableScreen onRetry={retry} />
  }
  if (stored === null) {
    // The first pass, before the layout effect above has run: the shell's
    // first render must already see the bootstrap. Never painted.
    return null
  }
  return <Shell />
}
