import type { APIRequestContext } from '@playwright/test'
import {
  JobAcceptedSchema,
  UploadJobSchema,
} from '../../shared/library-api.schema.ts'
import type { JobLookup, UploadJob } from '../../shared/library-api.ts'
import { expect } from './fixtures.ts'

// The app's own API (`api/library/...`) from an api spec, logged in with
// `logInRequest` (session.ts): uploads, jobs and cleanup.

/** Generous: WordPress makes every sub-size, and resumes dead uploads. */
const JOB_TIMEOUT_MS = 120_000

/** Polls a job until it is final; `route` is `jobs` or `upload/jobs`. */
export async function finalJob(
  request: APIRequestContext,
  jobId: string,
  route: 'jobs' | 'upload/jobs' = 'jobs',
): Promise<JobLookup> {
  let job: JobLookup | undefined
  await expect
    .poll(
      async () => {
        const response = await request.get(
          `api/library/${route}?ids=${encodeURIComponent(jobId)}`,
        )
        expect(response.status()).toBe(200)
        job = ((await response.json()) as { jobs: JobLookup[] }).jobs[0]
        return job?.state
      },
      { timeout: JOB_TIMEOUT_MS, intervals: [250, 500, 1000] },
    )
    .toMatch(/^(succeeded|failed|not_found)$/)
  expect(job?.state, `job ${jobId}`).not.toBe('not_found')
  return job as JobLookup
}

/** Starts an upload through the app; its job id. */
export async function startUpload(
  request: APIRequestContext,
  file: { name: string; mimeType: string; buffer: Buffer },
  folder?: number,
): Promise<string> {
  const response = await request.post('api/library/upload', {
    multipart: {
      ...(folder === undefined ? {} : { folder: String(folder) }),
      file,
    },
  })
  expect(response.status(), await response.text()).toBe(202)
  return JobAcceptedSchema.parse(await response.json()).jobId
}

/** Uploads a file through the app; the finished job. */
export async function uploadThroughApp(
  request: APIRequestContext,
  file: { name: string; mimeType: string; buffer: Buffer },
  folder?: number,
): Promise<UploadJob> {
  const jobId = await startUpload(request, file, folder)
  return UploadJobSchema.parse(await finalJob(request, jobId, 'upload/jobs'))
}

/** Deletes items for good through the app; gone already is fine. */
export async function deleteItems(
  request: APIRequestContext,
  ids: number[],
): Promise<void> {
  if (ids.length === 0) return
  const response = await request.post('api/library/items/delete', {
    data: { ids, mode: 'delete' },
  })
  expect(response.status(), 'delete what the test made').toBe(200)
}

/** An item's `modifiedAt`, the precondition every image job takes. */
export async function modifiedAt(
  request: APIRequestContext,
  id: number,
): Promise<string> {
  const response = await request.get(`api/library/items?ids=${id}&view=full`)
  expect(response.status()).toBe(200)
  const { items } = (await response.json()) as {
    items: { modifiedAt: string }[]
  }
  return items[0]?.modifiedAt ?? ''
}
