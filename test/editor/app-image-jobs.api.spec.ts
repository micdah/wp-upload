import type { APIRequestContext } from '@playwright/test'
import {
  ImageJobSchema,
  RegenerateJobSchema,
} from '../../shared/library-api.schema.ts'
import type { LibraryItemTile } from '../../shared/library-api.ts'
import {
  deleteItems,
  finalJob,
  modifiedAt,
  uploadThroughApp,
} from '../support/app-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'
import { solidPng, TestData, uniqueName } from '../support/wordpress.ts'

// The image jobs through the app, run by WordPress on an image each test
// uploads: edit with its Undo and Restore original, regenerating sizes, and
// replacing the file.

let data = new TestData()

async function uploadScratch(
  request: APIRequestContext,
): Promise<LibraryItemTile> {
  const job = await uploadThroughApp(request, {
    name: `${uniqueName('imagejob')}.png`,
    mimeType: 'image/png',
    buffer: solidPng(320, 200),
  })
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  const item = job.result?.item as LibraryItemTile
  data.add(() => deleteItems(request, [item.id]))
  return item
}

test.beforeEach(async ({ request }) => {
  data = new TestData()
  await logInRequest(request)
})

test.afterEach(async () => {
  await data.remove()
})

test('edit rotates the image in place; a stale undo fails, undo and restore bring it back', async ({
  request,
}) => {
  const image = await uploadScratch(request)
  const start = await request.post(`api/library/items/${image.id}/edit`, {
    data: {
      ops: [{ op: 'rotate', angle: 90 }],
      applyTo: 'all',
      expectedModified: await modifiedAt(request, image.id),
    },
  })
  expect(start.status()).toBe(202)
  const edited = ImageJobSchema.parse(
    await finalJob(request, (await start.json()).jobId),
  )
  expect(edited.state, JSON.stringify(edited.error)).toBe('succeeded')
  expect([edited.result?.item.width, edited.result?.item.height]).toEqual([
    image.height,
    image.width,
  ])
  expect(edited.result?.item.url).toBe(image.url)
  expect(edited.result?.item.undoable).toBe(true)

  const stale = await request.post(`api/library/items/${image.id}/edit/undo`, {
    data: { expectedModified: '2000-01-01T00:00:00Z' },
  })
  expect(await finalJob(request, (await stale.json()).jobId)).toMatchObject({
    state: 'failed',
    error: { code: 'wpu_stale' },
  })

  const undo = await request.post(`api/library/items/${image.id}/edit/undo`, {
    data: { expectedModified: edited.result?.item.modifiedAt },
  })
  const undone = ImageJobSchema.parse(
    await finalJob(request, (await undo.json()).jobId),
  )
  expect(undone.state, JSON.stringify(undone.error)).toBe('succeeded')
  expect(undone.result?.item.width).toBe(image.width)

  const restore = await request.post(`api/library/items/${image.id}/restore`, {
    data: { expectedModified: undone.result?.item.modifiedAt },
  })
  const restored = await finalJob(request, (await restore.json()).jobId)
  // After the undo there may be no original backup left: wpu_not_edited is
  // a correct answer too.
  if (restored.state === 'failed') {
    expect((restored as { error: { code: string } }).error.code).toBe(
      'wpu_not_edited',
    )
  }
})

test('items/regenerate reports per-item results', async ({ request }) => {
  const image = await uploadScratch(request)
  const start = await request.post('api/library/items/regenerate', {
    data: { ids: [image.id, 999999] },
  })
  expect(start.status()).toBe(202)
  const job = RegenerateJobSchema.parse(
    await finalJob(request, (await start.json()).jobId),
  )
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  expect(job.progress).toEqual({ done: 2, total: 2, unit: 'items' })
  expect(job.result?.results[0]).toMatchObject({ id: image.id, ok: true })
  expect(job.result?.results[1]).toMatchObject({
    id: 999999,
    ok: false,
    error: { code: 'wpu_not_found' },
  })
})

test('replace swaps the file and keeps the URL', async ({ request }) => {
  const image = await uploadScratch(request)
  const response = await request.post(`api/library/items/${image.id}/replace`, {
    multipart: {
      expectedModified: await modifiedAt(request, image.id),
      file: {
        name: 'replacement.png',
        mimeType: 'image/png',
        buffer: solidPng(160, 100),
      },
    },
  })
  expect(response.status()).toBe(202)
  const job = ImageJobSchema.parse(
    await finalJob(request, (await response.json()).jobId),
  )
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  expect([job.result?.item.width, job.result?.item.height]).toEqual([160, 100])
  expect(job.result?.item.url).toBe(image.url)
})
