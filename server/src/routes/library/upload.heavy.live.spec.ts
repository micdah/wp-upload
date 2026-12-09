import { randomUUID } from 'node:crypto'
import axios, {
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
import { resumePolicy } from '../../lib/uploadResume.ts'
import { maintenanceIdle } from './bootstrap.ts'

// The perf tier's one real heavy upload (D95): a 24 MP (6000×4000) camera-like
// JPEG through the app's upload route, whose real sub-size work outlasts PHP's
// time limit. The dev mu-plugin's X-WPU-Dev-Time-Limit header lowers
// max_execution_time to 2 s for the create, the way such photos die after 30 s
// under parallel load. The upload must still end `succeeded`, with every
// sub-size and without a duplicate. upload.live.spec.ts covers the same path in
// seconds with a simulated death (X-WPU-Dev-Die-In-Subsizes).
//
// It only runs with WPU_PERF=1 (vitest.live.config.ts): `dev/run test
// perf-tier`, or `WPU_PERF=1 dev/run test server-live --
// src/routes/library/upload.heavy.live.spec.ts`.

const live = process.env.WPU_LIVE === '1'
const admin = {
  username: process.env.WPU_ADMIN_USER ?? '',
  password: process.env.WPU_ADMIN_APP_PASSWORD ?? '',
}
const TIME_LIMIT_SECONDS = '2'

async function probePlugin(): Promise<PluginInfo | null> {
  if (!live || !admin.username || !admin.password) return null
  try {
    return await pluginClient.info()
  } catch {
    return null
  }
}

const info = await probePlugin()
// The perf tier asks for this spec: without a stack and plugin it must fail,
// not pass with zero tests.
if (process.env.WPU_PERF === '1' && !info) {
  throw new Error(
    'WPU_PERF=1, but the companion plugin is not reachable (WPU_LIVE, the admin app password, /info)',
  )
}
await resetLibrary()

const app = libraryApp()
const run = randomUUID().slice(0, 8)
const created = new Set<number>()

// What this spec's requests to WordPress did.
const seen = {
  creates: 0,
  failedCreates: 0,
  postProcesses: 0,
}
let interceptors: { request: number; response: number } | null = null

beforeAll(() => {
  resumePolicy.backoffMs = [500]
  interceptors = {
    request: wpAxios.interceptors.request.use(steer),
    response: wpAxios.interceptors.response.use(
      (response: AxiosResponse) => response,
      noteFailedCreate,
    ),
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
  await maintenanceIdle()
  await resetLibrary()
})

function isCreate(config: InternalAxiosRequestConfig | undefined): boolean {
  return (
    String(config?.method).toUpperCase() === 'POST' &&
    config?.url === '/wp-json/wp/v2/media'
  )
}

function steer(config: InternalAxiosRequestConfig) {
  if (isCreate(config)) {
    seen.creates++
    config.headers.set('X-WPU-Dev-Time-Limit', TIME_LIMIT_SECONDS)
  }
  if (
    String(config.method).toUpperCase() === 'POST' &&
    /\/post-process$/.test(String(config.url))
  ) {
    seen.postProcesses++
  }
  return config
}

function noteFailedCreate(error: unknown) {
  if (axios.isAxiosError(error) && isCreate(error.config)) {
    seen.failedCreates++
  }
  return Promise.reject(error)
}

/** A 6000×4000 camera-like JPEG (fractal plasma plus noise), made by Imagick in WordPress. */
async function cameraJpeg(): Promise<Buffer> {
  const php = `
    set_time_limit( 0 );
    $im = new Imagick();
    $im->newPseudoImage( 600, 400, 'plasma:fractal' );
    $im->resizeImage( 6000, 4000, Imagick::FILTER_LANCZOS, 1 );
    $im->addNoiseImage( Imagick::NOISE_UNIFORM );
    $im->setImageFormat( 'jpeg' );
    $im->setImageCompressionQuality( 92 );
    echo base64_encode( $im->getImageBlob() );
  `
  const { data } = await axios.post<{ output: string }>(
    `${env.wpUrl}/wp-json/wpu-dev/v1/eval`,
    { php },
    { auth: admin, timeout: 120_000 },
  )
  return Buffer.from(data.output, 'base64')
}

async function startUpload(name: string, bytes: Buffer): Promise<string> {
  const res = await request(app)
    .post('/upload')
    .attach('file', bytes, { filename: name, contentType: 'image/jpeg' })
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
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

interface ListedMedia {
  id: number
  source_url: string
  missing_image_sizes: string[]
  media_details: { width?: number; sizes?: Record<string, unknown> }
}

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
      _fields: 'id,source_url,missing_image_sizes,media_details',
    },
    timeoutMs: 30_000,
  })
  return items.filter((item) => item.source_url.includes(run))
}

describe.skipIf(!info)('a real 24 MP photo outlasting PHP’s time limit', () => {
  let jpeg: Buffer

  beforeAll(async () => {
    jpeg = await cameraJpeg()
    expect(jpeg.length).toBeGreaterThan(1_000_000)
  }, 180_000)

  it('ends succeeded, with every sub-size and no duplicate', async () => {
    const name = `heavy-${run}-photo.jpg`
    const job = await finalUpload(await startUpload(name, jpeg))

    expect(job.error).toBeNull()
    expect(job.state).toBe('succeeded')
    expect(job.result?.item.sizesPending).toBe(false)

    // The create really died making the sub-sizes, and post-process finished them.
    expect(seen.creates).toBe(1)
    expect(seen.failedCreates).toBe(1)
    expect(seen.postProcesses).toBeGreaterThanOrEqual(1)

    const media = await mediaOfThisRun()
    expect(media.map((item) => item.id)).toEqual([job.result?.item.id])
    const [item] = media
    expect(item?.missing_image_sizes).toEqual([])
    // Over the big-image threshold: WordPress keeps a -scaled original.
    expect(item?.source_url).toMatch(/-photo-scaled\.jpg$/)
    expect(Object.keys(item?.media_details.sizes ?? {}).length).toBeGreaterThan(
      0,
    )
  }, 600_000)
})
