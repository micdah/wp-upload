// Constants of the API contract, and the types that are lists of them.
//
// The client imports these at runtime, so this file has no dependencies: a
// zod import here would put zod in the client's bundle (ADR 0023).

import type { WpuField } from './schemas/plugin.ts'

// ---------------------------------------------------------------------------
// Media kinds and filters
// ---------------------------------------------------------------------------

/**
 * What kind of thing an item is, derived from its MIME type (see
 * docs/plugin-api.md "Media kinds"). The position in this list is the numeric
 * `kind` code used in collection rows, so the order is frozen: new kinds are
 * appended, and consumers treat unknown codes as `other`.
 */
export const MEDIA_KINDS = [
  'image',
  'svg',
  'video',
  'audio',
  'document',
  'archive',
  'other',
] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

/** Kinds that have alt text and count for the "missing alt" filter. */
export const IMAGE_LIKE_KINDS = ['image', 'svg'] as const

/** The `type` URL/query parameter. */
export const TYPE_FILTERS = ['image', 'video', 'audio', 'document'] as const
export type TypeFilter = (typeof TYPE_FILTERS)[number]

/** Which kinds each `type` filter matches. */
export const TYPE_FILTER_KINDS = {
  image: ['image', 'svg'],
  video: ['video'],
  audio: ['audio'],
  document: ['document', 'archive', 'other'],
} as const satisfies Record<TypeFilter, readonly MediaKind[]>

/** The `sort` parameter. The first entry is the default. */
export const SORT_KEYS = [
  'date-desc',
  'date-asc',
  'title-asc',
  'name-asc',
  'size-desc',
  'size-asc',
  'dimensions-desc',
  'type-asc',
] as const
export type SortKey = (typeof SORT_KEYS)[number]
export const DEFAULT_SORT = 'date-desc' satisfies SortKey

/** The `size` filter: strictly larger than this many bytes (decimal MB). */
export const SIZE_FILTER_BYTES = {
  gt1: 1_000_000,
  gt5: 5_000_000,
} as const
export const SIZE_FILTERS = ['gt1', 'gt5'] as const
export type SizeFilter = (typeof SIZE_FILTERS)[number]

/**
 * The `orient` filter. With r = width / height: landscape r > 1.1,
 * portrait r < 0.9, square otherwise. Items with an unknown dimension
 * (width or height 0) never match any orientation.
 */
export const ORIENTATIONS = ['landscape', 'portrait', 'square'] as const
export type Orientation = (typeof ORIENTATIONS)[number]
export const ORIENTATION_RATIO = {
  landscapeAbove: 1.1,
  portraitBelow: 0.9,
} as const

/** The `alt` filter has one value. */
export const ALT_FILTERS = ['missing'] as const
export type AltFilter = (typeof ALT_FILTERS)[number]

/** `month` is `YYYY-MM`, in the site's time zone (like wp-admin). */
export const MONTH_PATTERN = '^[0-9]{4}-(0[1-9]|1[0-2])$'

/**
 * The `folder` parameter as it appears in URLs: `all` (default), `trash`,
 * `0` (Uncategorized) or a positive folder id.
 */
export const FOLDER_PARAM_PATTERN = '^(all|trash|0|[1-9][0-9]*)$'

/** A parsed `folder` value: 0 is Uncategorized. */
export type FolderRef = 'all' | 'trash' | number

/** Usage contexts reported by the companion plugin's usage index. */
export const USAGE_CONTEXTS = [
  'featured',
  'image-block',
  'gallery-block',
  'file-block',
  'cover-block',
  'media-text',
  'video-block',
  'audio-block',
  'content',
  'shortcode-gallery',
  'visual-portfolio',
  'site-logo',
  'site-icon',
] as const
export type UsageContext = (typeof USAGE_CONTEXTS)[number]

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

/** `bootstrap.wp.state`. */
export const WP_STATES = ['ok', 'unreachable', 'auth_failed'] as const
export type WpState = (typeof WP_STATES)[number]

