import {
  type APIRequestContext,
  request as playwrightRequest,
} from '@playwright/test'
import { UploadJobSchema } from '../../shared/library-api.schema.ts'
import type { UploadJob } from '../../shared/library-api.ts'
import { finalJob, startUpload, uploadThroughApp } from '../support/app-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { startServer } from '../support/server-in-process.ts'
import { logInRequest } from '../support/session.ts'
import {
  deleteMedia,
  TestData,
  uniqueName,
  wpEval,
  wpJson,
} from '../support/wordpress.ts'

// Big photos whose sub-sizes outlast PHP's max_execution_time
// (server/src/lib/uploadResume.ts): WordPress dies after inserting the
// attachment, and the server finishes it with post-process instead of
// failing the upload, which would invite a duplicate. The dev mu-plugin's
// faults make WordPress fail that way on the requests the server sends
// (dev/wordpress/mu-plugins/wpu-dev.php): every upload must still end
// `succeeded`, with every sub-size and without a duplicate.

// Each upload makes every sub-size of a 1600×1200 photo, some twice.
test.describe.configure({ timeout: 300_000 })

type Faults = {
  die_in_subsizes?: number
  drop_attachment_id?: number
  fail_post_process?: number
  refuse_create?: number
}

const NO_FAULTS: Required<Faults> = {
  die_in_subsizes: 0,
  drop_attachment_id: 0,
  fail_post_process: 0,
  refuse_create: 0,
}

/** Arms the faults; answers every remaining count. */
async function setFaults(
  request: APIRequestContext,
  faults: Faults,
): Promise<Required<Faults>> {
  return wpJson(request, 'admin', 'POST', 'wpu-dev/v1/faults', faults)
}

async function remainingFaults(
  request: APIRequestContext,
): Promise<Required<Faults>> {
  return wpJson(request, 'admin', 'GET', 'wpu-dev/v1/faults')
}

/** A 1600×1200 JPEG with every default sub-size below it, made by Imagick in WordPress. */
async function photoJpeg(request: APIRequestContext): Promise<Buffer> {
  const output = await wpEval(
    request,
    `$im = new Imagick();
     $im->newPseudoImage( 1600, 1200, 'gradient:navy-orange' );
     $im->setImageFormat( 'jpeg' );
     echo base64_encode( $im->getImageBlob() );`,
  )
  return Buffer.from(output, 'base64')
}

/** The same pixels with a JPEG comment, so every upload is a different file. */
function variantOf(jpeg: Buffer, label: string): Buffer {
  const text = Buffer.from(label, 'utf8')
  const segment = Buffer.alloc(4)
  segment.writeUInt16BE(0xfffe, 0)
  segment.writeUInt16BE(text.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), segment, text, jpeg.subarray(2)])
}

type ListedMedia = {
  id: number
  source_url: string
  missing_image_sizes: string[]
}

/** Every item whose file name carries `token`, duplicates included. */
async function mediaNamed(
  request: APIRequestContext,
  token: string,
): Promise<ListedMedia[]> {
  const items = await wpJson<ListedMedia[]>(
    request,
    'admin',
    'GET',
    `wp/v2/media?search=${token}&context=edit&per_page=100&status=inherit,private,trash&_fields=id,source_url,missing_image_sizes`,
  )
  return items.filter((item) => item.source_url.includes(token))
}

let data = new TestData()
let run = ''

test.beforeEach(async ({ request }) => {
  data = new TestData()
  run = uniqueName('resume')
  data.add(async () => {
    for (const item of await mediaNamed(request, run)) {
      await deleteMedia(request, item.id)
    }
  })
  data.add(async () => {
    await setFaults(request, NO_FAULTS)
  })
  await logInRequest(request)
})

test.afterEach(async () => {
  await data.remove()
})

