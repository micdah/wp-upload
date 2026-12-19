import {
  EmptyTrashResponseSchema,
  PluginDeleteResponseSchema,
  PluginRestoreResponseSchema,
  TrashSummarySchema,
} from '../../shared/library-api.schema.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  authorLogin,
  type Credentials,
  editor,
  editorLogin,
  type Json,
  makePng,
  PLUGIN,
  plugin,
  resetVariant,
  rest,
  send,
  setVariant,
  upload,
} from '../support/plugin-api.ts'

// The companion plugin's POST /media/trash, /media/delete, GET /trash, POST /trash/restore and
// /trash/empty, with MEDIA_TRASH off (the default) and on.

// Uploads wait for WordPress to make every sub-size.
test.describe.configure({ mode: 'default', timeout: 120_000 })

async function freshItem(
  name: string,
  as: Credentials = editorLogin,
): Promise<number> {
  return (await upload(`${name}.png`, makePng(40, 30), 'image/png', as)).id
}

test.describe('Trash and delete', () => {
  test('GET /trash summarises the Trash', async () => {
    const reply = await plugin('GET', '/trash')
    expect(reply.status).toBe(200)
    TrashSummarySchema.parse(reply.body)
    expect(reply.body.days).toBeGreaterThanOrEqual(0)
  })

  test('POST /media/delete deletes permanently, with its files', async () => {
    const item = await upload('test-delete.png', makePng(40, 30), 'image/png')
    const reply = await plugin('POST', '/media/delete', {
      body: { ids: [item.id, 999999] },
    })
    expect(reply.status).toBe(200)
    PluginDeleteResponseSchema.parse(reply.body)
    expect(reply.body.results[0]).toEqual({
      id: item.id,
      ok: true,
      trash: null,
    })
    expect(reply.body.results[1]).toMatchObject({
      ok: false,
      error: { code: 'wpu_not_found' },
    })
    expect((await send(item.source_url)).status).toBe(404)
    const again = await plugin('POST', '/media/delete', {
      body: { ids: [item.id] },
    })
    expect(again.body.results[0].error.code).toBe('wpu_not_found')
  })

  for (const [route, body] of [
    ['/media/trash', { ids: [] }],
    ['/media/delete', { ids: [0] }],
    ['/trash/restore', { ids: 'x' }],
    ['/media/delete', { ids: [1], extra: true }],
  ] as const) {
    test(`${route} rejects ${JSON.stringify(body)} with 400`, async () => {
      const reply = await plugin('POST', route, { body })
      expect(reply.status).toBe(400)
      expect(reply.body.code).toBe('wpu_invalid_param')
    })
  }

  test('reads ids as JSON integers only, and answers once per distinct id', async () => {
    for (const route of ['/media/trash', '/media/delete', '/trash/restore']) {
      for (const raw of ['{"ids":[1.0]}', '{"ids":[1.5]}', '{"ids":["1"]}']) {
        const reply = await editor.raw('POST', `${PLUGIN}${route}`, raw)
        expect(reply.status, `${route} ${raw}`).toBe(400)
        expect(reply.body).toMatchObject({
          code: 'wpu_invalid_param',
          data: { param: 'ids' },
        })
      }
    }
    const batch = await editor.raw(
      'POST',
      `${PLUGIN}/media/batch`,
      '{"items":[{"id":1.0,"set":{"caption":"x"}}]}',
    )
    expect(batch.status).toBe(400)
    expect(batch.body.data.param).toBe('items[0].id')

    const item = await freshItem('test-delete-duplicates')
    const reply = await plugin('POST', '/media/delete', {
      body: { ids: [item, 999999, item, 999999] },
    })
    expect(reply.status).toBe(200)
    expect(reply.body.results.map((result: Json) => result.id)).toEqual([
      item,
      999999,
    ])
    expect(reply.body.results[0]).toEqual({ id: item, ok: true, trash: null })
  })

  test('rejects more than 100 ids with wpu_too_many_items', async () => {
    const reply = await plugin('POST', '/media/delete', {
      body: { ids: Array.from({ length: 101 }, (_, i) => i + 1) },
    })
    expect(reply.body).toMatchObject({
      code: 'wpu_too_many_items',
      data: { max: 100 },
    })
  })

  test('POST /trash/empty validates budgetMs', async () => {
    const reply = await plugin('POST', '/trash/empty', {
      body: { budgetMs: 50 },
    })
    expect(reply.status).toBe(400)
    expect(reply.body.data.param).toBe('budgetMs')
  })

  test.describe('as the Author', () => {
    test('can’t delete other users’ items, item by item', async () => {
      const others = await freshItem('test-delete-others')
      const own = await freshItem('test-delete-own', authorLogin)
      const reply = await plugin('POST', '/media/delete', {
        as: authorLogin,
        body: { ids: [others, own] },
      })
      expect(reply.status).toBe(200)
      expect(reply.body.results[0]).toMatchObject({
        ok: false,
        error: { code: 'wpu_forbidden' },
      })
      expect(reply.body.results[1]).toEqual({ id: own, ok: true, trash: null })
    })
  })
})

test.describe('Trash with MEDIA_TRASH off (the default)', () => {
  test('POST /media/trash answers 409 wpu_trash_disabled', async () => {
    const summary = await plugin('GET', '/trash')
    expect(summary.body.enabled).toBe(false)
    const reply = await plugin('POST', '/media/trash', { body: { ids: [1] } })
    expect(reply.status).toBe(409)
    expect(reply.body.code).toBe('wpu_trash_disabled')
  })
})

