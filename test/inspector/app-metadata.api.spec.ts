import {
  BatchResponseSchema,
  CollectionResponseSchema,
  ItemPatchResponseSchema,
  PostsResponseSchema,
  UsageResponseSchema,
} from '../../shared/library-api.schema.ts'
import { deleteItems, uploadThroughApp } from '../support/app-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'
import { solidPng, TestData, uniqueName } from '../support/wordpress.ts'

// The inspector's writes and lookups through the app against the stack's
// WordPress: saving a field, batch edits with their Undo, where-used, and the
// post picker's search.

let data = new TestData()

test.beforeEach(async ({ request }) => {
  data = new TestData()
  await logInRequest(request)
})

test.afterEach(async () => {
  await data.remove()
})

test('PATCH items/:id saves alt text, reports the previous value, and reads it back at once', async ({
  request,
}) => {
  const collection = await request.get('api/library/collection?type=image')
  const [id] = CollectionResponseSchema.parse(await collection.json()).rows
  const before = await request.get(`api/library/items?ids=${id}`)
  const previousAlt: string = (await before.json()).items[0].alt
  data.add(async () => {
    const restored = await request.patch(`api/library/items/${id}`, {
      data: { alt: previousAlt },
    })
    expect(restored.status()).toBe(200)
  })

  const text = `Alt ${uniqueName('patch')}`
  const response = await request.patch(`api/library/items/${id}`, {
    data: { alt: text },
  })
  expect(response.status()).toBe(200)
  const body = ItemPatchResponseSchema.parse(await response.json())
  expect(body.previous).toEqual({ alt: previousAlt })
  expect(body.item.alt).toBe(text)

  // The new rev reaches reads at once: no stale cache entry.
  const after = await request.get(`api/library/items?ids=${id}`)
  expect((await after.json()).items[0].alt).toBe(text)
})

test('items/batch changes metadata, and its previous values undo it', async ({
  request,
}) => {
  const job = await uploadThroughApp(request, {
    name: `${uniqueName('batch')}.png`,
    mimeType: 'image/png',
    buffer: solidPng(320, 200),
  })
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  const id = job.result?.item.id as number
  data.add(() => deleteItems(request, [id]))

  const response = await request.post('api/library/items/batch', {
    data: { ids: [id], set: { caption: 'Batch caption' } },
  })
  expect(response.status()).toBe(200)
  const [result] = BatchResponseSchema.parse(await response.json()).results
  expect(result?.ok).toBe(true)
  if (!result?.ok) return
  expect(result.item.caption).toBe('Batch caption')

  const undo = await request.post('api/library/items/batch', {
    data: { items: [{ id, set: result.previous }] },
  })
  expect(undo.status()).toBe(200)
  expect((await undo.json()).results[0].item.caption).toBe('')
})

test('usage answers for any ids, unknown ones with no uses', async ({
  request,
}) => {
  const collection = await request.get('api/library/collection')
  const [id] = CollectionResponseSchema.parse(await collection.json()).rows
  const response = await request.get(`api/library/usage?ids=${id},999999`)
  expect(response.status()).toBe(200)
  const body = UsageResponseSchema.parse(await response.json())
  expect(body.items.map((item) => item.id)).toEqual([id, 999999])
  expect(body.items[1]?.count).toBe(0)
})

test('posts lists published posts and searches them', async ({ request }) => {
  const response = await request.get('api/library/posts?limit=5')
  expect(response.status()).toBe(200)
  const body = PostsResponseSchema.parse(await response.json())
  expect(body.posts.length).toBeGreaterThan(0)
  expect(body.posts.length).toBeLessThanOrEqual(5)
  expect(body.posts.every((post) => post.status === 'publish')).toBe(true)

  const word = body.posts[0]?.title.split(' ')[0] ?? ''
  const search = await request.get(
    `api/library/posts?search=${encodeURIComponent(word)}`,
  )
  expect(search.status()).toBe(200)
  expect((await search.json()).posts.length).toBeGreaterThan(0)
})