test('uploads whose sub-sizes outlast PHP’s time limit finish in parallel, with every sub-size and no duplicate', async ({
  request,
}) => {
  const jpeg = await photoJpeg(request)
  // Every create dies; one also loses its attachment-id header, so the
  // server must find that item by its upload token.
  await setFaults(request, { die_in_subsizes: 4, drop_attachment_id: 1 })

  const names = ['a', 'b', 'c', 'd'].map((n) => `${run}-${n}.jpg`)
  const jobIds = await Promise.all(
    names.map((name) =>
      startUpload(request, {
        name,
        mimeType: 'image/jpeg',
        buffer: variantOf(jpeg, name),
      }),
    ),
  )
  const jobs: UploadJob[] = []
  for (const jobId of jobIds) {
    jobs.push(
      UploadJobSchema.parse(await finalJob(request, jobId, 'upload/jobs')),
    )
  }
  for (const job of jobs) {
    expect(job.error).toBeNull()
    expect(job.state).toBe('succeeded')
    expect(job.result?.item.sizesPending).toBe(false)
  }
  expect(await remainingFaults(request)).toMatchObject({
    die_in_subsizes: 0,
    drop_attachment_id: 0,
  })

  const media = await mediaNamed(request, run)
  expect(media.map((item) => item.id).sort()).toEqual(
    jobs.map((job) => job.result?.item.id).sort(),
  )
  for (const item of media) {
    expect(item.missing_image_sizes).toEqual([])
    expect(item.source_url).not.toMatch(/-\d+(-scaled)?\.jpg$/)
  }
})

test('an upload WordPress refuses after creating it is finished with a warning, without a duplicate', async ({
  request,
}) => {
  await setFaults(request, { refuse_create: 1 })
  // 1×1 PNG: WordPress completes it at once.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAABJRU5ErkJggg==',
    'base64',
  )
  const job = await uploadThroughApp(request, {
    name: `${run}-refused.png`,
    mimeType: 'image/png',
    buffer: png,
  })
  expect(job.error).toBeNull()
  expect(job.state).toBe('succeeded')
  expect((await remainingFaults(request)).refuse_create).toBe(0)
  expect(job.result?.warning).toBe(
    'WordPress saved the file but then refused part of the upload (HTTP 400: Invalid parameter(s): terms). Some of its details may be missing.',
  )
  const copies = await mediaNamed(request, run)
  expect(copies.map((item) => item.id)).toEqual([job.result?.item.id])
})

test('an upload whose post-process kept failing resumes on retry, without uploading again', async ({
  request,
}) => {
  // The server's retry policy is shortened in-process: with its own waits
  // the failure would take minutes.
  const server = await startServer()
  const { resumePolicy } = await import('../../server/src/lib/uploadResume.ts')
  const policy = { ...resumePolicy }
  resumePolicy.attempts = 2
  resumePolicy.backoffMs = [500]
  const app = await playwrightRequest.newContext({ baseURL: server.baseURL })
  data.add(async () => {
    Object.assign(resumePolicy, policy)
    await app.dispose()
    await server.stop()
  })
  await logInRequest(app)

  const jpeg = await photoJpeg(request)
  const name = `${run}-retry.jpg`
  const file = { name, mimeType: 'image/jpeg', buffer: variantOf(jpeg, name) }
  await setFaults(request, { die_in_subsizes: 1, fail_post_process: 2 })
  const failed = await uploadThroughApp(app, file)
  expect(failed.state).toBe('failed')
  expect(failed.error?.code).toBe('wp_upload_unfinished')
  const itemId = failed.error?.details?.itemId
  expect(typeof itemId).toBe('number')
  expect(await remainingFaults(request)).toMatchObject({
    die_in_subsizes: 0,
    fail_post_process: 0,
  })

  const retried = await uploadThroughApp(app, file)
  expect(retried.error).toBeNull()
  expect(retried.state).toBe('succeeded')
  expect(retried.result?.item.id).toBe(itemId)
  expect(retried.result?.item.sizesPending).toBe(false)
  const copies = await mediaNamed(request, run)
  expect(copies.map((item) => item.id)).toEqual([itemId])
  expect(copies[0]?.missing_image_sizes).toEqual([])
})
