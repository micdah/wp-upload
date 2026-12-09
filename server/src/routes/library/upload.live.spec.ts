import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  JobAcceptedSchema,
  UploadJobSchema,
} from '../../../../shared/library-api.schema.ts'
import type { UploadJob } from '../../../../shared/library-api.ts'
import type { PluginInfo } from '../../../../shared/plugin-api.ts'
import { env } from '../../config/env.ts'
import { wpAxios } from '../../config/wpClient.ts'
import { jobsSettled } from '../../lib/library/jobs.ts'
import { pluginClient, wpCall } from '../../lib/library/pluginClient.ts'
import { libraryApp, resetLibrary } from '../../lib/library/specSupport.ts'
import { createJob, getJob } from '../../lib/uploadJobs.ts'
import { resumePolicy } from '../../lib/uploadResume.ts'
import { maintenanceIdle } from './bootstrap.ts'

// Big photos whose sub-sizes outlast PHP's max_execution_time (uploadResume.ts),
// against the live stack (dev/run test server-live). The dev mu-plugin's
// X-WPU-Dev-Die-In-Subsizes header makes every `POST /wp/v2/media` here hit
// PHP's time limit while making the sub-sizes, the way 6000×4000 JPEGs die
// after 30 s under parallel load, with WordPress's 500 (header kept). Big
// photos killed outright lose the header (proxy 502): the header of the first
// 500 is stripped here, so the upload-token path provably runs. Every upload
// must still end `succeeded`, with every sub-size and without a duplicate.
// The image is made by Imagick inside WordPress, through the dev mu-plugin's
// admin-only eval route. A create WordPress refuses with a 4xx after the
// insert (e.g. terms) is simulated by turning a real create's answer into one.

const live = process.env.WPU_LIVE === '1'
const admin = {
  username: process.env.WPU_ADMIN_USER ?? '',
  password: process.env.WPU_ADMIN_APP_PASSWORD ?? '',
}

async function probePlugin(): Promise<PluginInfo | null> {
  if (!live || !admin.username || !admin.password) return null
  try {
    return await pluginClient.info()
  } catch {
    return null
  }
}

const info = await probePlugin()
await resetLibrary()

const app = libraryApp()
const run = randomUUID().slice(0, 8)
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-live-'))
const created = new Set<number>()

// What this spec's requests to WordPress did, and the knobs it turns.
const seen = {
  creates: 0,
  postProcesses: 0,
  /** items whose create answer lost its header here */
  stripped: [] as number[],
  /** items the plugin found by upload token */
  foundByToken: [] as number[],
}
let stripNextHeader = true
let failPostProcess = false
/** Answers the next create, which WordPress completes, with a 400 instead. */
let refuseNextCreate = false
/** items whose create answer was turned into that 400 */
const refused: number[] = []
let interceptors: { request: number; response: number } | null = null

beforeAll(() => {
  resumePolicy.backoffMs = [500]
  interceptors = {
    request: wpAxios.interceptors.request.use(steer),
    response: wpAxios.interceptors.response.use(noteFound, stripHeader),
  }
})

afterAll(async () => {
  if (interceptors) {
    wpAxios.interceptors.request.eject(interceptors.request)
    wpAxios.interceptors.response.eject(interceptors.response)
  }
  await jobsSettled()
  for (const id of [...created, ...(await itemsOfThisRun())]) {
    await wpCall({
      method: 'DELETE',
      path: `/wp-json/wp/v2/media/${id}`,
      params: { force: 'true' },
      timeoutMs: 30_000,
    }).catch(() => {})
  }
  fs.rmSync(tempDir, { recursive: true, force: true })
  await maintenanceIdle()
  await resetLibrary()
})

function steer(config: InternalAxiosRequestConfig) {
  const method = String(config.method).toUpperCase()
  if (method === 'POST' && config.url === '/wp-json/wp/v2/media') {
    seen.creates++
    if (!refuseNextCreate) config.headers.set('X-WPU-Dev-Die-In-Subsizes', '1')
  }
  if (method === 'POST' && /\/post-process$/.test(String(config.url))) {
    seen.postProcesses++
    if (failPostProcess) {
      // As if WordPress died again: a 503 from the proxy.
      config.adapter = async (failing) => {
        throw new AxiosError(
          'Request failed with status code 503',
          'ERR_BAD_RESPONSE',
          failing,
          null,
          {
            status: 503,
            statusText: 'Service Unavailable',
            data: '<html>503</html>',
            headers: new AxiosHeaders(),
            config: failing,
          },
        )
      }
    }
  }
  return config
}