/** `bootstrap.plugin.state`. */
export const PLUGIN_STATES = [
  'ok',
  'missing',
  'forbidden',
  'outdated',
  'too-new',
  'update-available',
] as const
export type PluginState = (typeof PLUGIN_STATES)[number]

/** Plugin states in which the app runs (all others block with a screen). */
export const PLUGIN_USABLE_STATES = ['ok', 'update-available'] as const

/**
 * Optional capabilities a plugin build can advertise in `features[]`.
 * API level 1.0 implies all of these up to `usage-visual-portfolio`, 1.1 adds
 * `facets-controls`, 1.2 `upload-token`; later additions are appended here and
 * may be absent from older builds.
 */
export const PLUGIN_FEATURES = [
  'collection',
  'facets',
  'media-batch',
  'trash',
  'usage',
  'image-edit',
  'image-regenerate',
  'image-replace',
  'folders',
  'folder-colors',
  'maintenance',
  'usage-visual-portfolio',
  /** `facets` returns `controls` */
  'facets-controls',
  /** uploads carry a token the plugin finds the item by */
  'upload-token',
] as const
export type PluginFeature = (typeof PLUGIN_FEATURES)[number]

/** How the plugin is installed on the site. */
export const PLUGIN_INSTALL_MODES = ['plugin', 'mu-plugin'] as const
export type PluginInstallMode = (typeof PLUGIN_INSTALL_MODES)[number]

/** State of one of the plugin's index tables. */
export const INDEX_STATES = ['ready', 'building', 'stale'] as const
export type IndexState = (typeof INDEX_STATES)[number]

export const JOB_KINDS = [
  'upload',
  'edit',
  'edit-undo',
  'restore',
  'replace',
  'regenerate',
] as const
export type JobKind = (typeof JOB_KINDS)[number]

/**
 * - `queued`: waiting for a slot in the server's WordPress concurrency budget.
 * - `running`: talking to WordPress (an upload is sending bytes).
 * - `processing`: uploads only: every byte is sent and WordPress is
 *   generating sub-sizes, which can take minutes.
 * - `succeeded` / `failed`: final. Kept for 10 minutes, then `not_found`.
 *
 * A lookup can also answer `not_found` (unknown, expired, or lost in a
 * restart) or, for an upload a user removed from the tray, `dismissed`.
 */
export const JOB_STATES = [
  'queued',
  'running',
  'processing',
  'succeeded',
  'failed',
] as const
export type JobState = (typeof JOB_STATES)[number]
export const JOB_FINAL_STATES = ['succeeded', 'failed'] as const

export const DELETE_MODES = ['trash', 'delete'] as const
export type DeleteMode = (typeof DELETE_MODES)[number]

/** `applyTo` of an in-place image edit (wp-admin parity). */
export const EDIT_TARGETS = ['all', 'thumbnail', 'nothumb'] as const
export type EditTarget = (typeof EDIT_TARGETS)[number]

export const EDIT_OPS = ['rotate', 'flipH', 'flipV', 'crop'] as const
export type EditOpName = (typeof EDIT_OPS)[number]
export const ROTATE_ANGLES = [90, 180, 270] as const
export type RotateAngle = (typeof ROTATE_ANGLES)[number]

export const ITEM_VIEWS = ['tile', 'full'] as const
export type ItemView = (typeof ITEM_VIEWS)[number]

export const DOWNLOAD_VARIANTS = ['file', 'original'] as const
export type DownloadVariant = (typeof DOWNLOAD_VARIANTS)[number]

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Error codes the server itself produces. */
export const SERVER_ERROR_CODES = [
  'unauthorized',
  'cross_site_request',
  'invalid_request',
  'invalid_json',
  'invalid_request_body',
  'not_found',
  'file_too_large',
  'upload_error',
  'job_not_found',
  'plugin_missing',
  'plugin_incompatible',
  'feature_unavailable',
  'plugin_not_bundled',
  'forbidden',
  'wp_auth_failed',
  'wp_unreachable',
  'wp_timeout',
  'wp_redirect',
  'wp_unexpected_response',
  'wp_error',
  'wp_upload_unfinished',
  'internal_error',
] as const

