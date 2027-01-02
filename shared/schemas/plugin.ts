// Wire types of the companion plugin's `wp-upload/v1` REST namespace that the
// server's plugin client and the plugin contract tests need.
//
// The contract itself is docs/plugin-api.md. Where a plugin response is
// identical to the server's (collection, facets, folders, trash summary, …),
// it is not repeated here.

import { z } from '@hono/zod-openapi'
import { LIMITS, MEDIA_KINDS, PLUGIN_INSTALL_MODES } from '../constants.ts'
import {
  BatchItemChangeSchema,
  BatchItemResultSchema,
  ImageSourceSchema,
  ItemPermsSchema,
  OriginalFileSchema,
} from './items.ts'
import {
  apiLevel,
  count,
  id,
  isoTime,
  orNull,
  rev,
  version,
} from './primitives.ts'
import {
  FileBirdInfoSchema,
  ImageEditorConfigSchema,
  ImageSizeDefSchema,
  IndexStatusSchema,
  TrashConfigSchema,
  UploadConfigSchema,
  WpUserSchema,
} from './site.ts'
import { DeleteItemResultSchema, RestoreItemResultSchema } from './trash.ts'
import { ItemUsageSchema, UsageResponseSchema } from './usage.ts'

/** The part of `/info` every plugin build has, compatible or not. */
export const PluginIdentitySchema = z.object({
  plugin: z.literal('wp-upload-companion'),
  version,
  api: apiLevel,
  features: z.array(z.string()),
})

/**
 * `GET /info`. The shape is frozen across every plugin version: fields are
 * only ever added. The identity fields are always the first thing a consumer
 * reads, so any build, even an incompatible one, can be identified.
 */
export const PluginInfoSchema = z.object({
  ...PluginIdentitySchema.shape,
  install: z.enum(PLUGIN_INSTALL_MODES),
  wpVersion: z.string(),
  user: WpUserSchema,
  filebird: orNull(FileBirdInfoSchema),
  trash: TrashConfigSchema,
  /** `maxBytes` here is WordPress's own `wp_max_upload_size()` */
  upload: UploadConfigSchema,
  imageSizes: z.array(ImageSizeDefSchema),
  imageEditor: ImageEditorConfigSchema,
  index: IndexStatusSchema,
  rev,
})
export type PluginInfo = z.infer<typeof PluginInfoSchema>

/** `data` of the 403 `wpu_forbidden` answer to `GET /info`. */
export const PluginForbiddenDataSchema = z.object({
  status: z.literal(403),
  plugin: z.literal('wp-upload-companion'),
  version,
  api: apiLevel,
})
export type PluginForbiddenData = z.infer<typeof PluginForbiddenDataSchema>

/** A WordPress REST error body (`WP_Error` serialised by core). */
export const WpRestErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  data: z
    .looseObject({ status: z.number().int().optional() })
    .nullable()
    .optional(),
})
export type WpRestError = z.infer<typeof WpRestErrorSchema>

/**
 * Ids not processed because the request's time budget ran out, in request
 * order. Send them again. Usually empty.
 */
const remaining = z.array(id)

/** Envelope of every per-item mutation route of the plugin. */
export interface PluginBatchEnvelope<Result> {
  rev: string
  results: Result[]
  remaining: number[]
}

/** `POST /media/batch` body. */
export const PluginMediaBatchRequestSchema = z.strictObject({
  items: z.array(BatchItemChangeSchema).min(1).max(LIMITS.batchItems),
})
export type PluginMediaBatchRequest = z.infer<
  typeof PluginMediaBatchRequestSchema
>

export const PluginMediaBatchResponseSchema = z.object({
  rev,
  results: z.array(BatchItemResultSchema),
  remaining,
})
export type PluginMediaBatchResponse = z.infer<
  typeof PluginMediaBatchResponseSchema
>