function noteFound(response: AxiosResponse) {
  const data = response.data as { id?: unknown } | null
  if (
    refuseNextCreate &&
    String(response.config.method).toUpperCase() === 'POST' &&
    response.config.url === '/wp-json/wp/v2/media'
  ) {
    refuseNextCreate = false
    refused.push(Number(data?.id))
    // As handle_terms would answer, before the attachment-id header.
    throw new AxiosError(
      'Request failed with status code 400',
      'ERR_BAD_REQUEST',
      response.config,
      null,
      {
        ...response,
        status: 400,
        statusText: 'Bad Request',
        data: {
          code: 'rest_invalid_param',
          message: 'Invalid parameter(s): terms',
          data: { status: 400 },
        },
        headers: new AxiosHeaders(),
      },
    )
  }
  if (
    /\/media\/by-upload-token\//.test(String(response.config.url)) &&
    typeof data?.id === 'number'
  ) {
    seen.foundByToken.push(data.id)
  }
  return response
}

/** Drops the first create failure's X-WP-Upload-Attachment-ID. */
function stripHeader(error: unknown) {
  if (
    stripNextHeader &&
    axios.isAxiosError(error) &&
    error.config?.url === '/wp-json/wp/v2/media' &&
    error.response?.headers['x-wp-upload-attachment-id'] !== undefined
  ) {
    stripNextHeader = false
    seen.stripped.push(
      Number(error.response.headers['x-wp-upload-attachment-id']),
    )
    delete error.response.headers['x-wp-upload-attachment-id']
  }
  return Promise.reject(error)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A 1600×1200 JPEG with every default sub-size below it, made by Imagick in WordPress. */
async function photoJpeg(): Promise<Buffer> {
  const php = `
    $im = new Imagick();
    $im->newPseudoImage( 1600, 1200, 'gradient:navy-orange' );
    $im->setImageFormat( 'jpeg' );
    echo base64_encode( $im->getImageBlob() );
  `
  const { data } = await axios.post<{ output: string }>(
    `${env.wpUrl}/wp-json/wpu-dev/v1/eval`,
    { php },
    { auth: admin, timeout: 120_000 },
  )
  return Buffer.from(data.output, 'base64')
}

/** The same pixels with a JPEG comment, so every upload is a different file. */
function variant(jpeg: Buffer, label: string): Buffer {
  const text = Buffer.from(label, 'utf8')
  const segment = Buffer.alloc(4)
  segment.writeUInt16BE(0xfffe, 0)
  segment.writeUInt16BE(text.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), segment, text, jpeg.subarray(2)])
}

async function startUpload(
  name: string,
  bytes: Buffer,
  contentType = 'image/jpeg',
): Promise<string> {
  const res = await request(app)
    .post('/upload')
    .attach('file', bytes, { filename: name, contentType })
  expect(res.status).toBe(202)
  return JobAcceptedSchema.parse(res.body).jobId
}

