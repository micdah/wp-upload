import {
  type FolderAssignment,
  LIMITS,
  type UploadFields,
  type UploadJobResult,
} from '../../../../shared/library-api.ts'
import { UPLOAD_TOKEN_FIELD } from '../../../../shared/plugin-api.ts'
import * as routes from '../../../../shared/routes/library.ts'
import { UploadFieldsSchema } from '../../../../shared/schemas/index.ts'
import {
  expireRevPoll,
  knownPluginInfo,
  sendNoStore,
} from '../../lib/library/cache.ts'
import { LibraryError, toLibraryError } from '../../lib/library/errors.ts'
import { filenameToSlug } from '../../lib/library/fileNames.ts'
import {
  dismissUploadJob,
  type JobContext,
  listUploadJobs,
  multipartFileBody,
  readBack,
  receiveFile,
  removeTempFile,
  startJob,
  type TempFile,
  type UploadFacts,
} from '../../lib/library/jobs.ts'
import {
  MEDIA_FIELDS,
  type WpMedia,
} from '../../lib/library/normalise/items.ts'
import { toDuplicateMatches } from '../../lib/library/normalise/upload.ts'
import {
  pluginClient,
  TIMEOUTS,
  wpCall,
  wpGet,
} from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import {
  createAttachment,
  UnfinishedUploadError,
} from '../../lib/uploadResume.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'
import { findJobs } from './jobs.ts'

// Uploads. The browser's request ends as soon as the
// file is on the server's disk (202 + job id); a background job then streams
// it to WordPress, files it into its folder through the companion plugin,
// and reads the new item back.

export const uploadRouter = createRouter()

// ---------------------------------------------------------------------------
// POST upload
// ---------------------------------------------------------------------------

/** What the job records about the file, from the received file and fields. */
function uploadFacts(file: TempFile, fields: UploadFields): UploadFacts {
  return {
    filename: file.originalname || 'upload',
    // 0 is Uncategorized
    folder: fields.folder || null,
    size: file.size,
    mime: file.mimetype || 'application/octet-stream',
    width: fields.width ?? null,
    height: fields.height ?? null,
    batch: fields.batch ?? null,
  }
}

/**
 * Files a new item through the plugin's `POST /folders/assign` (not
 * FileBird's `?fbv=`, which files into folders that don't exist). Throws a
 * LibraryError that says why it couldn't.
 */
async function fileIntoViaPlugin(
  mediaId: number,
  folderId: number,
): Promise<void> {
  let answer: Awaited<ReturnType<typeof pluginClient.assignFolder>>
  try {
    answer = await pluginClient.assignFolder({
      folder: folderId,
      ids: [mediaId],
    })
  } catch (err) {
    const { status, body } = toLibraryError(err)
    throw new LibraryError(status, body.code, body.message)
  }
  const skipped = answer.skipped[0]
  if (skipped) {
    throw new LibraryError(409, skipped.error.code, skipped.error.message)
  }
}

/**
 * Whether to file into `folderId` at all, from the last `/info`: without
 * active FileBird the field is ignored (null), and in per-user mode filing
 * is skipped and reported as not assigned.
 *
 * The item already exists, so a filing failure must not fail the upload
 * (retrying would create a duplicate): it is reported in the result instead.
 */
async function fileUpload(
  mediaId: number,
  folderId: number | null,
): Promise<FolderAssignment | null> {
  if (folderId === null) return null
  const filebird = knownPluginInfo()?.info.filebird
  if (filebird === null || filebird?.active === false) return null
  if (filebird?.perUser) {
    return {
      id: folderId,
      assigned: false,
      message:
        'FileBird is in per-user mode, where the app can’t file uploads into folders.',
    }
  }
  try {
    await fileIntoViaPlugin(mediaId, folderId)
    return { id: folderId, assigned: true, message: null }
  } catch (folderError) {
    const message =
      folderError instanceof LibraryError
        ? folderError.message
        : 'Could not file the upload into the FileBird folder.'
    console.error(
      `Uploaded media ${mediaId} but could not file it into FileBird folder ${folderId}: ${message}`,
    )
    return { id: folderId, assigned: false, message }
  }
}

/**
 * The upload job: send the bytes, file the item, read it back. When
 * WordPress dies making the sub-sizes, or a retry sends a file whose earlier
 * upload did, the item is finished instead (uploadResume.ts).
 */
