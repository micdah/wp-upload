// The routes under `api/library/`, declared from the schemas and without
// handlers: the server registers them, the client and the mock derive their
// types from them, and the OpenAPI document is generated from them (ADR 0023).
//
// `x-plugin-feature` names the plugin feature a route needs; without it the
// route answers `feature_unavailable`.

import { createRoute, z } from '@hono/zod-openapi'
import { LIMITS, type PluginFeature } from '../constants.ts'
import * as S from '../schemas/index.ts'
import { IdParamsSchema, NoQuerySchema } from '../schemas/primitives.ts'
import {
  errorResponses,
  json,
  jsonBody,
  notModified,
  readErrors,
  writeErrors,
} from './responses.ts'

function needs<const F extends PluginFeature>(feature: F) {
  return { 'x-plugin-feature': feature }
}

/** A file, for the document only: nothing validates it. */
const binary = z.string().openapi({ format: 'binary' })

/**
 * A multipart body with a file. The server receives it with multer and never
 * hands it to Hono's validator, which would hold the whole file in memory.
 */
function multipartBody<T extends z.ZodRawShape>(fields: z.ZodObject<T>) {
  return {
    required: true as const,
    content: {
      'multipart/form-data': {
        schema: z.object({ file: binary, ...fields.shape }),
      },
    },
  }
}

const FILEBIRD_WRITE = [
  'wpu_filebird_inactive',
  'wpu_filebird_per_user',
  'wpu_not_implemented',
] as const

// ---------------------------------------------------------------------------
// The site
// ---------------------------------------------------------------------------

export const getBootstrap = createRoute({
  method: 'get',
  path: '/bootstrap',
  tags: ['Site'],
  summary: 'What the app needs to start',
  description:
    'Always 200, also when WordPress is down or the plugin is missing: those are states in the body.',
  responses: {
    200: json('The site and the plugin’s state.', S.BootstrapSchema),
    ...errorResponses('unauthorized', 'internal_error'),
  },
})

export const getRev = createRoute({
  method: 'get',
  path: '/rev',
  tags: ['Site'],
  summary: 'The library revision',
  description:
    'Cheap change detection, made for polling. When `rev` differs from the last one, the library changed; when `uploads` differs, the upload list did.',
  request: { query: NoQuerySchema },
  responses: {
    200: json('The current revision.', S.RevResponseSchema),
    ...readErrors(),
  },
})

export const downloadPlugin = createRoute({
  method: 'get',
  path: '/plugin/download',
  tags: ['Site'],
  summary: 'Download the companion plugin',
  description:
    'The zip bundled with the app. Works whatever state the plugin on the site is in.',
  request: { query: NoQuerySchema },
  responses: {
    200: {
      description: 'The zip.',
      content: { 'application/zip': { schema: binary } },
    },
    ...notModified,
    ...errorResponses(
      'invalid_request',
      'unauthorized',
      'plugin_not_bundled',
      'internal_error',
    ),
  },
})

// ---------------------------------------------------------------------------
// The collection
// ---------------------------------------------------------------------------

const COLLECTION_ERRORS = [
  'wpu_folder_not_found',
  'wpu_filebird_inactive',
  'wpu_collection_too_large',
] as const

export const getCollection = createRoute({
  method: 'get',
  path: '/collection',
  tags: ['Collection'],
  summary: 'The whole ordered collection',
  description:
    'Every matching item as a compact row, in order. Hydrate the rows you show with `items`. An id that comes back in `missing` was deleted in between: drop the row and fetch the collection again.',
  request: { query: S.CollectionParamsSchema },
  ...needs('collection'),
  responses: {
    200: json('The collection.', S.CollectionResponseSchema),
    ...notModified,
    ...readErrors(...COLLECTION_ERRORS),
  },
})

export const getFacets = createRoute({
  method: 'get',
  path: '/facets',
  tags: ['Collection'],
  summary: 'Counts for a collection',
  description: 'Takes the same query as `collection`.',
  request: { query: S.CollectionParamsSchema },
  ...needs('facets'),
  responses: {
    200: json('The counts.', S.FacetsSchema),
    ...notModified,
    ...readErrors(...COLLECTION_ERRORS),
  },
})

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export const getItems = createRoute({
  method: 'get',
  path: '/items',
  tags: ['Items'],
  summary: 'Items by id',
  description:
    'In the order of `ids`. Trashed items are returned too, with `trash` set.',
  request: { query: S.ItemsParamsSchema },
  responses: {
    200: json(
      '`ItemsTileResponse` or `ItemsFullResponse`, by `view`.',
      z.union([S.ItemsTileResponseSchema, S.ItemsFullResponseSchema]),
    ),
    ...notModified,
    ...readErrors('not_found'),
  },
})