export const PluginDeleteResponseSchema = z.object({
  rev,
  results: z.array(DeleteItemResultSchema),
  remaining,
})
export type PluginDeleteResponse = z.infer<typeof PluginDeleteResponseSchema>

export const PluginRestoreResponseSchema = z.object({
  rev,
  results: z.array(RestoreItemResultSchema),
  remaining,
})
export type PluginRestoreResponse = z.infer<typeof PluginRestoreResponseSchema>

/** `POST /trash/empty` body. */
export const PluginEmptyTrashRequestSchema = z.strictObject({
  budgetMs: z.number().int().min(100).max(20_000).optional(),
})
export type PluginEmptyTrashRequest = z.infer<
  typeof PluginEmptyTrashRequestSchema
>

/** Result of every image operation route. */
export const PluginImageOpResponseSchema = z.object({
  rev,
  id,
  modifiedAt: isoTime,
  width: count,
  height: count,
  mime: z.string(),
  sizesRegenerated: count,
  urlChanged: z.boolean(),
  edited: z.boolean(),
  undoable: z.boolean(),
  restorable: z.boolean(),
})
export type PluginImageOpResponse = z.infer<typeof PluginImageOpResponseSchema>

/** `GET /media/by-upload-token/{token}` (feature `upload-token`). */
export const PluginUploadTokenMatchSchema = z.strictObject({
  id,
  /** the item's post status, e.g. `inherit`, or `trash` */
  status: z.string(),
})
export type PluginUploadTokenMatch = z.infer<
  typeof PluginUploadTokenMatchSchema
>

/** `POST /maintenance/step` body. */
export const PluginMaintenanceRequestSchema = z.strictObject({
  budgetMs: z.number().int().min(100).max(20_000).optional(),
})
export type PluginMaintenanceRequest = z.infer<
  typeof PluginMaintenanceRequestSchema
>

export const PluginMaintenanceResponseSchema = z.object({
  rev,
  /** another step holds the lock; nothing was done */
  locked: z.boolean(),
  /** rows (re)indexed in this step */
  did: z.object({ media: count, usage: count, folders: count }),
  /** call again: something is left to do */
  more: z.boolean(),
  index: IndexStatusSchema,
})
export type PluginMaintenanceResponse = z.infer<
  typeof PluginMaintenanceResponseSchema
>

/**
 * `/usage` as the plugin answers it. Builds before `unreadable` existed list
 * those posts as "Private post" refs instead and don't send the field.
 */
export const PluginUsageResponseSchema = z.object({
  ...UsageResponseSchema.shape,
  items: z.array(
    z.object({ ...ItemUsageSchema.shape, unreadable: count.optional() }),
  ),
})
export type PluginUsageResponse = z.infer<typeof PluginUsageResponseSchema>

/**
 * The `wpu` field the plugin adds to every attachment in `/wp/v2/media`
 * (context `view` and `edit`). It is `null` for users without
 * `upload_files`.
 */
export const WpuFieldSchema = z.object({
  kind: z.enum(MEDIA_KINDS),
  /** same numbers as the collection rows */
  width: count,
  height: count,
  filesize: count.nullable(),
  folder: count.nullable(),
  perms: ItemPermsSchema,
  trashedAt: isoTime.nullable(),
  duration: z.number().nonnegative().nullable(),
  pages: z.number().int().positive().nullable(),
  poster: orNull(ImageSourceSchema),
  original: orNull(OriginalFileSchema),
  raw: z.object({
    title: z.string(),
    caption: z.string(),
    description: z.string(),
  }),
  /** `post_author` and its display name; `{id: 0, name: ''}` when there is none */
  author: z.object({ id: count, name: z.string() }),
  edited: z.boolean(),
  editedAt: isoTime.nullable(),
  undoable: z.boolean(),
  restorable: z.boolean(),
  sizesPending: z.boolean(),
  usageCount: count.nullable(),
})
export type WpuField = z.infer<typeof WpuFieldSchema>