async function runUpload(
  file: TempFile,
  folderId: number | null,
  context: JobContext,
): Promise<UploadJobResult> {
  let createdId: number
  let warning: string | undefined
  try {
    const created = await createAttachment(
      file,
      (token) => send(file, token, context),
      {
        signal: context.signal,
        onResume: () => context.setProcessing(),
        onWarning: (message) => {
          warning = message
        },
      },
    )
    createdId = created.id
  } catch (err) {
    if (!(err instanceof UnfinishedUploadError)) throw err
    // The item exists, only without every sub-size: the library lists it.
    expireRevPoll()
    throw new LibraryError(err.status, err.code, err.message, {
      itemId: err.attachmentId,
    })
  }
  // Core's answer carries no library rev: the next cached read (collection,
  // facets, …) must poll `/rev` to see the new item.
  expireRevPoll()

  // The item exists from here on: filing and reading back never fail the
  // upload in a way that invites a retry (see readBack).
  const folder = await fileUpload(createdId, folderId)
  const item = await readBack(createdId, 'tile')
  return warning === undefined ? { item, folder } : { item, folder, warning }
}

/** `POST /wp/v2/media` with the file (streamed, with progress) and its upload token. */
async function send(
  file: TempFile,
  token: string,
  context: JobContext,
): Promise<{ id: number }> {
  const body = multipartFileBody(
    file,
    { [UPLOAD_TOKEN_FIELD]: token },
    {
      onProgress: (done, total) =>
        context.setProgress({ done, total, unit: 'bytes' }),
      onSent: () => context.setProcessing(),
    },
  )
  try {
    return await wpCall<{ id: number }>({
      method: 'POST',
      path: '/wp-json/wp/v2/media',
      data: body.body,
      headers: {
        'Content-Type': body.contentType,
        'Content-Length': body.contentLength,
      },
      // WordPress may need minutes for the sub-sizes: idle timeout only.
      timeoutMs: TIMEOUTS.long,
      timeoutKind: 'idle',
      signal: context.signal,
    })
  } finally {
    // Closes the temp file if the request failed part-way.
    body.body.destroy()
  }
}

addLibraryRoute(uploadRouter, routes.upload, async (c) => {
  const { file, fields } = await receiveFile(c, UploadFieldsSchema)
  const facts = uploadFacts(file, fields)
  const jobId = startJob(
    {
      kind: 'upload',
      ...facts,
      run: (context) => runUpload(file, facts.folder, context),
    },
    () => removeTempFile(file.path),
  )
  return sendNoStore(c, routes.upload, { jobId })
})

// ---------------------------------------------------------------------------
// Upload jobs
// ---------------------------------------------------------------------------

// Without `ids`: every upload job a user hasn't removed, so a tab finds
// uploads it didn't start (after a reload, or from another device).
addLibraryRoute(uploadRouter, routes.getUploadJobs, (c) => {
  const { ids } = c.req.valid('query')
  const body = ids ? findJobs(ids, ['upload']) : { jobs: listUploadJobs() }
  return sendNoStore(c, routes.getUploadJobs, body)
})

addLibraryRoute(uploadRouter, routes.dismissUpload, (c) => {
  if (!dismissUploadJob(c.req.valid('param').id)) {
    throw new LibraryError(
      404,
      'job_not_found',
      'No such upload job (it is unknown or has expired).',
    )
  }
  return c.body(null, 204, { 'Cache-Control': 'no-store' })
})

// ---------------------------------------------------------------------------
// GET upload/check
// ---------------------------------------------------------------------------

addLibraryRoute(uploadRouter, routes.checkUpload, async (c) => {
  // Best effort: WordPress gives an upload the slug of its file name.
  const slug = filenameToSlug(c.req.valid('query').filename)
  let media: unknown = []
  if (slug) {
    media = await wpGet<unknown>('/wp/v2/media', {
      slug,
      per_page: LIMITS.duplicateMatches,
      context: 'view',
      _fields: MEDIA_FIELDS.tile.join(','),
    })
  }
  if (!Array.isArray(media)) {
    throw new LibraryError(
      502,
      'wp_unexpected_response',
      'WordPress answered the duplicate check with an unexpected response.',
    )
  }
  const matches = toDuplicateMatches(media as WpMedia[])
  return sendNoStore(c, routes.checkUpload, {
    duplicate: matches.length > 0,
    matches,
  })
})
