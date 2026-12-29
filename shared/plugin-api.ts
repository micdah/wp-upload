// The companion plugin's API: constants, and the types inferred from the
// schemas in schemas/plugin.ts. Like library-api.ts, importing this at runtime
// brings in no dependency. The contract itself is docs/plugin-api.md.

import type { PluginFeature } from './constants.ts'
import type { WpuField } from './schemas/plugin.ts'

export type * from './schemas/plugin.ts'

/** The plugin's REST namespace. */
export const PLUGIN_NAMESPACE = 'wp-upload/v1'

/** The plugin's slug and main file name. */
export const PLUGIN_SLUG = 'wp-upload-companion'

/**
 * Optional plugin features the app can use (non-blocking check): without
 * one, bootstrap reports `update-available` with `missingFeatures`.
 */
export const PLUGIN_FEATURES_OPTIONAL = [
  'facets-controls',
] as const satisfies readonly PluginFeature[]

/** bootstrap's message for missing optional features (`{features}`: their list). */
export const PLUGIN_FEATURES_MISSING_MESSAGE =
  'The companion plugin lacks features this app can use ({features}). ' +
  'Update it to get them.'

/** The multipart field that carries an upload's token to `POST /wp/v2/media`. */
export const UPLOAD_TOKEN_FIELD = 'meta[_wpu_upload_token]'

/** Keys of the `wpu` field, in order, and the plugin's provider that fills each. */
export const WPU_FIELD_PROVIDERS = {
  kind: 'core',
  width: 'core',
  height: 'core',
  filesize: 'core',
  folder: 'core',
  perms: 'core',
  trashedAt: 'core',
  duration: 'core',
  pages: 'core',
  poster: 'core',
  original: 'core',
  raw: 'core',
  author: 'core',
  edited: 'editState',
  editedAt: 'editState',
  undoable: 'editState',
  restorable: 'editState',
  sizesPending: 'editState',
  usageCount: 'usageCount',
} as const satisfies Record<keyof WpuField, 'core' | 'editState' | 'usageCount'>