test.describe('Trash with MEDIA_TRASH on', () => {
  test.beforeAll(() => setVariant({ trash: 'on' }))
  test.afterAll(() => resetVariant())

  test('trashes, reports the trash state, and restores into the same folder', async () => {
    const id = await freshItem('test-trash')
    const trashed = await plugin('POST', '/media/trash', {
      body: { ids: [id] },
    })
    expect(trashed.status).toBe(200)
    PluginDeleteResponseSchema.parse(trashed.body)
    const state = trashed.body.results[0].trash
    expect(state.daysLeft).toBe((await plugin('GET', '/trash')).body.days)
    expect(Date.parse(state.trashedAt)).toBeGreaterThan(Date.now() - 120_000)

    // Already trashed: succeeds with its existing state.
    const again = await plugin('POST', '/media/trash', { body: { ids: [id] } })
    expect(again.body.results[0]).toEqual({ id, ok: true, trash: state })

    const summary = await plugin('GET', '/trash')
    expect(summary.body).toMatchObject({ enabled: true })
    expect(summary.body.count).toBeGreaterThanOrEqual(1)

    const restored = await plugin('POST', '/trash/restore', {
      body: { ids: [id] },
    })
    PluginRestoreResponseSchema.parse(restored.body)
    expect(restored.body.results[0]).toMatchObject({ id, ok: true })
    const item = await rest(
      'GET',
      `/wp/v2/media/${id}?context=edit&_fields=status`,
    )
    expect(item.body.status).toBe('inherit')

    const notTrashed = await plugin('POST', '/trash/restore', {
      body: { ids: [id] },
    })
    expect(notTrashed.body.results[0]).toMatchObject({
      ok: false,
      error: { code: 'wpu_not_trashed' },
    })
  })

  test('restores a filed item into its FileBird folder', async () => {
    const list = await rest('GET', '/wp/v2/media?per_page=100&_fields=id,wpu')
    const filed = list.body.find((item: Json) => item.wpu.folder > 0)
    expect(filed, 'the seed files items in FileBird folders').toBeDefined()
    await plugin('POST', '/media/trash', { body: { ids: [filed.id] } })
    const restored = await plugin('POST', '/trash/restore', {
      body: { ids: [filed.id] },
    })
    expect(restored.body.results[0]).toEqual({
      id: filed.id,
      ok: true,
      folder: filed.wpu.folder,
    })
  })

  test('empties the Trash oldest first, within the budget', async () => {
    const ids = [
      await freshItem('test-empty-1'),
      await freshItem('test-empty-2'),
    ]
    await plugin('POST', '/media/trash', { body: { ids } })
    const reply = await plugin('POST', '/trash/empty', {
      body: { budgetMs: 20000 },
    })
    expect(reply.status).toBe(200)
    EmptyTrashResponseSchema.parse(reply.body)
    expect(reply.body.deleted).toBeGreaterThanOrEqual(2)
    expect(reply.body.remaining).toBe(0)
    const gone = await plugin('POST', '/trash/restore', { body: { ids } })
    expect(gone.body.results.map((r: Json) => r.error?.code)).toEqual([
      'wpu_not_found',
      'wpu_not_found',
    ])
  })

  test.describe('as the Author', () => {
    test('GET /trash counts only the items the Author sees in the Trash', async () => {
      const others = await freshItem('test-trash-count-others')
      const own = await freshItem('test-trash-count-own', authorLogin)
      await plugin('POST', '/media/trash', { body: { ids: [others, own] } })
      try {
        const asAuthor = await plugin('GET', '/trash', { as: authorLogin })
        expect(asAuthor.status).toBe(200)
        TrashSummarySchema.parse(asAuthor.body)
        const authorTrash = await plugin('GET', '/collection?folder=trash', {
          as: authorLogin,
        })
        expect(authorTrash.status).toBe(200)
        expect(asAuthor.body.count).toBe(authorTrash.body.total)
        expect(asAuthor.body.count).toBeGreaterThanOrEqual(1)

        const asEditor = await plugin('GET', '/trash')
        const editorTrash = await plugin('GET', '/collection?folder=trash')
        expect(asEditor.body.count).toBe(editorTrash.body.total)
        expect(asEditor.body.count).toBeGreaterThan(asAuthor.body.count)
        expect(asEditor.body.bytes).toBeGreaterThan(asAuthor.body.bytes)
      } finally {
        await plugin('POST', '/media/delete', { body: { ids: [others, own] } })
      }
    })

    test('trashes own items only, and empty skips other users’ items', async () => {
      const others = await freshItem('test-trash-others')
      const own = await freshItem('test-trash-own', authorLogin)
      const reply = await plugin('POST', '/media/trash', {
        as: authorLogin,
        body: { ids: [others, own] },
      })
      expect(reply.body.results[0]).toMatchObject({
        ok: false,
        error: { code: 'wpu_forbidden' },
      })
      expect(reply.body.results[1]).toMatchObject({ ok: true })

      await plugin('POST', '/media/trash', { body: { ids: [others] } })
      const emptied = await plugin('POST', '/trash/empty', {
        as: authorLogin,
        body: {},
      })
      expect(emptied.body.skipped).toBeGreaterThanOrEqual(1)
      expect(emptied.body.remaining).toBe(0)
      const left = await plugin('POST', '/trash/restore', {
        body: { ids: [others] },
      })
      expect(left.body.results[0]).toMatchObject({ ok: true })
    })
  })
})
