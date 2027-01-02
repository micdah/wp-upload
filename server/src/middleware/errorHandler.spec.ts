import multer from 'multer'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { patchItem } from '../../../shared/routes/library.ts'
import { LibraryError } from '../lib/library/errors.ts'
import { listenerFor } from '../lib/library/specSupport.ts'
import { addRoute, createRouter } from '../lib/router.ts'
import { errorHandler } from './errorHandler.ts'

/** An app whose routes fail with `error`. */
function failingWith(error: unknown) {
  const router = createRouter()
  router.onError(errorHandler)
  router.get('/x', () => {
    throw error
  })
  return listenerFor(router)
}

function appTakingJson() {
  const router = createRouter()
  router.onError(errorHandler)
  addRoute(router, patchItem, (c) => c.json({}), { maxBodyBytes: 100 })
  return listenerFor(router)
}

describe('errorHandler', () => {
  it('answers with the envelope, never cached', async () => {
    const app = failingWith(new LibraryError(409, 'wpu_folder_cycle', 'Cycle.'))
    const res = await request(app).get('/x')
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ code: 'wpu_folder_cycle', message: 'Cycle.' })
    expect(res.headers['cache-control']).toBe('no-store')
  })

  it('maps multer’s file-size error to 413', async () => {
    const app = failingWith(new multer.MulterError('LIMIT_FILE_SIZE'))
    const res = await request(app).get('/x')
    expect(res.status).toBe(413)
    expect(res.body).toEqual({
      code: 'file_too_large',
      message: 'File exceeds the configured maximum size (MAX_FILE_SIZE_MB).',
    })
  })

  it('maps multer’s other errors to a 400 upload error', async () => {
    const err = new multer.MulterError('LIMIT_UNEXPECTED_FILE')
    const res = await request(failingWith(err)).get('/x')
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ code: 'upload_error', message: err.message })
  })

  it('logs a bug and answers 500 without its message', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const bug = new Error('boom')
    const res = await request(failingWith(bug)).get('/x')
    expect(res.status).toBe(500)
    expect(res.body).toEqual({
      code: 'internal_error',
      message: 'Something went wrong on the server.',
    })
    expect(consoleError).toHaveBeenCalledWith(bug)
  })

  it.each([
    ['malformed JSON', 'application/json', '{nope', 400, 'invalid_json'],
    ['a body that isn’t JSON', 'text/plain', 'x', 400, 'invalid_request'],
    [
      'an oversized body',
      'application/json',
      JSON.stringify({ alt: 'x'.repeat(100) }),
      413,
      'invalid_request_body',
    ],
  ])(
    'answers %s with a 4xx, without logging',
    async (_name, type, body, status, code) => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const res = await request(appTakingJson())
        .patch('/items/1')
        .set('Content-Type', type)
        .send(body)
      expect(res.status).toBe(status)
      expect(res.body.code).toBe(code)
      expect(consoleError).not.toHaveBeenCalled()
    },
  )
})