export const patchItem = createRoute({
  method: 'patch',
  path: '/items/{id}',
  tags: ['Items'],
  summary: 'Change an item’s metadata',
  description: 'Also attaches and detaches it. The last write wins.',
  request: {
    params: IdParamsSchema,
    query: NoQuerySchema,
    body: jsonBody(S.NonEmptyItemPatchSchema),
  },
  ...needs('media-batch'),
  responses: {
    200: json(
      'The item’s metadata after the change.',
      S.ItemPatchResponseSchema,
    ),
    ...writeErrors(
      'not_found',
      'wpu_not_found',
      'wpu_post_not_found',
      'wpu_invalid_parent',
    ),
  },
})

export const batchItems = createRoute({
  method: 'post',
  path: '/items/batch',
  tags: ['Items'],
  summary: 'Change many items’ metadata',
  description:
    'The same change for every id, or a different one per item. An item that fails never fails the request. When WordPress stops answering part-way, the answer is still 200: the items not reached carry the failure as their own error.',
  request: { query: NoQuerySchema, body: jsonBody(S.BatchRequestSchema) },
  ...needs('media-batch'),
  responses: {
    200: json('One result per item.', S.BatchResponseSchema),
    ...writeErrors('wpu_too_many_items', 'wpu_invalid_param'),
  },
})

export const deleteItems = createRoute({
  method: 'post',
  path: '/items/delete',
  tags: ['Items'],
  summary: 'Move items to the Trash, or delete them',
  description:
    'An item that fails never fails the request. Mode `trash` without the site’s media trash does: `wpu_trash_disabled`.',
  request: { query: NoQuerySchema, body: jsonBody(S.DeleteRequestSchema) },
  ...needs('trash'),
  responses: {
    200: json('One result per item.', S.DeleteResponseSchema),
    ...writeErrors('wpu_trash_disabled', 'wpu_too_many_items'),
  },
})

export const downloadItem = createRoute({
  method: 'get',
  path: '/items/{id}/download',
  tags: ['Items'],
  summary: 'Download an item’s file',
  description:
    'Streams the file under its real name, as an attachment. The server fetches it without WordPress credentials, and from a private address only on WordPress’s own host or one the operator allows.',
  request: { params: IdParamsSchema, query: S.DownloadParamsSchema },
  responses: {
    200: {
      description: 'The file, with its own MIME type.',
      content: { 'application/octet-stream': { schema: binary } },
    },
    ...readErrors('not_found'),
  },
})

export const getUsage = createRoute({
  method: 'get',
  path: '/usage',
  tags: ['Items'],
  summary: 'Where items are used',
  request: { query: S.UsageParamsSchema },
  ...needs('usage'),
  responses: {
    200: json('The uses.', S.UsageResponseSchema),
    ...notModified,
    ...readErrors(),
  },
})

export const postUsage = createRoute({
  method: 'post',
  path: '/usage',
  tags: ['Items'],
  summary: 'Where items are used, with the ids in the body',
  description:
    'The same read as `GET usage`, for clients behind proxies that limit URL length.',
  request: { query: NoQuerySchema, body: jsonBody(S.UsageRequestSchema) },
  ...needs('usage'),
  responses: {
    200: json('The uses.', S.UsageResponseSchema),
    ...notModified,
    ...writeErrors(),
  },
})

export const getPosts = createRoute({
  method: 'get',
  path: '/posts',
  tags: ['Items'],
  summary: 'Posts to attach an item to',
  description:
    'WordPress’s own search: published entries of public post types only, so drafts aren’t found.',
  request: { query: S.PostsParamsSchema },
  responses: {
    200: json('The posts.', S.PostsResponseSchema),
    ...readErrors(),
  },
})

// ---------------------------------------------------------------------------
// Image operations
// ---------------------------------------------------------------------------

const jobAccepted = json(
  'The operation runs as a job. Errors from WordPress arrive in the job’s `error`.',
  S.JobAcceptedSchema,
)

export const editImage = createRoute({
  method: 'post',
  path: '/items/{id}/edit',
  tags: ['Image operations'],
  summary: 'Edit an image in place',
  description:
    'Keeps the item’s id and URL. Coordinates refer to the file `url` points to. The plugin checks bounds and proportions (`wpu_invalid_edit` in the job).',
  request: {
    params: IdParamsSchema,
    query: NoQuerySchema,
    body: jsonBody(S.EditRequestSchema),
  },
  ...needs('image-edit'),
  responses: { 202: jobAccepted, ...writeErrors('not_found') },
})