/** Error codes of the companion plugin (docs/plugin-api.md "Errors"). */
export const PLUGIN_ERROR_CODES = [
  'wpu_forbidden',
  'wpu_invalid_param',
  'wpu_not_found',
  'wpu_folder_not_found',
  'wpu_post_not_found',
  'wpu_invalid_parent',
  'wpu_too_many_items',
  'wpu_collection_too_large',
  'wpu_stale',
  'wpu_locked',
  'wpu_filebird_inactive',
  'wpu_filebird_per_user',
  'wpu_folder_cycle',
  'wpu_invalid_folder_name',
  'wpu_folder_name_exhausted',
  'wpu_pro_required',
  'wpu_trash_disabled',
  'wpu_not_trashed',
  'wpu_unsupported_type',
  'wpu_mime_mismatch',
  'wpu_file_too_large',
  'wpu_invalid_edit',
  'wpu_nothing_to_undo',
  'wpu_not_edited',
  'wpu_upload_token_conflict',
  'wpu_image_error',
  'wpu_io_error',
  'wpu_time_budget',
  'wpu_not_implemented',
  'wpu_internal',
] as const

export const ERROR_CODES = [
  ...SERVER_ERROR_CODES,
  ...PLUGIN_ERROR_CODES,
] as const
export type ServerErrorCode = (typeof SERVER_ERROR_CODES)[number]
export type PluginErrorCode = (typeof PLUGIN_ERROR_CODES)[number]
/**
 * Every code this contract defines. `ApiError.code` is typed `string`
 * because WordPress core codes (e.g. `rest_upload_sideload_error` on a 409,
 * 413 or 415) are passed through too; compare against these lists.
 */
export type ErrorCode = (typeof ERROR_CODES)[number]

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** Every limit of the contract. Over a limit, requests get 400 `invalid_request`. */
export const LIMITS = {
  /** `items?ids=` */
  itemIds: 100,
  /** `items/batch` entries */
  batchItems: 100,
  /** `items/delete` and `trash/restore` ids */
  deleteIds: 100,
  /** `usage?ids=` */
  usageIds: 100,
  /** `jobs?ids=` and `upload/jobs?ids=` */
  jobIds: 100,
  /** the `width` and `height` fields of `POST upload`, in pixels */
  uploadDimension: 100_000,
  /** `items/regenerate` ids */
  regenerateIds: 1000,
  /** `folders/assign` ids */
  assignIds: 5000,
  /** `posts?limit=` */
  postsLimit: 20,
  /** `upload/check` matches returned */
  duplicateMatches: 5,
  /** characters, after trimming */
  queryLength: 200,
  /** `upload/check?filename=` */
  filenameLength: 255,
  folderNameLength: 200,
  titleLength: 1000,
  altLength: 1000,
  captionLength: 5000,
  descriptionLength: 65535,
  /** operations in one image edit */
  editOps: 20,
  /** rows in one collection (beyond: 422 `wpu_collection_too_large`) */
  collectionRows: 250_000,
  /** JSON request bodies, in bytes (beyond: 413 `invalid_request_body`) */
  jsonBodyBytes: 4 * 1024 * 1024,
  /** a finished job stays readable this long, in milliseconds */
  finishedJobTtlMs: 10 * 60_000,
} as const

/** Number of entries per item in `CollectionResponse.rows`. */
export const ROW_STRIDE = 4

/** A search takes at most this many terms. */
export const MAX_SEARCH_TERMS = 10

/** `posts?limit=` when it is left out. */
export const DEFAULT_POSTS_LIMIT = 10

/** The response header that carries the library revision. */
export const LIBRARY_REV_HEADER = 'X-Library-Rev'

// ---------------------------------------------------------------------------
// The companion plugin
// ---------------------------------------------------------------------------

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
