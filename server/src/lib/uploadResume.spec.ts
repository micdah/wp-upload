import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { wpAxios } from '../config/wpClient.ts'
import {
  httpError,
  networkError,
  okResponse,
  timeoutError,
  wpErrorResponse,
} from './library/specSupport.ts'
import {
  attachmentIdOf,
  createAttachment,
  type FoundBy,
  resetUploadResumeForTests,
  resumePolicy,
  UnfinishedUploadError,
  type UploadedFile,
  type WpAttachment,
} from './uploadResume.ts'

const ID = 4711
const POST_PROCESS = `POST /wp-json/wp/v2/media/${ID}/post-process`
const BY_TOKEN = 'GET /wp-json/wp-upload/v1/media/by-upload-token/'
const STATUS = `GET /wp-json/wp/v2/media/${ID}`
/** The remembered item is still there (read before a retry finishes it). */
const present = () => ({ id: ID, status: 'inherit' })
const FINISHED: WpAttachment = {
  id: ID,
  status: 'inherit',
  title: { rendered: 'IMG_0042' },
  source_url: 'https://example.com/wp-content/uploads/2026/12/IMG_0042.jpg',
  mime_type: 'image/jpeg',
}

const policy = { ...resumePolicy }
let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-resume-'))
  resumePolicy.backoffMs = [0]
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  Object.assign(resumePolicy, policy)
  resetUploadResumeForTests()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

function tempFile(name = 'IMG_0042.jpg', content = 'jpeg bytes'): UploadedFile {
  const filePath = path.join(dir, `${Math.random()}`)
  fs.writeFileSync(filePath, content)
  return {
    path: filePath,
    size: Buffer.byteLength(content),
    originalname: name,
  }
}

/** A 500 from WordPress's fatal-error handler: HTML, with the header. */
function fatal(id: number | null = ID) {
  return httpError(
    500,
    '<!DOCTYPE html><html>critical error</html>',
    id === null ? {} : { 'x-wp-upload-attachment-id': String(id) },
  )
}

/** PHP killed outright: the proxy's 502, no header. */
const killed = () => httpError(502, '<html>502 Bad Gateway</html>')

type Handler = (config: AxiosRequestConfig) => unknown

/**
 * Answers `wpAxios.request` by `METHOD /path` (a key ending in `/` matches
 * every path below it); throws for anything else.
 */
function fakeRequests(routes: Record<string, Handler>) {
  return vi.spyOn(wpAxios, 'request').mockImplementation(async (config) => {
    const key = `${String(config.method).toUpperCase()} ${config.url}`
    const handler =
      routes[key] ??
      Object.entries(routes).find(
        ([route]) => route.endsWith('/') && key.startsWith(route),
      )?.[1]
    if (!handler) throw new Error(`unexpected request ${key}`)
    return okResponse(await handler(config))
  })
}

function calls(spy: ReturnType<typeof fakeRequests>, key: string) {
  return spy.mock.calls.filter(([config]) =>
    `${String(config.method).toUpperCase()} ${config.url}`.startsWith(key),
  )
}

/** Answers with `failures` thrown in turn, then the finished attachment. */
function postProcessAfter(...failures: unknown[]): Handler {
  return () => {
    const failure = failures.shift()
    if (failure !== undefined) throw failure
    return FINISHED
  }
}

/** A WordPress that stores each create's token, so the plugin can find it. */
function tokenStore(status = 'inherit') {
  const ids = new Map<string, number>()
  return {
    ids,
    /** a create that made item `id` with `token`, then died with `failure` */
    dies(id: number, failure: unknown) {
      return async (token: string): Promise<WpAttachment> => {
        ids.set(token, id)
        throw failure
      }
    },
    lookup: ((config) => {
      const token = String(config.url).split('/').pop() ?? ''
      const id = ids.get(token)
      if (id === undefined) {
        throw wpErrorResponse(
          404,
          'wpu_not_found',
          'No media item has this upload token.',
        )
      }
      return { id, status }
    }) satisfies Handler,
  }
}