export const undoImageEdit = createRoute({
  method: 'post',
  path: '/items/{id}/edit/undo',
  tags: ['Image operations'],
  summary: 'Undo the last in-place edit',
  request: {
    params: IdParamsSchema,
    query: NoQuerySchema,
    body: jsonBody(S.ExpectedModifiedSchema),
  },
  ...needs('image-edit'),
  responses: { 202: jobAccepted, ...writeErrors('not_found') },
})

export const restoreImage = createRoute({
  method: 'post',
  path: '/items/{id}/restore',
  tags: ['Image operations'],
  summary: 'Restore the original image',
  request: {
    params: IdParamsSchema,
    query: NoQuerySchema,
    body: jsonBody(S.ExpectedModifiedSchema),
  },
  ...needs('image-edit'),
  responses: { 202: jobAccepted, ...writeErrors('not_found') },
})

export const replaceImage = createRoute({
  method: 'post',
  path: '/items/{id}/replace',
  tags: ['Image operations'],
  summary: 'Replace an item’s file',
  description:
    'Keeps the item’s id and URL. The new file must have the same MIME type (`wpu_mime_mismatch` in the job).',
  request: {
    params: IdParamsSchema,
    query: NoQuerySchema,
    body: multipartBody(S.ReplaceFieldsSchema),
  },
  ...needs('image-replace'),
  responses: {
    202: jobAccepted,
    ...readErrors(
      'cross_site_request',
      'not_found',
      'upload_error',
      'file_too_large',
    ),
  },
})

export const regenerateImages = createRoute({
  method: 'post',
  path: '/items/regenerate',
  tags: ['Image operations'],
  summary: 'Make the sub-sizes of images again',
  description:
    'Works through the items one at a time, with a result per item. Uploads interleave with it.',
  request: { query: NoQuerySchema, body: jsonBody(S.RegenerateRequestSchema) },
  ...needs('image-regenerate'),
  responses: { 202: jobAccepted, ...writeErrors() },
})

export const getJobs = createRoute({
  method: 'get',
  path: '/jobs',
  tags: ['Image operations'],
  summary: 'The state of jobs of any kind',
  description:
    'Finished jobs stay readable for 10 minutes, then read `not_found`. So does every job after a server restart.',
  request: { query: S.JobsParamsSchema },
  responses: {
    200: json('The jobs.', S.JobsResponseSchema),
    ...readErrors(),
  },
})

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export const getFolders = createRoute({
  method: 'get',
  path: '/folders',
  tags: ['Folders'],
  summary: 'The folder tree',
  request: { query: NoQuerySchema },
  ...needs('folders'),
  responses: {
    200: json('The tree.', S.FolderTreeSchema),
    ...notModified,
    ...readErrors('wpu_filebird_inactive'),
  },
})

export const createFolder = createRoute({
  method: 'post',
  path: '/folders',
  tags: ['Folders'],
  summary: 'Create a folder',
  description:
    'A name already taken among its siblings gets a suffix, “Name (1)”.',
  request: {
    query: NoQuerySchema,
    body: jsonBody(S.FolderCreateRequestSchema),
  },
  ...needs('folders'),
  responses: {
    201: json('The new folder and the tree.', S.FolderMutationResponseSchema),
    ...writeErrors(
      ...FILEBIRD_WRITE,
      'wpu_folder_not_found',
      'wpu_invalid_folder_name',
      'wpu_folder_name_exhausted',
    ),
  },
})

export const updateFolder = createRoute({
  method: 'patch',
  path: '/folders/{id}',
  tags: ['Folders'],
  summary: 'Rename, move, reorder or colour a folder',
  request: {
    params: IdParamsSchema,
    query: NoQuerySchema,
    body: jsonBody(S.FolderUpdateRequestSchema),
  },
  ...needs('folders'),
  responses: {
    200: json('The folder and the tree.', S.FolderMutationResponseSchema),
    ...writeErrors(
      ...FILEBIRD_WRITE,
      'not_found',
      'wpu_folder_not_found',
      'wpu_folder_cycle',
      'wpu_pro_required',
      'wpu_invalid_folder_name',
      'wpu_folder_name_exhausted',
    ),
  },
})

export const deleteFolder = createRoute({
  method: 'delete',
  path: '/folders/{id}',
  tags: ['Folders'],
  summary: 'Delete a folder and its subfolders',
  description:
    'Their files move to Uncategorized; no media is deleted. There is no undo.',
  request: { params: IdParamsSchema, query: NoQuerySchema },
  ...needs('folders'),
  responses: {
    200: json('What was deleted, and the tree.', S.FolderDeleteResponseSchema),
    ...readErrors(
      ...FILEBIRD_WRITE,
      'cross_site_request',
      'not_found',
      'wpu_folder_not_found',
    ),
  },
})

