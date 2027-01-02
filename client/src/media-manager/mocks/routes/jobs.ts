// Routes that start or read jobs: image operations (202 + jobId), regenerate,
// jobs, upload, upload/jobs, cancelling an upload, and the duplicate check.

import { HttpResponse } from 'msw'
import * as routes from '../../../../../shared/routes/library'
import {
  ReplaceFieldsSchema,
  UploadFieldsSchema,
} from '../../../../../shared/schemas'
import { fakeError } from '../fake/errors'
import type { UploadInput } from '../fake/library'
import { sniffDimensions } from '../fake/sniff'
import { readMultipartForm } from '../multipart'
import { answer, parseRequest } from '../respond'
import { libraryRoute } from './define'

/** Reads a multipart `file` into what the fake library needs. */
async function readFile(
  form: FormData,
  maxBytes: number,
): Promise<UploadInput> {
  const file = form.get('file')
  if (!(file instanceof File)) {
    throw fakeError(400, 'upload_error', 'No file was sent.')
  }
  if (file.size > maxBytes) {
    throw fakeError(
      413,
      'file_too_large',
      'The file is larger than the site allows.',
    )
  }
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
  const { width, height } = file.type.startsWith('image/')
    ? sniffDimensions(head)
    : { width: 0, height: 0 }
  return {
    name: file.name || 'upload',
    type: file.type || 'application/octet-stream',
    size: file.size,
    blob: file,
    width,
    height,
  }
}

/** What `POST upload` carries. */
export async function readUpload(form: FormData, maxBytes: number) {
  const input = await readFile(form, maxBytes)
  const { folder = 0, batch = null } = parseRequest(
    UploadFieldsSchema,
    textFields(form),
  )
  return { input, folder, batch }
}

/** The text fields of a multipart body; the file is left out. */
function textFields(form: FormData): Record<string, string> {
  return Object.fromEntries(
    [...form].filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
}

export const jobRoutes = [
  libraryRoute(routes.regenerateImages, ({ library, body: { ids } }) =>
    answer(routes.regenerateImages, { jobId: library.startRegenerate(ids) }),
  ),

  libraryRoute(routes.editImage, ({ library, params, body: edit }) =>
    answer(routes.editImage, { jobId: library.startEdit(params.id, edit) }),
  ),

  libraryRoute(routes.undoImageEdit, ({ library, params, body }) =>
    answer(routes.undoImageEdit, {
      jobId: library.startUndo(params.id, body.expectedModified),
    }),
  ),

  libraryRoute(routes.restoreImage, ({ library, params, body }) =>
    answer(routes.restoreImage, {
      jobId: library.startRestore(params.id, body.expectedModified),
    }),
  ),

  libraryRoute(routes.replaceImage, async ({ library, params, request }) => {
    const form = await readMultipartForm(request, 'replace')
    const file = await readFile(form, library.config.upload.maxBytes)
    const { expectedModified } = parseRequest(
      ReplaceFieldsSchema,
      textFields(form),
    )
    return answer(routes.replaceImage, {
      jobId: library.startReplace(params.id, file, expectedModified),
    })
  }),

  libraryRoute(routes.getJobs, ({ library, query }) =>
    answer(routes.getJobs, { jobs: library.jobLookups(query.ids, false) }),
  ),

  // The fake reads the image's size from the file itself, not from `width`
  // and `height`.
  libraryRoute(routes.upload, async ({ library, request }) => {
    const form = await readMultipartForm(request, 'upload (core)')
    const { input, folder, batch } = await readUpload(
      form,
      library.config.upload.maxBytes,
    )
    return answer(routes.upload, {
      jobId: library.startUpload(input, folder, batch),
    })
  }),

  libraryRoute(routes.getUploadJobs, ({ library, query: { ids } }) =>
    answer(
      routes.getUploadJobs,
      ids ? { jobs: library.jobLookups(ids, true) } : library.uploadJobList(),
    ),
  ),

  libraryRoute(routes.dismissUpload, ({ library, params }) => {
    library.dismissUpload(params.id)
    return new HttpResponse(null, { status: 204 })
  }),

  libraryRoute(routes.checkUpload, ({ library, query }) =>
    answer(routes.checkUpload, library.uploadCheck(query.filename)),
  ),
]
