import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { app as server } from '../app.ts'
import { listenerFor } from '../lib/library/specSupport.ts'
import { createSessionToken, SESSION_COOKIE_NAME } from '../lib/session.ts'

const app = listenerFor(server)

function get(path: string) {
  return request(app)
    .get(path)
    .set('Cookie', `${SESSION_COOKIE_NAME}=${createSessionToken()}`)
}

describe('API docs', () => {
  it.each([
    '/api/docs',
    '/api/openapi.json',
    '/api/docs/swagger-ui-dist/swagger-ui.css',
  ])('%s needs a session', async (path) => {
    await request(app).get(path).expect(401)
  })

  it('serves the document, with requests relative to the mount path', async () => {
    const res = await get('/api/openapi.json').expect(200)
    expect(res.body.openapi).toBe('3.1.0')
    expect(res.body.servers).toEqual([{ url: '..' }])
    expect(res.body.paths).toHaveProperty('/api/library/collection')
    expect(res.body.paths).toHaveProperty('/session')
  })

  it('loads everything it needs from this server, by relative URL', async () => {
    const { text } = await get('/api/docs').expect(200)
    const urls = [...text.matchAll(/(?:src|href)="([^"]+)"/g)].map(
      (match) => match[1] as string,
    )
    expect(urls).toHaveLength(2)
    expect(text).toMatch(/url: ?"openapi\.json"/)
    for (const url of urls) {
      expect(url).toMatch(/^docs\//)
      await get(`/api/${url}`).expect(200)
    }
  })

  it('sends a trailing slash to the page whose links work', async () => {
    const res = await get('/api/docs/').expect(302)
    expect(res.headers.location).toBe('../docs')
  })

  it('serves no other file of the package', async () => {
    await get('/api/docs/swagger-ui-dist/package.json').expect(404)
  })
})