export const assignFolder = createRoute({
  method: 'post',
  path: '/folders/assign',
  tags: ['Folders'],
  summary: 'Move items into a folder',
  description: '`moved: 0` with nothing skipped: they were already there.',
  request: {
    query: NoQuerySchema,
    body: jsonBody(S.FolderAssignRequestSchema),
  },
  ...needs('folders'),
  responses: {
    200: json(
      'Where the items were, and new counts.',
      S.FolderAssignResponseSchema,
    ),
    ...writeErrors(...FILEBIRD_WRITE, 'wpu_folder_not_found'),
  },
})

// ---------------------------------------------------------------------------
// Trash
// ---------------------------------------------------------------------------

export const getTrash = createRoute({
  method: 'get',
  path: '/trash',
  tags: ['Trash'],
  summary: 'The Trash’s size',
  description:
    'List its items with `collection?folder=trash`. Works, like restoring and emptying, also when the site’s media trash is off: items trashed earlier are still there.',
  request: { query: NoQuerySchema },
  ...needs('trash'),
  responses: {
    200: json('The summary.', S.TrashSummarySchema),
    ...notModified,
    ...readErrors(),
  },
})

export const restoreItems = createRoute({
  method: 'post',
  path: '/trash/restore',
  tags: ['Trash'],
  summary: 'Restore items from the Trash',
  description: 'Each returns to its folder.',
  request: { query: NoQuerySchema, body: jsonBody(S.RestoreRequestSchema) },
  ...needs('trash'),
  responses: {
    200: json('One result per item.', S.RestoreResponseSchema),
    ...writeErrors('wpu_too_many_items'),
  },
})

export const emptyTrash = createRoute({
  method: 'post',
  path: '/trash/empty',
  tags: ['Trash'],
  summary: 'Delete trashed items for good',
  description:
    'One step of about 10 seconds, oldest items first. Call it again while `remaining` is above 0.',
  request: {
    query: NoQuerySchema,
    body: {
      required: false,
      content: { 'application/json': { schema: S.EmptyTrashRequestSchema } },
    },
  },
  ...needs('trash'),
  responses: {
    200: json('What the step did.', S.EmptyTrashResponseSchema),
    ...writeErrors(),
  },
})

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------

export const upload = createRoute({
  method: 'post',
  path: '/upload',
  tags: ['Uploads'],
  summary: 'Upload a file',
  description:
    'Answers as soon as the file is on the server’s disk; a job then sends it to WordPress. When a job fails, sending the same file again finishes an item WordPress already created instead of making a second one (docs/server-api.md, “Upload recovery”).',
  request: { query: NoQuerySchema, body: multipartBody(S.UploadFieldsSchema) },
  responses: {
    202: json('The upload job.', S.JobAcceptedSchema),
    ...readErrors('cross_site_request', 'upload_error', 'file_too_large'),
  },
})

export const getUploadJobs = createRoute({
  method: 'get',
  path: '/upload/jobs',
  tags: ['Uploads'],
  summary: 'The state of uploads',
  description:
    'With `ids`, those upload jobs; other kinds read `not_found`. Without, an `UploadJobList`: every upload the server still knows and no user removed, in the order they started.',
  request: { query: S.UploadJobsParamsSchema },
  responses: {
    200: json('The jobs.', S.JobsResponseSchema),
    ...readErrors(),
  },
})

export const dismissUpload = createRoute({
  method: 'delete',
  path: '/upload/jobs/{id}',
  tags: ['Uploads'],
  summary: 'Remove an upload from the list',
  description:
    'For every tab. A waiting upload never starts and a running one is aborted; a finished one stays as it is.',
  request: { params: S.UploadJobParamsSchema, query: NoQuerySchema },
  responses: {
    204: { description: 'Removed.' },
    ...readErrors('cross_site_request', 'job_not_found'),
  },
})

export const checkUpload = createRoute({
  method: 'get',
  path: '/upload/check',
  tags: ['Uploads'],
  summary: 'Is a file of this name in the library?',
  description: `Best effort: looks up the slug WordPress would give the file. At most ${LIMITS.duplicateMatches} matches.`,
  request: { query: S.UploadCheckParamsSchema },
  responses: {
    200: json('The matches.', S.UploadCheckResponseSchema),
    ...readErrors(),
  },
})
