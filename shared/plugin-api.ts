// Wire types of the companion plugin's `wp-upload/v1` REST namespace that the
// server's plugin client and the plugin contract tests need.
//
// The contract itself is docs/plugin-api.md. Where a
// plugin response is identical to the server's (collection, facets, folders,
// usage, trash summary, …), it is not repeated here: import it from
// library-api.ts. Same runtime rule as library-api.ts: dependency-free, types
// and `as const` lists only.

import type {
  BatchItemChange,
  BatchItemResult,
  DeleteItemResult,
  FileBirdInfo,
  ImageEditorConfig,
  ImageSizeDef,
  IndexStatus,
  ItemPerms,
  ItemUsage,
  MediaKind,
  OriginalFile,
  PluginFeature,
  RestoreItemResult,
  TrashConfig,
  UploadConfig,
  UsageResponse,
  WpUser,
} from './library-api.ts'

/** The plugin's REST namespace. */
export const PLUGIN_NAMESPACE = 'wp-upload/v1'

/** The plugin's slug and main file name. */
export const PLUGIN_SLUG = 'wp-upload-companion'

export const PLUGIN_INSTALL_MODES = ['plugin', 'mu-plugin'] as const
export type PluginInstallMode = (typeof PLUGIN_INSTALL_MODES)[number]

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

/**
 * `GET /info`. The shape is frozen across every plugin version: fields are
 * only ever added. `plugin`, `version`, `api` and `features` are always the
 * first thing a consumer reads, so any build, even an incompatible one, can be
 * identified.
 */
export interface PluginInfo {
  plugin: 'wp-upload-companion'
  /** `WPU_VERSION`, semver */
  version: string
  /** `WPU_API`, `major.minor` */
  api: string
  features: string[]
  install: PluginInstallMode
  wpVersion: string
  user: WpUser
  filebird: FileBirdInfo | null
  trash: TrashConfig
  /** `maxBytes` here is WordPress's own `wp_max_upload_size()` */
  upload: UploadConfig
  imageSizes: ImageSizeDef[]
  imageEditor: ImageEditorConfig
  index: IndexStatus
  rev: string
}

/** `data` of the 403 `wpu_forbidden` answer to `GET /info`. */
export interface PluginForbiddenData {
  status: 403
  plugin: 'wp-upload-companion'
  version: string
  api: string
}

/** A WordPress REST error body (`WP_Error` serialised by core). */
export interface WpRestError {
  code: string
  message: string
  data?: { status?: number; [key: string]: unknown } | null
}

/** Envelope of every per-item mutation route of the plugin. */
export interface PluginBatchEnvelope<Result> {
  rev: string
  results: Result[]
  /**
   * Ids not processed because the request's time budget ran out, in request
   * order. Send them again. Usually empty.
   */
  remaining: number[]
}

/** `POST /media/batch` body. */
export interface PluginMediaBatchRequest {
  items: BatchItemChange[]
}

export type PluginMediaBatchResponse = PluginBatchEnvelope<BatchItemResult>
export type PluginDeleteResponse = PluginBatchEnvelope<DeleteItemResult>
export type PluginRestoreResponse = PluginBatchEnvelope<RestoreItemResult>

/** `POST /trash/empty` body. */
export interface PluginEmptyTrashRequest {
  budgetMs?: number
}

/** Result of every image operation route. */
export interface PluginImageOpResponse {
  rev: string
  id: number
  modifiedAt: string
  width: number
  height: number
  mime: string
  sizesRegenerated: number
  urlChanged: boolean
  edited: boolean
  undoable: boolean
  restorable: boolean
}

/** The multipart field that carries an upload's token to `POST /wp/v2/media`. */
export const UPLOAD_TOKEN_FIELD = 'meta[_wpu_upload_token]'

/** `GET /media/by-upload-token/{token}` (feature `upload-token`). */
export interface PluginUploadTokenMatch {
  id: number
  /** the item's post status, e.g. `inherit`, or `trash` */
  status: string
}

/** `POST /maintenance/step` body. */
export interface PluginMaintenanceRequest {
  budgetMs?: number
}

export interface PluginMaintenanceResponse {
  rev: string
  /** another step holds the lock; nothing was done */
  locked: boolean
  /** rows (re)indexed in this step */
  did: { media: number; usage: number; folders: number }
  /** call again: something is left to do */
  more: boolean
  index: IndexStatus
}

/**
 * `/usage` as the plugin answers it. Builds before `unreadable` existed list
 * those posts as "Private post" refs instead and don't send the field.
 */
export interface PluginUsageResponse extends Omit<UsageResponse, 'items'> {
  items: Array<Omit<ItemUsage, 'unreadable'> & { unreadable?: number }>
}

/**
 * The `wpu` field the plugin adds to every attachment in `/wp/v2/media`
 * (context `view` and `edit`). It is `null` for users without
 * `upload_files`.
 */
export interface WpuField {
  kind: MediaKind
  /** same numbers as the collection rows */
  width: number
  height: number
  filesize: number | null
  folder: number | null
  perms: ItemPerms
  trashedAt: string | null
  duration: number | null
  pages: number | null
  poster: { url: string; width: number; height: number } | null
  original: OriginalFile | null
  raw: { title: string; caption: string; description: string }
  /** `post_author` and its display name; `{id: 0, name: ''}` when there is none */
  author: { id: number; name: string }
  edited: boolean
  editedAt: string | null
  undoable: boolean
  restorable: boolean
  sizesPending: boolean
  usageCount: number | null
}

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
