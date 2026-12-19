import type { HttpHandler } from 'msw'
import { HttpResponse } from 'msw'
import {
  type JobLookup,
  LIMITS,
  type UploadJob,
} from '../../../../../shared/library-api'
import * as S from '../../../../../shared/library-api.schema'
import type { MockContext } from '../context'
import { isoTime } from '../fake/dto'
import { fakeError, invalidRequest } from '../fake/errors'
import type { UploadInput } from '../fake/library'
import { sniffDimensions } from '../fake/sniff'
import { readMultipartForm } from '../multipart'
import { apiError, jobIdsParam, json } from '../respond'
import { libraryRoute } from '../routes/define'
import { batchField } from '../routes/jobs'

// MSW handlers for the `upload` feature: the core upload routes,
// plus failures the upload tray must handle, chosen by a marker in the file
// name, so a test (or a manual check) picks them per file:
//
// - `mock-fail`: the job fails in WordPress the first time; Retry succeeds;
// - `mock-lost`: the server loses track of the job (it reads `not_found`);
// - `mock-401`: the session is gone when the file arrives (401, logged out);
// - `mock-slow`: WordPress takes 12 s to process it ("Still processing…");
// - `mock-wait`: it waits 3 s for a server slot ("Waiting for the server…").
//
// Everything else goes to the fake library exactly as the core route does.

const PHASE = { queued: 100, running: 400, processing: 600 }
const SLOW_MS = 12_000
const WAIT_MS = 3000

type Script = 'fail' | 'lost' | 'slow' | 'wait'

interface ScriptedJob {
  script: Script
  input: UploadInput
  folder: number
  batch: string | null
  startedAt: number
  /** The fake library's job once a slow or waiting upload really starts. */
  realId: string | null
}

const scripted = new Map<string, ScriptedJob>()
/** Names that already failed once (`mock-fail` fails only the first time). */
const failedOnce = new Set<string>()
let sequence = 0

function scriptOf(name: string): Script | null {
  const match = /mock-(fail|lost|401|slow|wait)/.exec(name)
  if (!match || match[1] === '401') return null
  if (match[1] === 'fail' && failedOnce.has(name)) return null
  return match[1] as Script
}

async function readUpload(
  request: Request,
  maxBytes: number,
): Promise<{ input: UploadInput; folder: number; batch: string | null }> {
  const form = await readMultipartForm(request, 'upload')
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
  const rawFolder = form.get('folder')
  let folder = 0
  if (typeof rawFolder === 'string' && rawFolder !== '') {
    if (!/^(0|[1-9][0-9]*)$/.test(rawFolder)) throw invalidRequest('folder')
    folder = Number(rawFolder)
  }
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
  const { width, height } = file.type.startsWith('image/')
    ? sniffDimensions(head)
    : { width: 0, height: 0 }
  return {
    input: {
      name: file.name || 'upload',
      type: file.type || 'application/octet-stream',
      size: file.size,
      blob: file,
      width,
      height,
    },
    folder,
    batch: batchField(form),
  }
}

function syntheticJob(
  id: string,
  job: ScriptedJob,
  state: UploadJob['state'],
  now: number,
  error: UploadJob['error'] = null,
): UploadJob {
  return {
    id,
    kind: 'upload',
    state,
    createdAt: isoTime(job.startedAt),
    updatedAt: isoTime(now),
    progress:
      state === 'running'
        ? { done: 0, total: job.input.size, unit: 'bytes' }
        : null,
    error,
    filename: job.input.name,
    folder: job.folder === 0 ? null : job.folder,
    size: job.input.size,
    mime: job.input.type,
    width: job.input.width > 0 ? job.input.width : null,
    height: job.input.height > 0 ? job.input.height : null,
    batch: job.batch,
    result: null,
  }
}

function lookup(mock: MockContext, id: string): JobLookup {
  const job = scripted.get(id)
  const { library } = mock
  if (!job) return library.jobLookups([id], true)[0] as JobLookup
  const now = mock.now()
  const elapsed = now - job.startedAt
  switch (job.script) {
    case 'lost':
      return { id, state: 'not_found' }
    case 'fail': {
      if (elapsed < PHASE.queued) return syntheticJob(id, job, 'queued', now)
      if (elapsed < PHASE.queued + PHASE.running)
        return syntheticJob(id, job, 'running', now)
      if (elapsed < PHASE.queued + PHASE.running + PHASE.processing)
        return syntheticJob(id, job, 'processing', now)
      failedOnce.add(job.input.name)
      return syntheticJob(id, job, 'failed', now, {
        code: 'wp_error',
        message: 'WordPress could not create the image sizes.',
      })
    }
    case 'slow':
    case 'wait': {
      const hold = job.script === 'slow' ? SLOW_MS : WAIT_MS
      if (elapsed < hold || job.realId === null) {
        if (elapsed >= hold) {
          job.realId = library.startUpload(job.input, job.folder, job.batch)
        }
        return syntheticJob(
          id,
          job,
          job.script === 'slow' ? 'processing' : 'queued',
          now,
        )
      }
      const real = library.jobLookups([job.realId], true)[0] as JobLookup
      return { ...real, id } as JobLookup
    }
  }
}

export const handlers: HttpHandler[] = [
  libraryRoute({
    method: 'post',
    path: 'upload',
    write: true,
    handle: async ({ mock, library, request }) => {
      const { input, folder, batch } = await readUpload(
        request,
        library.config.upload.maxBytes,
      )
      if (input.name.includes('mock-401')) {
        mock.session.loggedIn = false
        return apiError(401, 'unauthorized', 'Log in to continue.')
      }
      const script = scriptOf(input.name)
      const jobId = script
        ? `d0b2b2b2-0000-4000-8000-${(++sequence).toString(16).padStart(12, '0')}`
        : library.startUpload(input, folder, batch)
      if (script) {
        scripted.set(jobId, {
          script,
          input,
          folder,
          batch,
          startedAt: mock.now(),
          realId: null,
        })
      }
      return json(S.JobAcceptedSchema, { jobId }, { status: 202 })
    },
  }),

  libraryRoute({
    method: 'get',
    path: 'upload/jobs',
    query: ['ids'],
    // The list holds the fake library's jobs; a scripted job joins it once
    // it really starts (under its real id).
    handle: ({ mock, library, search }) =>
      search.has('ids')
        ? json(S.JobsResponseSchema, {
            jobs: jobIdsParam(search, LIMITS.jobIds).map((id) =>
              lookup(mock, id),
            ),
          })
        : json(S.UploadJobListSchema, library.uploadJobList()),
  }),

  libraryRoute({
    method: 'delete',
    path: 'upload/jobs/:id',
    write: true,
    handle: ({ library, params }) => {
      const id = Array.isArray(params.id) ? params.id[0] : params.id
      if (typeof id !== 'string') {
        return apiError(404, 'job_not_found', 'Unknown upload.')
      }
      const job = scripted.get(id)
      if (job) {
        scripted.delete(id)
        if (job.realId) library.dismissUpload(job.realId)
      } else {
        library.dismissUpload(id)
      }
      return new HttpResponse(null, { status: 204 })
    },
  }),
]
