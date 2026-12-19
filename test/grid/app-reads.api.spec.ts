import type { APIRequestContext } from '@playwright/test'
import {
  CollectionResponseSchema,
  FacetsSchema,
  ItemsFullResponseSchema,
  ItemsTileResponseSchema,
} from '../../shared/library-api.schema.ts'
import { ROW_STRIDE } from '../../shared/library-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'

// The grid's reads through the app against the stack's WordPress (the
// `small` seed): the collection's rows and ETag, its filters, the facets,
// and hydrating rows into items.

async function total(
  request: APIRequestContext,
  query: string,
): Promise<number> {
  const response = await request.get(`api/library/collection?${query}`)
  expect(response.status()).toBe(200)
  return CollectionResponseSchema.parse(await response.json()).total
}

test.beforeEach(async ({ request }) => {
  await logInRequest(request)
})

test('collection answers valid rows, and 304 for its ETag', async ({
  request,
}) => {
  // The ETag carries the library rev, which the plugin's index upkeep may
  // still move between two requests. A 200 is accepted only with a new
  // ETag, then the pair is repeated; a 200 with the same ETag fails at once.
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await request.get('api/library/collection')
    expect(response.status()).toBe(200)
    const body = CollectionResponseSchema.parse(await response.json())
    expect(body.rows.length).toBe(body.total * ROW_STRIDE)
    expect(body.total).toBeGreaterThan(0)
    const etag = response.headers().etag
    expect(etag).toBeTruthy()

    const again = await request.get('api/library/collection', {
      headers: { 'If-None-Match': etag ?? '' },
    })
    if (again.status() === 304) return
    expect(again.status()).toBe(200)
    expect(again.headers().etag).not.toBe(etag)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error('The library rev kept moving; no stable ETag to test')
})

test('collection echoes the filters, sort and search it applied', async ({
  request,
}) => {
  const response = await request.get(
    'api/library/collection?type=image&sort=size-desc&q=a',
  )
  expect(response.status()).toBe(200)
  expect((await response.json()).query).toMatchObject({
    type: 'image',
    sort: 'size-desc',
    q: 'a',
  })
})

test('facets answers valid counts', async ({ request }) => {
  const response = await request.get('api/library/facets')
  expect(response.status()).toBe(200)
  FacetsSchema.parse(await response.json())
})

test('facets answers controls that leave out each dimension’s own filter', async ({
  request,
}) => {
  const response = await request.get(
    'api/library/facets?type=image&orient=portrait',
  )
  expect(response.status()).toBe(200)
  const facets = FacetsSchema.parse(await response.json())
  const portrait = await total(request, 'orient=portrait')
  const images = await total(request, 'type=image')
  const sum = (counts: Record<string, number>) =>
    Object.values(counts).reduce((a, b) => a + b, 0)
  expect(facets.controls?.types.image).toBe(facets.view.total)
  expect(sum(facets.controls?.types ?? {})).toBe(portrait)
  expect(facets.controls?.orients.portrait).toBe(facets.view.total)
  expect(sum(facets.controls?.orients ?? {})).toBeLessThanOrEqual(images)
  expect(facets.controls?.missingAlt).toBe(facets.view.missingAlt)
})

test('items hydrates the first 100 collection rows with nothing missing', async ({
  request,
}) => {
  const collection = await request.get('api/library/collection')
  const { rows } = CollectionResponseSchema.parse(await collection.json())
  const ids: number[] = []
  for (let i = 0; i < rows.length && ids.length < 100; i += ROW_STRIDE) {
    ids.push(rows[i] as number)
  }
  const response = await request.get(`api/library/items?ids=${ids.join(',')}`)
  expect(response.status()).toBe(200)
  const body = ItemsTileResponseSchema.parse(await response.json())
  expect(body.missing).toEqual([])
  expect(body.items.map((item) => item.id)).toEqual(ids)
  // Rows and items agree on the dimensions.
  for (let i = 0; i < ids.length; i++) {
    const item = body.items[i]
    expect([item?.width, item?.height]).toEqual([
      rows[i * ROW_STRIDE + 1],
      rows[i * ROW_STRIDE + 2],
    ])
  }

  const full = await request.get(
    `api/library/items?ids=${ids.slice(0, 10).join(',')}&view=full`,
  )
  expect(full.status()).toBe(200)
  ItemsFullResponseSchema.parse(await full.json())
})
