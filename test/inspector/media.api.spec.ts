import { PluginMediaBatchResponseSchema } from '../../shared/library-api.schema.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  authorLogin,
  Created,
  type Credentials,
  type Json,
  makePng,
  plugin,
  rest,
} from '../support/plugin-api.ts'

// The companion plugin's POST /media/batch, as the Editor app user and as the separate Author.

// Uploads wait for WordPress to make every sub-size.
test.describe.configure({ mode: 'default', timeout: 120_000 })

const scratch = new Created()
test.afterAll(() => scratch.remove())

test.describe('POST /media/batch', () => {
  // Uploaded by the Editor, so it is "another user's item" for the Author.
  let mine: number
  let parentPost: number

  test.beforeAll(async () => {
    mine = (
      await scratch.upload('test-batch-mine.png', makePng(64, 48), 'image/png')
    ).id
    const post = await scratch.rest('POST', '/wp/v2/posts', {
      body: { title: 'Test batch parent', status: 'draft' },
    })
    parentPost = post.body.id
  })

  test('writes title, alt, caption and description, and answers with previous and stored values', async () => {
    const before = await plugin('GET', '/rev')
    const reply = await plugin('POST', '/media/batch', {
      body: {
        items: [
          {
            id: mine,
            set: {
              title: 'Tom & Jerry',
              alt: 'An <b>alt</b>',
              caption: 'Cap',
              description: 'Desc',
            },
          },
        ],
      },
    })
    expect(reply.status).toBe(200)
    PluginMediaBatchResponseSchema.parse(reply.body)
    const [result] = reply.body.results
    expect(result.ok).toBe(true)
    expect(result.previous).toEqual({
      title: 'test-batch-mine',
      alt: '',
      caption: '',
      description: '',
    })
    expect(result.item).toMatchObject({
      title: 'Tom & Jerry',
      alt: 'An alt',
      caption: 'Cap',
      description: 'Desc',
      post: null,
    })
    expect(reply.body.remaining).toEqual([])
    if (before.status === 200) expect(reply.body.rev).not.toBe(before.body.rev)
  })

  test('leaves modifiedAt alone for an alt-only change', async () => {
    const first = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { caption: 'Again' } }] },
    })
    const modifiedAt = first.body.results[0].item.modifiedAt
    await new Promise((resolve) => setTimeout(resolve, 1100))
    const reply = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { alt: 'Only alt' } }] },
    })
    expect(reply.body.results[0].item.alt).toBe('Only alt')
    expect(reply.body.results[0].item.modifiedAt).toBe(modifiedAt)
  })

  test('succeeds without changes when nothing differs', async () => {
    const reply = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { caption: 'Again' } }] },
    })
    expect(reply.body.results[0]).toMatchObject({
      ok: true,
      previous: { caption: 'Again' },
      item: { caption: 'Again' },
    })
  })

  test('appends a paragraph to the description', async () => {
    await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { description: 'First  \n' } }] },
    })
    const reply = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: {}, appendDescription: 'Second' }] },
    })
    expect(reply.body.results[0].previous).toEqual({ description: 'First  \n' })
    expect(reply.body.results[0].item.description).toBe('First\n\nSecond')
  })

  test('attaches and detaches with set.post', async () => {
    const attach = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { post: parentPost } }] },
    })
    expect(attach.body.results[0]).toMatchObject({
      ok: true,
      previous: { post: null },
      item: { post: parentPost },
    })
    const detach = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { post: null } }] },
    })
    expect(detach.body.results[0]).toMatchObject({
      ok: true,
      previous: { post: parentPost },
      item: { post: null },
    })
  })

  test('reports per-item errors without failing the request', async () => {
    const reply = await plugin('POST', '/media/batch', {
      body: {
        items: [
          { id: 999999, set: { caption: 'x' } },
          { id: mine, set: { post: 999999 } },
          { id: mine, set: { post: mine } },
        ],
      },
    })
    expect(reply.status).toBe(200)
    expect(reply.body.results.map((r: Json) => r.error?.code)).toEqual([
      'wpu_not_found',
      'wpu_post_not_found',
      'wpu_invalid_parent',
    ])
  })

  for (const [label, body, param] of [
    ['an unknown body key', { items: [], extra: 1 }, 'extra'],
    [
      'an unknown set key',
      { items: [{ id: 1, set: { colour: 'red' } }] },
      'items[0].set.colour',
    ],
    ['an empty set', { items: [{ id: 1, set: {} }] }, 'items[0].set'],
    ['post 0', { items: [{ id: 1, set: { post: 0 } }] }, 'items[0].set.post'],
    [
      'description with appendDescription',
      { items: [{ id: 1, set: { description: 'a' }, appendDescription: 'b' }] },
      'items[0].appendDescription',
    ],
    [
      'a title over 1000 characters',
      { items: [{ id: 1, set: { title: 'x'.repeat(1001) } }] },
      'items[0].set.title',
    ],
    ['no items', { items: [] }, 'items'],
  ] as const) {
    test(`rejects ${label} with 400 wpu_invalid_param`, async () => {
      const reply = await plugin('POST', '/media/batch', { body })
      expect(reply.status).toBe(400)
      expect(reply.body.code).toBe('wpu_invalid_param')
      expect(reply.body.data.param).toBe(param)
    })
  }

  test('rejects more than 100 items with wpu_too_many_items', async () => {
    const items = Array.from({ length: 101 }, (_, index) => ({
      id: index + 1,
      set: { caption: 'x' },
    }))
    const reply = await plugin('POST', '/media/batch', { body: { items } })
    expect(reply.status).toBe(400)
    expect(reply.body).toMatchObject({
      code: 'wpu_too_many_items',
      data: { max: 100 },
    })
  })

  test('answers 403 wpu_forbidden, never 401, without credentials', async () => {
    const reply = await plugin('POST', '/media/batch', {
      body: { items: [{ id: mine, set: { caption: 'x' } }] },
      as: null,
    })
    expect(reply.status).toBe(403)
    expect(reply.body.code).toBe('wpu_forbidden')
  })

  test.describe('as the Author', () => {
    test('edits own items and reports wpu_forbidden for other users’ items', async () => {
      const own = (
        await scratch.upload(
          'test-batch-author.png',
          makePng(32, 32),
          'image/png',
          authorLogin,
        )
      ).id
      const reply = await plugin('POST', '/media/batch', {
        as: authorLogin,
        body: {
          items: [
            {
              id: own,
              set: {
                caption: 'Mine',
                description: '<script>alert(1)</script>Text',
              },
            },
            { id: mine, set: { caption: 'Not mine' } },
          ],
        },
      })
      expect(reply.status).toBe(200)
      expect(reply.body.results[0]).toMatchObject({
        ok: true,
        item: { caption: 'Mine' },
      })
      // kses applies for users without unfiltered_html.
      expect(reply.body.results[0].item.description).not.toContain('<script>')
      expect(reply.body.results[1]).toMatchObject({
        ok: false,
        error: { code: 'wpu_forbidden' },
      })
    })

    test('reports unchanged and keeps modifiedAt when it sets the same title or caption with &', async () => {
      const own = (
        await scratch.upload(
          'test-batch-author-amp.png',
          makePng(32, 32),
          'image/png',
          authorLogin,
        )
      ).id
      await expectSameTextUnchanged(own, authorLogin)
    })

    test('can’t attach to a post the Author may not edit', async () => {
      const own = (
        await scratch.upload(
          'test-batch-author2.png',
          makePng(32, 32),
          'image/png',
          authorLogin,
        )
      ).id
      const reply = await plugin('POST', '/media/batch', {
        as: authorLogin,
        body: { items: [{ id: own, set: { post: parentPost } }] },
      })
      expect(reply.body.results[0]).toMatchObject({
        ok: false,
        error: { code: 'wpu_forbidden' },
      })
    })
  })
})

/**
 * Kses stores `&` as `&amp;` for users without `unfiltered_html`, so the
 * stored value differs from the one sent. Sending it again changes nothing.
 */
async function expectSameTextUnchanged(
  id: number,
  as?: Credentials,
): Promise<void> {
  const set = { title: 'Tom & Jerry', caption: 'Salt & pepper' }
  const first = await plugin('POST', '/media/batch', {
    as,
    body: { items: [{ id, set }] },
  })
  const stored = first.body.results[0].item
  expect(stored.title).toBe('Tom & Jerry')
  const raw = await rest('GET', `/wp/v2/media/${id}?context=edit`, { as })
  expect(raw.body.title.raw).toBe('Tom &amp; Jerry')

  // modifiedAt has whole seconds: a write after this would show.
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const again = await plugin('POST', '/media/batch', {
    as,
    body: { items: [{ id, set }] },
  })
  expect(again.body.results[0]).toMatchObject({
    ok: true,
    previous: { title: 'Tom & Jerry', caption: stored.caption },
    item: stored,
  })
}
