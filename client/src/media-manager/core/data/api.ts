// One function per `api/library/*` route. Paths, input and answers are checked
// against the server's contract at compile time (call.ts). They
// return the response body; use `http.request` directly when you need the
// headers. Upload *transfers* (with byte progress) belong to core/uploads;
// this file has the upload routes that are plain JSON.

import type {
  BatchRequest,
  Bootstrap,
  CollectionQuery,
  DeleteRequest,
  DownloadVariant,
  EditRequest,
  ExpectedModified,
  FolderAssignRequest,
  FolderCreateRequest,
  FolderUpdateRequest,
  ItemPatch,
  ItemsFullResponse,
  ItemsTileResponse,
  ItemView,
  RegenerateRequest,
  RestoreRequest,
} from '../../../../../shared/library-api'
import { type CallOptions, call } from './call'
import { LibraryError } from './errors'
import { libraryUrl, reportProbe } from './http'
import { collectionSearchParams } from './params'

type ItemsResponseFor<V extends ItemView> = V extends 'full'
  ? ItemsFullResponse
  : ItemsTileResponse

/**
 * What a bootstrap says about reaching WordPress. Bootstrap is always 200,
 * so its status proves only that our server answered; `wp.state` says
 * whether WordPress did.
 */
function bootstrapProbeOutcome(bootstrap: Bootstrap): LibraryError | null {
  const message = bootstrap.wp.message ?? 'WordPress could not be reached.'
  switch (bootstrap.wp.state) {
    case 'ok':
      return null
    case 'auth_failed':
      return new LibraryError(502, { code: 'wp_auth_failed', message })
    default:
      return new LibraryError(502, { code: 'wp_unreachable', message })
  }
}

export const libraryApi = {
  async bootstrap(options: CallOptions = {}) {
    // Not a probe by status (always 200): reported from `wp.state` instead.
    const bootstrap = await call('get', '/bootstrap', {}, options, {
      probe: false,
    })
    reportProbe(bootstrapProbeOutcome(bootstrap))
    return bootstrap
  },

  rev(options: CallOptions = {}) {
    return call('get', '/rev', {}, options, { probe: true })
  },

  collection(query: CollectionQuery, options: CallOptions = {}) {
    return call(
      'get',
      '/collection',
      { query: collectionSearchParams(query) },
      options,
    )
  },

  facets(query: CollectionQuery, options: CallOptions = {}) {
    return call(
      'get',
      '/facets',
      { query: collectionSearchParams(query) },
      options,
    )
  },

  /** 1–100 ids (LIMITS.itemIds); chunk larger lists with items.ts. */
  items<V extends ItemView>(
    ids: readonly number[],
    view: V,
    options: CallOptions = {},
  ) {
    const query = { ids, view: view === 'tile' ? null : view }
    // `view` decides which of the route's two answers comes back.
    return call('get', '/items', { query }, options) as Promise<
      ItemsResponseFor<V>
    >
  },

  patchItem(id: number, patch: ItemPatch, options: CallOptions = {}) {
    return call(
      'patch',
      '/items/{id}',
      { params: { id }, body: patch },
      options,
    )
  },

  /** ≤ 100 items; bulk.ts chunks larger selections. */
  batch(body: BatchRequest, options: CallOptions = {}) {
    return call('post', '/items/batch', { body }, options)
  },

  /** ≤ 100 ids; bulk.ts chunks larger selections. */
  deleteItems(body: DeleteRequest, options: CallOptions = {}) {
    return call('post', '/items/delete', { body }, options)
  },

  usage(ids: readonly number[], options: CallOptions = {}) {
    return call('get', '/usage', { query: { ids } }, options)
  },

  posts(search = '', limit?: number, options: CallOptions = {}) {
    return call('get', '/posts', { query: { search, limit } }, options)
  },

  folders(options: CallOptions = {}) {
    return call('get', '/folders', {}, options)
  },

  createFolder(body: FolderCreateRequest, options: CallOptions = {}) {
    return call('post', '/folders', { body }, options)
  },

  updateFolder(
    id: number,
    body: FolderUpdateRequest,
    options: CallOptions = {},
  ) {
    return call('patch', '/folders/{id}', { params: { id }, body }, options)
  },

  deleteFolder(id: number, options: CallOptions = {}) {
    return call('delete', '/folders/{id}', { params: { id } }, options)
  },

  /** ≤ 5000 ids; bulk.ts chunks larger selections. */
  assignFolder(body: FolderAssignRequest, options: CallOptions = {}) {
    return call('post', '/folders/assign', { body }, options)
  },

  editImage(id: number, body: EditRequest, options: CallOptions = {}) {
    return call('post', '/items/{id}/edit', { params: { id }, body }, options)
  },

  undoImageEdit(id: number, body: ExpectedModified, options: CallOptions = {}) {
    return call(
      'post',
      '/items/{id}/edit/undo',
      { params: { id }, body },
      options,
    )
  },

  restoreImage(id: number, body: ExpectedModified, options: CallOptions = {}) {
    return call(
      'post',
      '/items/{id}/restore',
      { params: { id }, body },
      options,
    )
  },

  /** ≤ 1000 ids; bulk.ts chunks larger selections. */
  regenerate(body: RegenerateRequest, options: CallOptions = {}) {
    return call('post', '/items/regenerate', { body }, options)
  },

  jobs(ids: readonly string[], options: CallOptions = {}) {
    return call('get', '/jobs', { query: { ids } }, options)
  },

  trash(options: CallOptions = {}) {
    return call('get', '/trash', {}, options)
  },

  /** ≤ 100 ids; bulk.ts chunks larger selections. */
  restoreFromTrash(body: RestoreRequest, options: CallOptions = {}) {
    return call('post', '/trash/restore', { body }, options)
  },

  /** One time-budgeted step; bulk.ts `emptyTrash` loops while `remaining > 0`. */
  emptyTrashStep(options: CallOptions = {}) {
    return call('post', '/trash/empty', { body: {} }, options)
  },

  uploadJobs(ids: readonly string[], options: CallOptions = {}) {
    return call('get', '/upload/jobs', { query: { ids } }, options)
  },

  cancelUpload(jobId: string, options: CallOptions = {}) {
    return call(
      'delete',
      '/upload/jobs/{id}',
      { params: { id: jobId } },
      options,
      { expect: 'none' },
    )
  },

  uploadCheck(filename: string, options: CallOptions = {}) {
    return call('get', '/upload/check', { query: { filename } }, options)
  },

  /** A relative URL for `<a href>`: the server streams the file. */
  downloadUrl(id: number, variant: DownloadVariant = 'file'): string {
    return libraryUrl(`items/${id}/download`, {
      variant: variant === 'file' ? null : variant,
    })
  },

  /** A relative URL for `<a href>`: the bundled plugin zip. */
  pluginDownloadUrl(): string {
    return libraryUrl('plugin/download')
  },
}

export type LibraryApi = typeof libraryApi