describe('createAttachment', () => {
  it('returns what WordPress created when the upload succeeds', async () => {
    const spy = fakeRequests({})
    const send = vi.fn(async (_token: string) => FINISHED)
    await expect(createAttachment(tempFile(), send)).resolves.toBe(FINISHED)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(spy).not.toHaveBeenCalled()
  })

  it('sends a fresh token with every upload', async () => {
    fakeRequests({})
    const send = vi.fn(async (_token: string) => FINISHED)
    await createAttachment(tempFile(), send)
    await createAttachment(tempFile(), send)
    expect(send.mock.calls[0]?.[0]).not.toBe(send.mock.calls[1]?.[0])
  })

  it('finishes the sub-sizes of the item the header names', async () => {
    const spy = fakeRequests({ [POST_PROCESS]: postProcessAfter() })
    const onFound = vi.fn()
    const onWarning = vi.fn()
    await expect(
      createAttachment(
        tempFile(),
        async () => {
          throw fatal()
        },
        { onFound, onWarning },
      ),
    ).resolves.toEqual(FINISHED)
    const [postProcess] = calls(spy, POST_PROCESS)
    expect(postProcess?.[0].data).toEqual({ action: 'create-image-subsizes' })
    expect(calls(spy, BY_TOKEN)).toHaveLength(0)
    expect(onFound).toHaveBeenCalledWith('header', ID)
    // WordPress died: post-process repaired all of it.
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('reads the header in any case', () => {
    const upper = httpError(500, '', { 'X-WP-Upload-Attachment-ID': ' 12 ' })
    expect(attachmentIdOf(upper)).toBe(12)
    expect(
      attachmentIdOf(httpError(500, '', { 'x-wp-upload-attachment-id': 'x' })),
    ).toBeNull()
    expect(attachmentIdOf(networkError('ECONNRESET'))).toBeNull()
  })

  it('calls post-process again until it answers 200', async () => {
    const spy = fakeRequests({
      [POST_PROCESS]: postProcessAfter(fatal(), networkError('ECONNRESET')),
    })
    const send = async () => {
      throw fatal()
    }
    await expect(createAttachment(tempFile(), send)).resolves.toEqual(FINISHED)
    expect(calls(spy, POST_PROCESS)).toHaveLength(3)
  })

  describe('without the header', () => {
    it.each<[string, () => unknown]>([
      ['PHP killed (a proxy’s 502)', killed],
      ['a reset', () => networkError('ECONNRESET')],
      ['a timeout', timeoutError],
      ['a fatal-error page', () => fatal(null)],
      [
        'the fatal-error handler’s JSON',
        () =>
          wpErrorResponse(
            500,
            'internal_server_error',
            '<p>There has been a critical error on this website.</p>',
          ),
      ],
    ])(
      'finds the item by its upload token after %s',
      async (_label, failure) => {
        const wp = tokenStore()
        const spy = fakeRequests({
          [BY_TOKEN]: wp.lookup,
          [POST_PROCESS]: postProcessAfter(),
        })
        const onFound = vi.fn<(how: FoundBy, id: number) => void>()
        await expect(
          createAttachment(tempFile(), wp.dies(ID, failure()), { onFound }),
        ).resolves.toEqual(FINISHED)
        const [lookup] = calls(spy, BY_TOKEN)
        expect(lookup?.[0].url).toBe(
          `/wp-json/wp-upload/v1/media/by-upload-token/${[...wp.ids.keys()][0]}`,
        )
        expect(onFound).toHaveBeenCalledWith('token', ID)
      },
    )

    it('fails as before when no item has the token', async () => {
      const spy = fakeRequests({ [BY_TOKEN]: tokenStore().lookup })
      const failure = killed()
      await expect(
        createAttachment(tempFile(), async () => {
          throw failure
        }),
      ).rejects.toBe(failure)
      expect(calls(spy, BY_TOKEN)).toHaveLength(1)
      expect(calls(spy, 'POST')).toHaveLength(0)
    })

    it('fails as before when the plugin can’t look tokens up', async () => {
      fakeRequests({
        [BY_TOKEN]: () =>
          Promise.reject(wpErrorResponse(404, 'rest_no_route', 'No route')),
      })
      const failure = killed()
      await expect(
        createAttachment(tempFile(), async () => {
          throw failure
        }),
      ).rejects.toBe(failure)
    })

    it('asks again while WordPress is still down', async () => {
      const wp = tokenStore()
      let down = 2
      const spy = fakeRequests({
        [BY_TOKEN]: (config) => {
          if (down-- > 0) throw killed()
          return wp.lookup(config)
        },
        [POST_PROCESS]: postProcessAfter(),
      })
      await expect(
        createAttachment(tempFile(), wp.dies(ID, killed())),
      ).resolves.toEqual(FINISHED)
      expect(calls(spy, BY_TOKEN)).toHaveLength(3)
    })

    it('never hands one upload’s item to another, even with the same name', async () => {
      const wp = tokenStore()
      fakeRequests({
        [BY_TOKEN]: wp.lookup,
        'POST /wp-json/wp/v2/media/': (config) => ({
          ...FINISHED,
          id: Number(String(config.url).split('/')[5]),
        }),
      })
      // Two different IMG_0042.jpg from two cards: the first died before
      // WordPress created anything, the second after.
      const first = createAttachment(
        tempFile('IMG_0042.jpg', 'card one'),
        async () => {
          throw killed()
        },
      )
      const second = createAttachment(
        tempFile('IMG_0042.jpg', 'card two'),
        wp.dies(51, killed()),
      )
      await expect(first).rejects.toMatchObject({
        response: { status: 502 },
      })
      await expect(second).resolves.toMatchObject({ id: 51 })
    })
  })

  it('looks the token up after WordPress’s own JSON 500 without the header', async () => {
    const wp = tokenStore()
    const spy = fakeRequests({ [BY_TOKEN]: wp.lookup })
    const failure = wpErrorResponse(
      500,
      'rest_upload_unknown_error',
      'The uploaded file could not be moved.',
    )
    await expect(
      createAttachment(tempFile(), async () => {
        throw failure
      }),
    ).rejects.toBe(failure)
    expect(calls(spy, BY_TOKEN)).toHaveLength(1)
    expect(calls(spy, 'POST')).toHaveLength(0)
  })

  it('finishes the item after a JSON 500 that came after the insert', async () => {
    // e.g. a REST field's update or a hook's wp_die(), before the header.
    const wp = tokenStore()
    fakeRequests({
      [BY_TOKEN]: wp.lookup,
      [POST_PROCESS]: postProcessAfter(),
    })
    const failure = wpErrorResponse(
      500,
      'rest_meta_database_error',
      'Could not update the meta value in the database.',
    )
    await expect(
      createAttachment(tempFile(), wp.dies(ID, failure)),
    ).resolves.toEqual(FINISHED)
  })

  it.each<[string, () => unknown]>([
    ['403', () => wpErrorResponse(403, 'wpu_forbidden', 'No')],
    [
      '409 (several items)',
      () => wpErrorResponse(409, 'wpu_upload_token_conflict', 'Several items'),
    ],
  ])(
    'fails as before when the lookup answers %s, and a retry uploads afresh',
    async (_label, refusal) => {
      const spy = fakeRequests({ [BY_TOKEN]: () => Promise.reject(refusal()) })
      const failure = killed()
      await expect(
        createAttachment(tempFile(), async () => {
          throw failure
        }),
      ).rejects.toBe(failure)
      expect(calls(spy, BY_TOKEN)).toHaveLength(1)
      expect(calls(spy, 'POST')).toHaveLength(0)

      vi.restoreAllMocks()
      const retry = fakeRequests({})
      const send = vi.fn(async () => FINISHED)
      await expect(createAttachment(tempFile(), send)).resolves.toEqual(
        FINISHED,
      )
      expect(send).toHaveBeenCalledTimes(1)
      expect(retry).not.toHaveBeenCalled()
    },
  )

  it('fails without post-process when the lookup finds the item in the Trash', async () => {
    const wp = tokenStore('trash')
    const spy = fakeRequests({ [BY_TOKEN]: wp.lookup })
    const failure = killed()
    await expect(
      createAttachment(tempFile(), wp.dies(ID, failure)),
    ).rejects.toBe(failure)
    expect(calls(spy, 'POST')).toHaveLength(0)
  })

  describe('a lookup that can’t answer', () => {
    /** The create died, and every lookup of its token got a 502. */
    async function unanswered(wp: ReturnType<typeof tokenStore>) {
      resumePolicy.lookupAttempts = 2
      const spy = fakeRequests({ [BY_TOKEN]: () => Promise.reject(killed()) })
      const failure = killed()
      await expect(
        createAttachment(tempFile(), wp.dies(ID, failure)),
      ).rejects.toBe(failure)
      expect(calls(spy, BY_TOKEN)).toHaveLength(2)
      vi.restoreAllMocks()
    }

    it('keeps the token, so a retry finishes the item instead of uploading it again', async () => {
      const wp = tokenStore()
      await unanswered(wp)
      const spy = fakeRequests({
        [BY_TOKEN]: wp.lookup,
        [POST_PROCESS]: postProcessAfter(),
      })
      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      const onFound = vi.fn()
      await expect(
        createAttachment(tempFile(), send, { onFound }),
      ).resolves.toEqual(FINISHED)
      expect(send).not.toHaveBeenCalled()
      expect(onFound).toHaveBeenCalledWith('retry', ID)
      expect(calls(spy, BY_TOKEN)[0]?.[0].url).toContain([...wp.ids.keys()][0])

      // Finished: the next upload of the file is new.
      const again = vi.fn(async () => ({ ...FINISHED, id: ID + 2 }))
      await createAttachment(tempFile(), again)
      expect(again).toHaveBeenCalledTimes(1)
    })

    it('uploads afresh on a retry once the lookup says no item has the token', async () => {
      await unanswered(tokenStore())
      const spy = fakeRequests({ [BY_TOKEN]: tokenStore().lookup })
      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      await expect(createAttachment(tempFile(), send)).resolves.toMatchObject({
        id: ID + 1,
      })
      expect(send).toHaveBeenCalledTimes(1)
      expect(calls(spy, BY_TOKEN)).toHaveLength(1)
    })

    it('uploads afresh, without post-process, when the token’s item is in the Trash', async () => {
      const wp = tokenStore()
      await unanswered(wp)
      const spy = fakeRequests({
        [BY_TOKEN]: (config) => ({
          ...(wp.lookup(config) as object),
          status: 'trash',
        }),
      })
      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      await expect(createAttachment(tempFile(), send)).resolves.toMatchObject({
        id: ID + 1,
      })
      expect(send).toHaveBeenCalledTimes(1)
      expect(calls(spy, 'POST')).toHaveLength(0)
    })

    it('refuses a retry, without uploading, while WordPress still can’t say', async () => {
      await unanswered(tokenStore())
      const down = killed()
      fakeRequests({ [BY_TOKEN]: () => Promise.reject(down) })
      const send = vi.fn(async () => FINISHED)
      await expect(createAttachment(tempFile(), send)).rejects.toBe(down)
      expect(send).not.toHaveBeenCalled()
    })

    it('keeps the token when the upload is cancelled during the lookup', async () => {
      resumePolicy.backoffMs = [60_000]
      const wp = tokenStore()
      const controller = new AbortController()
      fakeRequests({
        [BY_TOKEN]: () => {
          setTimeout(() => controller.abort(), 5)
          return Promise.reject(killed())
        },
      })
      await expect(
        createAttachment(tempFile(), wp.dies(ID, killed()), {
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: 'AbortError' })

      vi.restoreAllMocks()
      fakeRequests({
        [BY_TOKEN]: wp.lookup,
        [POST_PROCESS]: postProcessAfter(),
      })
      const send = vi.fn(async () => FINISHED)
      await expect(createAttachment(tempFile(), send)).resolves.toEqual(
        FINISHED,
      )
      expect(send).not.toHaveBeenCalled()
    })
  })

  describe('after a 4xx', () => {
    /** core's answer when e.g. handle_terms fails after the insert */
    const termsRefused = () =>
      wpErrorResponse(400, 'rest_invalid_param', 'Invalid parameter(s): terms')
    const warning =
      'WordPress saved the file but then refused part of the upload (HTTP 400: Invalid parameter(s): terms). Some of its details may be missing.'

    it('finishes the item its token finds, with a warning', async () => {
      const wp = tokenStore()
      const spy = fakeRequests({
        [BY_TOKEN]: wp.lookup,
        [POST_PROCESS]: postProcessAfter(),
      })
      const onFound = vi.fn()
      const onWarning = vi.fn()
      await expect(
        createAttachment(tempFile(), wp.dies(ID, termsRefused()), {
          onFound,
          onWarning,
        }),
      ).resolves.toEqual(FINISHED)
      expect(onFound).toHaveBeenCalledWith('token', ID)
      expect(onWarning).toHaveBeenCalledWith(warning)
      expect(calls(spy, POST_PROCESS)).toHaveLength(1)
    })

    it('finishes the item the header names, with a warning, without a lookup', async () => {
      const spy = fakeRequests({ [POST_PROCESS]: postProcessAfter() })
      const onWarning = vi.fn()
      const failure = httpError(403, '<html>Forbidden</html>', {
        'x-wp-upload-attachment-id': String(ID),
      })
      await expect(
        createAttachment(
          tempFile(),
          async () => {
            throw failure
          },
          { onWarning },
        ),
      ).resolves.toEqual(FINISHED)
      expect(calls(spy, BY_TOKEN)).toHaveLength(0)
      expect(onWarning).toHaveBeenCalledWith(
        'WordPress saved the file but then refused part of the upload (HTTP 403). Some of its details may be missing.',
      )
    })

    it.each<[string, () => unknown]>([
      [
        '413',
        () => wpErrorResponse(413, 'rest_upload_file_too_big', 'Too big'),
      ],
      ['401', () => wpErrorResponse(401, 'incorrect_password', 'Nope.')],
    ])(
      'fails unchanged after a %s that created nothing, and a retry uploads afresh',
      async (_label, refusal) => {
        // A 401 lookup finds nothing either.
        const spy = fakeRequests({ [BY_TOKEN]: tokenStore().lookup })
        const failure = refusal()
        await expect(
          createAttachment(tempFile(), async () => {
            throw failure
          }),
        ).rejects.toBe(failure)
        expect(calls(spy, BY_TOKEN)).toHaveLength(1)
        expect(calls(spy, 'POST')).toHaveLength(0)

        spy.mockClear()
        const send = vi.fn(async () => FINISHED)
        await createAttachment(tempFile(), send)
        expect(send).toHaveBeenCalledTimes(1)
        expect(spy).not.toHaveBeenCalled()
      },
    )
  })

  it('keeps the attachment id when post-process keeps failing', async () => {
    resumePolicy.attempts = 3
    const spy = fakeRequests({ [POST_PROCESS]: () => Promise.reject(fatal()) })
    const error = await createAttachment(tempFile(), async () => {
      throw fatal()
    }).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(UnfinishedUploadError)
    expect(error).toMatchObject({
      status: 502,
      code: 'wp_upload_unfinished',
      attachmentId: ID,
    })
    expect((error as Error).message).toContain('HTTP 500')
    expect(calls(spy, POST_PROCESS)).toHaveLength(3)
  })

  it('stops once the time budget is spent', async () => {
    resumePolicy.backoffMs = [50]
    resumePolicy.budgetMs = 120
    const spy = fakeRequests({ [POST_PROCESS]: () => Promise.reject(fatal()) })
    await expect(
      createAttachment(tempFile(), async () => {
        throw fatal()
      }),
    ).rejects.toBeInstanceOf(UnfinishedUploadError)
    expect(calls(spy, POST_PROCESS).length).toBeLessThan(resumePolicy.attempts)
  })

  it.each([401, 403, 400])(
    'passes a post-process %i on unchanged, keeping the item for a retry',
    async (status) => {
      const refusal = wpErrorResponse(status, 'rest_cannot_edit', 'No')
      fakeRequests({ [POST_PROCESS]: () => Promise.reject(refusal) })
      await expect(
        createAttachment(tempFile(), async () => {
          throw fatal()
        }),
      ).rejects.toBe(refusal)

      vi.restoreAllMocks()
      fakeRequests({ [STATUS]: present, [POST_PROCESS]: postProcessAfter() })
      const send = vi.fn(async () => FINISHED)
      await expect(createAttachment(tempFile(), send)).resolves.toEqual(
        FINISHED,
      )
      expect(send).not.toHaveBeenCalled()
    },
  )

  describe('a retry of the same file', () => {
    async function failOnce(file: UploadedFile) {
      resumePolicy.attempts = 1
      fakeRequests({ [POST_PROCESS]: () => Promise.reject(fatal()) })
      await expect(
        createAttachment(file, async () => {
          throw fatal()
        }),
      ).rejects.toBeInstanceOf(UnfinishedUploadError)
      vi.restoreAllMocks()
    }

    it('resumes the attachment without uploading again', async () => {
      await failOnce(tempFile())
      // The retry arrives as a new temp file with the same bytes.
      const spy = fakeRequests({
        [STATUS]: present,
        [POST_PROCESS]: postProcessAfter(),
      })
      const send = vi.fn(async () => FINISHED)
      const onResume = vi.fn()
      const onFound = vi.fn()
      await expect(
        createAttachment(tempFile(), send, { onResume, onFound }),
      ).resolves.toEqual(FINISHED)
      expect(send).not.toHaveBeenCalled()
      expect(onResume).toHaveBeenCalledTimes(1)
      expect(onFound).toHaveBeenCalledWith('retry', ID)
      expect(calls(spy, POST_PROCESS)).toHaveLength(1)
      expect(calls(spy, STATUS)[0]?.[0].params).toEqual({
        context: 'edit',
        _fields: 'id,status',
      })

      // Finished: a later upload of the same file is a new upload again.
      const again = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      await createAttachment(tempFile(), again)
      expect(again).toHaveBeenCalledTimes(1)
    })

    it('uploads a file with other bytes under the same name and size', async () => {
      await failOnce(tempFile('IMG_0042.jpg', 'jpeg bytes'))
      const spy = fakeRequests({})
      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      await createAttachment(tempFile('IMG_0042.jpg', 'JPEG BYTES'), send)
      expect(send).toHaveBeenCalledTimes(1)
      expect(spy).not.toHaveBeenCalled()
    })

    it.each([404, 410])(
      'uploads afresh, without post-process, when the attachment is gone (%i)',
      async (status) => {
        await failOnce(tempFile())
        const spy = fakeRequests({
          [STATUS]: () =>
            Promise.reject(
              wpErrorResponse(status, 'rest_post_invalid_id', 'Invalid'),
            ),
        })
        const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
        await expect(createAttachment(tempFile(), send)).resolves.toMatchObject(
          { id: ID + 1 },
        )
        expect(send).toHaveBeenCalledTimes(1)
        expect(calls(spy, 'POST')).toHaveLength(0)
      },
    )

    it('uploads afresh when post-process finds the attachment deleted', async () => {
      await failOnce(tempFile())
      fakeRequests({
        [STATUS]: present,
        [POST_PROCESS]: () =>
          Promise.reject(
            wpErrorResponse(404, 'rest_post_invalid_id', 'Invalid'),
          ),
      })
      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      await expect(createAttachment(tempFile(), send)).resolves.toMatchObject({
        id: ID + 1,
      })
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('uploads afresh, without post-process, when the attachment is in the Trash', async () => {
      await failOnce(tempFile())
      const spy = fakeRequests({
        [STATUS]: () => ({ id: ID, status: 'trash' }),
      })
      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      await expect(createAttachment(tempFile(), send)).resolves.toMatchObject({
        id: ID + 1,
      })
      expect(send).toHaveBeenCalledTimes(1)
      expect(calls(spy, 'POST')).toHaveLength(0)

      // And it is forgotten: the next upload of the file is new as well.
      const again = vi.fn(async () => ({ ...FINISHED, id: ID + 2 }))
      await createAttachment(tempFile(), again)
      expect(again).toHaveBeenCalledTimes(1)
    })

    it('fails again, still with the id, when post-process fails again', async () => {
      await failOnce(tempFile())
      fakeRequests({
        [STATUS]: present,
        [POST_PROCESS]: () => Promise.reject(fatal()),
      })
      const send = vi.fn(async () => FINISHED)
      await expect(createAttachment(tempFile(), send)).rejects.toMatchObject({
        attachmentId: ID,
      })
      expect(send).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['finishes the item WordPress made anyway', true],
    ['uploads afresh when WordPress made none', false],
  ])(
    'keeps the token of an upload cancelled during the create: a re-upload %s',
    async (_label, made) => {
      const wp = tokenStore()
      const controller = new AbortController()
      const failure = networkError('ERR_CANCELED')
      const spy = fakeRequests({
        [BY_TOKEN]: wp.lookup,
        [POST_PROCESS]: postProcessAfter(),
      })
      let sent = ''
      await expect(
        createAttachment(
          tempFile(),
          async (token) => {
            sent = token
            if (made) wp.ids.set(token, ID)
            controller.abort()
            throw failure
          },
          { signal: controller.signal },
        ),
      ).rejects.toBe(failure)
      expect(spy).not.toHaveBeenCalled()

      const send = vi.fn(async () => ({ ...FINISHED, id: ID + 1 }))
      const onFound = vi.fn()
      const reupload = await createAttachment(tempFile(), send, { onFound })
      const lookups = calls(spy, BY_TOKEN)
      expect(lookups).toHaveLength(1)
      expect(lookups[0]?.[0].url).toBe(`${BY_TOKEN.slice(4)}${sent}`)
      if (made) {
        expect(reupload).toEqual(FINISHED)
        expect(onFound).toHaveBeenCalledWith('retry', ID)
        expect(send).not.toHaveBeenCalled()
      } else {
        expect(reupload.id).toBe(ID + 1)
        expect(send).toHaveBeenCalledTimes(1)
      }
    },
  )

  it('stops when cancelled, and a re-upload of the file resumes the item', async () => {
    resumePolicy.backoffMs = [60_000]
    const controller = new AbortController()
    const spy = fakeRequests({
      [POST_PROCESS]: () => {
        setTimeout(() => controller.abort(), 5)
        return Promise.reject(fatal())
      },
    })
    await expect(
      createAttachment(
        tempFile(),
        async () => {
          throw fatal()
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls(spy, POST_PROCESS)).toHaveLength(1)

    vi.restoreAllMocks()
    fakeRequests({ [STATUS]: present, [POST_PROCESS]: postProcessAfter() })
    const send = vi.fn(async () => FINISHED)
    await expect(createAttachment(tempFile(), send)).resolves.toEqual(FINISHED)
    expect(send).not.toHaveBeenCalled()
  })
})
