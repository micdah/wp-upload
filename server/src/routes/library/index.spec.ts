import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { libraryRoutes } from '../../../../shared/routes/index.ts'
import {
  fakeLibrary,
  libraryApp,
  plugin,
  resetLibrary,
} from '../../lib/library/specSupport.ts'
import { libraryRouter } from './index.ts'

beforeEach(() => {
  fakeLibrary()
})

afterEach(async () => {
  await resetLibrary()
})

describe('libraryRouter', () => {
  it('registers exactly the routes of the contract', () => {
    const contract = Object.values(libraryRoutes).map(
      (route) => `${route.method} ${route.path}`,
    )
    const registered = libraryRouter.openAPIRegistry.definitions.flatMap(
      (definition) =>
        definition.type === 'route'
          ? [`${definition.route.method} ${definition.route.path}`]
          : [],
    )
    expect(registered.sort()).toEqual(contract.sort())
  })

  it('parses JSON bodies up to 4 MiB', async () => {
    const big = { name: 'x'.repeat(5 * 1024 * 1024), parent: 0 }
    const res = await request(libraryApp()).post('/folders').send(big)
    expect(res.status).toBe(413)
    expect(res.body.code).toBe('invalid_request_body')
  })

  it('answers malformed JSON with invalid_json', async () => {
    const res = await request(libraryApp())
      .post('/folders')
      .set('Content-Type', 'application/json')
      .send('{nope')
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('invalid_json')
  })

  it('compresses JSON of 1 kB or more', async () => {
    fakeLibrary({
      [plugin('GET', '/folders')]: () => ({
        rev: '1',
        mode: {
          pro: false,
          perUser: false,
          readOnly: false,
          colorsWritable: false,
        },
        folders: Array.from({ length: 50 }, (_, i) => ({
          id: i + 1,
          name: `Folder ${i + 1}`,
          parent: 0,
          ord: i,
          color: null,
          count: 0,
        })),
        counts: { all: 0, uncategorized: 0 },
      }),
    })
    const res = await request(libraryApp())
      .get('/folders')
      .set('Accept-Encoding', 'gzip')
    expect(res.headers['content-encoding']).toBe('gzip')
  })

  it('does not compress small answers', async () => {
    const res = await request(libraryApp())
      .get('/rev')
      .set('Accept-Encoding', 'gzip')
    expect(res.status).toBe(200)
    expect(res.headers['content-encoding']).toBeUndefined()
  })
})
