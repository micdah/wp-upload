import { afterEach, describe, expect, it, vi } from 'vitest'
import { call } from './call'
import { setHttpDeps } from './http'

let restore = () => {}
afterEach(() => restore())

/** Records the requests and answers them all with `{}`. */
function recordRequests() {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({}),
  )
  restore = setHttpDeps({ fetch })
  return fetch
}

describe('call', () => {
  it('fills the path, writes lists with commas and leaves out nulls', async () => {
    const fetch = recordRequests()
    await call('get', '/items', { query: { ids: [3, 1], view: null } })
    await call('patch', '/items/{id}', { params: { id: 7 }, body: { alt: '' } })
    await call('delete', '/upload/jobs/{id}', { params: { id: 'a/b' } })
    expect(fetch.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
      ['GET', 'api/library/items?ids=3,1'],
      ['PATCH', 'api/library/items/7'],
      ['DELETE', 'api/library/upload/jobs/a%2Fb'],
    ])
    expect(fetch.mock.calls[1]?.[1]?.body).toBe('{"alt":""}')
  })

  it('accepts only what the contract declares', () => {
    // Checked by the typecheck: an unused expectation is an error there.
    const _compileOnly = () => {
      // @ts-expect-error no such route
      call('get', '/nope', {})
      // @ts-expect-error the ids are required
      call('get', '/usage', { query: {} })
      // @ts-expect-error an unknown parameter
      call('get', '/facets', { query: { density: 3 } })
      // @ts-expect-error a body of the wrong shape
      call('post', '/items/delete', { body: { ids: [1], mode: 'purge' } })
      // @ts-expect-error the id of the path is missing
      call('patch', '/items/{id}', { body: { alt: 'x' } })
    }
  })
})