async function finalUpload(jobId: string): Promise<UploadJob> {
  const deadline = Date.now() + 8 * 60_000
  for (;;) {
    const res = await request(app).get(`/upload/jobs?ids=${jobId}`)
    const job = UploadJobSchema.parse(res.body.jobs[0])
    if (job.state === 'succeeded' || job.state === 'failed') {
      if (job.result) created.add(job.result.item.id)
      return job
    }
    if (Date.now() > deadline) throw new Error(`upload ${jobId} never settled`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

/** A legacy-page upload (uploadJobs.ts) of a file on disk; resolves with the job. */
async function legacyUpload(name: string, bytes: Buffer) {
  const filePath = path.join(tempDir, randomUUID())
  fs.writeFileSync(filePath, bytes)
  const id = createJob({
    path: filePath,
    originalname: name,
    mimetype: 'image/jpeg',
    size: bytes.length,
  } as Express.Multer.File)
  const deadline = Date.now() + 8 * 60_000
  for (;;) {
    const job = getJob(id)
    if (job?.status === 'success' || job?.status === 'error') {
      if (job.result) created.add(job.result.id)
      return job
    }
    if (Date.now() > deadline)
      throw new Error(`legacy upload ${id} never settled`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

interface ListedMedia {
  id: number
  source_url: string
  missing_image_sizes: string[]
}

/** Every item whose name carries this run's token (duplicates included). */
async function itemsOfThisRun(): Promise<number[]> {
  return (await mediaOfThisRun()).map((item) => item.id)
}

async function mediaOfThisRun(): Promise<ListedMedia[]> {
  const items = await wpCall<ListedMedia[]>({
    method: 'GET',
    path: '/wp-json/wp/v2/media',
    params: {
      search: run,
      context: 'edit',
      per_page: 100,
      _fields: 'id,source_url,missing_image_sizes',
    },
    timeoutMs: 30_000,
  })
  return items.filter((item) => item.source_url.includes(run))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe.skipIf(!info)(
  'uploads whose sub-sizes outlast PHP’s time limit',
  () => {
    let jpeg: Buffer

    beforeAll(async () => {
      jpeg = await photoJpeg()
    })

    it('finish in parallel, with every sub-size and no duplicate', async () => {
      const names = ['a', 'b', 'c', 'd'].map((n) => `resume-${run}-${n}.jpg`)
      const legacyName = `resume-${run}-legacy.jpg`
      const before = { ...seen }

      const [jobs, legacy] = await Promise.all([
        Promise.all(
          names.map(async (name) =>
            finalUpload(await startUpload(name, variant(jpeg, name))),
          ),
        ),
        legacyUpload(legacyName, variant(jpeg, legacyName)),
      ])

      for (const job of jobs) {
        expect(job.error).toBeNull()
        expect(job.state).toBe('succeeded')
        expect(job.result?.item.sizesPending).toBe(false)
      }
      expect(legacy.error).toBeNull()
      expect(legacy.status).toBe('success')

      // Every create died, so every item went through post-process.
      expect(seen.creates - before.creates).toBe(5)
      // The upload that lost its header was found by its token. (Uploads
      // PHP killed outright are found that way too.)
      expect(seen.stripped.length).toBeLessThanOrEqual(1)
      expect(seen.foundByToken.length).toBeGreaterThanOrEqual(1)
      expect(seen.foundByToken).toEqual(expect.arrayContaining(seen.stripped))
      const ids = [...jobs.map((job) => job.result?.item.id), legacy.result?.id]
      expect(ids).toEqual(expect.arrayContaining(seen.stripped))
      expect(seen.postProcesses - before.postProcesses).toBeGreaterThanOrEqual(
        5,
      )

      const media = await mediaOfThisRun()
      expect(media).toHaveLength(5)
      for (const item of media) {
        expect(item.missing_image_sizes).toEqual([])
        expect(item.source_url).not.toMatch(/-\d+(-scaled)?\.jpg$/)
      }
    }, 600_000)

    it('resumes on retry when post-process kept failing, without uploading again', async () => {
      const name = `resume-${run}-retry.jpg`
      const bytes = variant(jpeg, name)
      const attempts = resumePolicy.attempts
      resumePolicy.attempts = 2
      failPostProcess = true
      let failed: UploadJob
      try {
        failed = await finalUpload(await startUpload(name, bytes))
      } finally {
        failPostProcess = false
        resumePolicy.attempts = attempts
      }
      expect(failed.state).toBe('failed')
      expect(failed.error?.code).toBe('wp_upload_unfinished')
      const itemId = failed.error?.details?.itemId
      expect(typeof itemId).toBe('number')
      created.add(itemId as number)

      const creates = seen.creates
      const retried = await finalUpload(await startUpload(name, bytes))
      expect(retried.error).toBeNull()
      expect(retried.state).toBe('succeeded')
      expect(retried.result?.item.id).toBe(itemId)
      expect(retried.result?.item.sizesPending).toBe(false)
      expect(seen.creates).toBe(creates)

      const copies = (await mediaOfThisRun()).filter((item) =>
        item.source_url.includes(`${run}-retry`),
      )
      expect(copies.map((item) => item.id)).toEqual([itemId])
    }, 600_000)
  },
)

describe.skipIf(!info)('an upload WordPress refuses after creating it', () => {
  // 1×1 PNG: WordPress completes it at once.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )

  it('is finished and read back with a warning, without a duplicate', async () => {
    const name = `refused-${run}.png`
    refuseNextCreate = true
    let job: UploadJob
    try {
      job = await finalUpload(await startUpload(name, png, 'image/png'))
    } finally {
      refuseNextCreate = false
    }
    expect(refused).toHaveLength(1)
    const itemId = refused[0]
    created.add(itemId as number)
    expect(job.error).toBeNull()
    expect(job.state).toBe('succeeded')
    expect(job.result?.item.id).toBe(itemId)
    expect(seen.foundByToken).toContain(itemId)

    const raw = await request(app).get(`/upload/jobs?ids=${job.id}`)
    expect(raw.body.jobs[0].result.warning).toBe(
      'WordPress saved the file but then refused part of the upload (HTTP 400: Invalid parameter(s): terms). Some of its details may be missing.',
    )
    const copies = (await mediaOfThisRun()).filter((item) =>
      item.source_url.includes(`refused-${run}`),
    )
    expect(copies.map((item) => item.id)).toEqual([itemId])
  }, 120_000)
})
