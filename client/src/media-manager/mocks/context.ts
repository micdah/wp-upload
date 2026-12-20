// The running mock: settings, the fake library, the fake session and the
// network state. One context is current at a time; route handlers (core and
// per-feature, mocks/handlers/<feature>.ts) read it with `mockContext()` at
// request time, so a scenario switch or a test reset needs no new handlers.

import {
  authorUser,
  bootstrapByPluginState,
  bootstrapWpAuthFailed,
  bootstrapWpUnreachable,
  editorUser,
  siteInfo,
} from '../../../../shared/fixtures'
import type {
  Bootstrap,
  FileBirdInfo,
  PluginStatus,
} from '../../../../shared/library-api'
import {
  PLUGIN_FEATURES_MISSING_MESSAGE,
  PLUGIN_FEATURES_OPTIONAL,
} from '../../../../shared/plugin-api'
import type { MediaUrls } from './fake/dto'
import { generateDataset } from './fake/generate'
import { FakeLibrary } from './fake/library'
import type { RenderImage } from './fake/render'
import { FAKE_USERS, sampleDataset } from './fake/seed'
import type { FakeDataset } from './fake/types'
import { DEFAULT_SETTINGS, type MockSettings } from './scenarios'

export interface MockEnvironment {
  /** absolute, ends with `/`: where the media route answers */
  mediaBase: string
  /** the fake WordPress site (links only) */
  siteUrl?: string
  samples?: MediaUrls['samples']
  clock?: () => number
  /** draws image edits into uploaded files (default: the browser's canvas) */
  renderImage?: RenderImage
}

export interface MockContext {
  settings: MockSettings
  library: FakeLibrary
  session: { loggedIn: boolean; username: string }
  /** `auto` follows `settings.offlineAfterMs`; tests force the others */
  network: 'auto' | 'online' | 'offline'
  startedAt: number
  now: () => number
}

const FILEBIRD_VERSION = '6.5.9'

function filebirdInfo(mode: MockSettings['filebird']): FileBirdInfo | null {
  switch (mode) {
    case 'none':
      return null
    case 'inactive':
      return {
        active: false,
        version: FILEBIRD_VERSION,
        pro: false,
        perUser: false,
      }
    case 'pro':
      return {
        active: true,
        version: FILEBIRD_VERSION,
        pro: true,
        perUser: false,
      }
    case 'per-user':
      return {
        active: true,
        version: FILEBIRD_VERSION,
        pro: false,
        perUser: true,
      }
    default:
      return {
        active: true,
        version: FILEBIRD_VERSION,
        pro: false,
        perUser: false,
      }
  }
}

function dataset(settings: MockSettings, now: number): FakeDataset {
  switch (settings.library) {
    case 'empty':
      return { items: [], folders: [], posts: [], users: FAKE_USERS }
    case 'large': {
      const generated = generateDataset({ items: settings.largeCount })
      return { ...generated, users: FAKE_USERS }
    }
    default:
      return sampleDataset({ withTrash: settings.trash, now })
  }
}

export function createMockContext(
  settings: MockSettings = DEFAULT_SETTINGS,
  environment: MockEnvironment,
): MockContext {
  const now = environment.clock ?? Date.now
  const pluginFixture = bootstrapByPluginState[settings.plugin].plugin
  const library = new FakeLibrary({
    dataset: dataset(settings, now()),
    user: settings.user === 'author' ? authorUser : editorUser,
    filebird: filebirdInfo(settings.filebird),
    trash: { ...siteInfo.trash, enabled: settings.trash },
    upload: siteInfo.upload,
    imageSizes: siteInfo.imageSizes,
    imageEditor: siteInfo.imageEditor,
    indexing: settings.indexing,
    features: pluginFeatures(pluginFixture?.features ?? [], settings),
    urls: {
      mediaBase: environment.mediaBase,
      images: settings.images,
      samples: environment.samples,
      siteUrl: environment.siteUrl ?? 'https://example.com/',
    },
    clock: now,
    jobSpeed: settings.jobSpeed,
    renderImage: environment.renderImage,
  })
  return {
    settings,
    library,
    session: { loggedIn: true, username: 'dev' },
    network: 'auto',
    startedAt: now(),
    now,
  }
}

let current: MockContext | null = null

export function setMockContext(context: MockContext | null): void {
  current = context
}

/** The running mock. Handlers call this per request. */
export function mockContext(): MockContext {
  if (!current) {
    throw new Error('The mock backend is not started (setMockContext).')
  }
  return current
}

/** WordPress is unreachable right now. */
export function isOffline(context: MockContext): boolean {
  if (context.network !== 'auto') {
    return context.network === 'offline'
  }
  const after = context.settings.offlineAfterMs
  return after !== null && context.now() - context.startedAt >= after
}

/** The plugin status the scenario reports. */
export function pluginStatus(context: MockContext): PluginStatus | null {
  const plugin = bootstrapByPluginState[context.settings.plugin].plugin
  if (!plugin) {
    return null
  }
  const features = pluginFeatures(plugin.features, context.settings)
  const missingFeatures = PLUGIN_FEATURES_OPTIONAL.filter(
    (feature) => !features.includes(feature),
  )
  const usable = plugin.state === 'ok' || plugin.state === 'update-available'
  if (missingFeatures.length === 0 || !usable) {
    return { ...plugin, features }
  }
  // As the server reports missing optional features
  // (server/src/routes/library/bootstrap.ts); a newer bundled plugin keeps
  // its own message.
  return {
    ...plugin,
    features,
    missingFeatures,
    ...(plugin.state === 'ok' && {
      state: 'update-available',
      message: PLUGIN_FEATURES_MISSING_MESSAGE.replace(
        '{features}',
        missingFeatures.join(', '),
      ),
    }),
  }
}

/** The fixture's features; `no-facets-controls` plays a plugin without faceted counts. */
function pluginFeatures(
  fixture: readonly string[],
  settings: MockSettings,
): string[] {
  if (settings.facetsControls !== false) {
    return [...fixture]
  }
  return fixture.filter((feature) => feature !== 'facets-controls')
}

/** `GET bootstrap` for the current scenario and library state. */
export function bootstrapFor(context: MockContext): Bootstrap {
  if (context.settings.wp === 'unreachable' || isOffline(context)) {
    return bootstrapWpUnreachable
  }
  if (context.settings.wp === 'auth_failed') {
    return bootstrapWpAuthFailed
  }
  const plugin = pluginStatus(context)
  const usable = plugin?.state === 'ok' || plugin?.state === 'update-available'
  return {
    wp: { state: 'ok', message: null },
    plugin,
    site: usable ? context.library.siteInfo() : null,
    rev: usable ? context.library.rev : null,
  }
}
