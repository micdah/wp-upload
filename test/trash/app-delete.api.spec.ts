import type { APIRequestContext } from '@playwright/test'
import {
  DeleteResponseSchema,
  RestoreResponseSchema,
  TrashSummarySchema,
} from '../../shared/library-api.schema.ts'
import { deleteItems, uploadThroughApp } from '../support/app-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'
import { DEFAULT_VARIANT, switchVariantFor } from '../support/variants.ts'
import { solidPng, TestData, uniqueName } from '../support/wordpress.ts'

// Delete and the Trash through the app, on images each test uploads: with
// MEDIA_TRASH off (the default) the Trash is refused and delete is for good;
// with the `trash=on` variant an item goes to the Trash and comes back.

let data = new TestData()

async function uploadScratch(request: APIRequestContext): Promise<number> {
  const job = await uploadThroughApp(request, {
    name: `${uniqueName('delete')}.png`,
    mimeType: 'image/png',
    buffer: solidPng(320, 200),
  })
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  const id = job.result?.item.id as number
  data.add(() => deleteItems(request, [id]))
  return id
}

async function deleteForGood(
  request: APIRequestContext,
  id: number,
): Promise<void> {
  const deleted = await request.post('api/library/items/delete', {
    data: { ids: [id], mode: 'delete' },
  })
  expect(deleted.status()).toBe(200)
  expect((await deleted.json()).results[0]).toEqual({
    id,
    ok: true,
    trash: null,
  })
  const gone = await request.get(`api/library/items?ids=${id}`)
  expect((await gone.json()).missing).toEqual([id])
}

test.beforeEach(async ({ request }) => {
  data = new TestData()
  await logInRequest(request)
})

test.afterEach(async () => {
  await data.remove()
})

test('trash answers its summary', async ({ request }) => {
  const response = await request.get('api/library/trash')
  expect(response.status()).toBe(200)
  TrashSummarySchema.parse(await response.json())
})

test('with the Trash off, items/delete refuses the Trash and deletes for good', async ({
  request,
}) => {
  const id = await uploadScratch(request)
  const refused = await request.post('api/library/items/delete', {
    data: { ids: [id], mode: 'trash' },
  })
  expect(refused.status()).toBe(409)
  expect((await refused.json()).code).toBe('wpu_trash_disabled')
  await deleteForGood(request, id)
})

test.describe('with the Trash on', () => {
  test.beforeEach(async ({ request }) => {
    data.add(() => switchVariantFor(request, DEFAULT_VARIANT))
    await switchVariantFor(request, { ...DEFAULT_VARIANT, trash: 'on' })
  })

  test('items/delete moves an item to the Trash, and trash/restore brings it back', async ({
    request,
  }) => {
    const id = await uploadScratch(request)
    const trashed = await request.post('api/library/items/delete', {
      data: { ids: [id], mode: 'trash' },
    })
    expect(trashed.status()).toBe(200)
    expect(
      DeleteResponseSchema.parse(await trashed.json()).results[0],
    ).toMatchObject({ id, ok: true })

    const restored = await request.post('api/library/trash/restore', {
      data: { ids: [id] },
    })
    expect(restored.status()).toBe(200)
    expect(
      RestoreResponseSchema.parse(await restored.json()).results[0],
    ).toMatchObject({ id, ok: true })
    await deleteForGood(request, id)
  })
})
