import type {
  ImageJobResult,
  RegenerateItemResult,
} from '../../../../shared/library-api.ts'
import type { PluginImageOpResponse } from '../../../../shared/plugin-api.ts'
import * as routes from '../../../../shared/routes/library.ts'
import { ReplaceFieldsSchema } from '../../../../shared/schemas/index.ts'
import { sendNoStore } from '../../lib/library/cache.ts'
import { toLibraryError } from '../../lib/library/errors.ts'
import {
  type JobContext,
  multipartFileBody,
  readBack,
  receiveFile,
  removeTempFile,
  startJob,
  type TempFile,
} from '../../lib/library/jobs.ts'
import { pluginClient } from '../../lib/library/pluginClient.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// The image operations: edit, undo, restore, replace
// and regenerate. Each validates its input synchronously (400), answers 202
// with a job id, and runs the plugin call as a job (lib/library/jobs.ts).
// Everything WordPress answers arrives in `job.error`, mapped by
// toLibraryError().

export const imagesRouter = createRouter()

// ---------------------------------------------------------------------------
// The jobs
// ---------------------------------------------------------------------------

/**
 * Runs one plugin image operation and reads the item back (full view), so
 * the client gets the new dimensions, sizes and flags in one go.
 */
async function imageOperation(
  itemId: number,
  call: () => Promise<PluginImageOpResponse>,
): Promise<ImageJobResult> {
  const answer = await call()
  const item = await readBack(itemId, 'full')
  return {
    item,
    sizesRegenerated: answer.sizesRegenerated,
    urlChanged: answer.urlChanged,
  }
}

addLibraryRoute(imagesRouter, routes.editImage, (c) => {
  const { id } = c.req.valid('param')
  const edit = c.req.valid('json')
  const jobId = startJob({
    kind: 'edit',
    itemId: id,
    run: () => imageOperation(id, () => pluginClient.imageEdit(id, edit)),
  })
  return sendNoStore(c, routes.editImage, { jobId })
})

addLibraryRoute(imagesRouter, routes.undoImageEdit, (c) => {
  const { id } = c.req.valid('param')
  const body = c.req.valid('json')
  const jobId = startJob({
    kind: 'edit-undo',
    itemId: id,
    run: () => imageOperation(id, () => pluginClient.imageEditUndo(id, body)),
  })
  return sendNoStore(c, routes.undoImageEdit, { jobId })
})

addLibraryRoute(imagesRouter, routes.restoreImage, (c) => {
  const { id } = c.req.valid('param')
  const body = c.req.valid('json')
  const jobId = startJob({
    kind: 'restore',
    itemId: id,
    run: () => imageOperation(id, () => pluginClient.imageRestore(id, body)),
  })
  return sendNoStore(c, routes.restoreImage, { jobId })
})

// ---------------------------------------------------------------------------
// Replace (multipart)
// ---------------------------------------------------------------------------

addLibraryRoute(imagesRouter, routes.replaceImage, async (c) => {
  const { id } = c.req.valid('param')
  const { file, fields } = await receiveFile(c, ReplaceFieldsSchema)
  const jobId = startJob(
    {
      kind: 'replace',
      itemId: id,
      run: (context) => replaceFile(id, file, fields.expectedModified, context),
    },
    () => removeTempFile(file.path),
  )
  return sendNoStore(c, routes.replaceImage, { jobId })
})

async function replaceFile(
  id: number,
  file: TempFile,
  expectedModified: string,
  context: JobContext,
): Promise<ImageJobResult> {
  const upload = multipartFileBody(
    file,
    { expectedModified },
    {
      onProgress: (done, total) =>
        context.setProgress({ done, total, unit: 'bytes' }),
    },
  )
  try {
    return await imageOperation(id, () =>
      pluginClient.imageReplace(id, upload, { signal: context.signal }),
    )
  } finally {
    // Closes the temp file if the request failed part-way.
    upload.body.destroy()
  }
}

// ---------------------------------------------------------------------------
// Regenerate
// ---------------------------------------------------------------------------

/**
 * Errors that stop a regenerate job instead of failing one item: WordPress
 * or the plugin is gone, so the remaining items would fail the same way.
 */
const FATAL_CODES = new Set([
  'wp_unreachable',
  'wp_auth_failed',
  'wp_redirect',
  'plugin_missing',
])

/**
 * Regenerates the items one at a time. Each item is one job step: it takes
 * a slot of the concurrency budget and gives it back, so a long regenerate
 * lets queued uploads in between items instead of holding a slot throughout.
 */
export async function regenerate(
  ids: number[],
  context: JobContext,
): Promise<{ results: RegenerateItemResult[] }> {
  const results: RegenerateItemResult[] = []
  const reportDone = (done: number) =>
    context.setProgress({ done, total: ids.length, unit: 'items' })
  for (const id of ids) {
    try {
      const answer = await context.step(() => {
        // Reported once the job runs: a queued job has no progress yet.
        if (results.length === 0) reportDone(0)
        return pluginClient.imageRegenerate(id)
      })
      results.push({ id, ok: true, sizesRegenerated: answer.sizesRegenerated })
    } catch (err) {
      // An aborted job stops: the remaining items would only fail the same way.
      if (context.signal.aborted) throw err
      const { body } = toLibraryError(err)
      if (FATAL_CODES.has(body.code)) throw err
      results.push({
        id,
        ok: false,
        error: { code: body.code, message: body.message },
      })
    }
    reportDone(results.length)
  }
  return { results }
}

addLibraryRoute(imagesRouter, routes.regenerateImages, (c) => {
  const { ids } = c.req.valid('json')
  const jobId = startJob({
    kind: 'regenerate',
    itemIds: ids,
    slots: 'per-step',
    run: (context) => regenerate(ids, context),
  })
  return sendNoStore(c, routes.regenerateImages, { jobId })
})
