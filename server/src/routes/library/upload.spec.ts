import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import request from 'supertest'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import {
  collectionAll,
  fullItems,
  pluginInfo,
  uploadCheckDuplicate,
} from '../../../../shared/fixtures/index.ts'
import {
  JobAcceptedSchema,
  JobsResponseSchema,
  UploadCheckResponseSchema,
  UploadJobListSchema,
  UploadJobSchema,
} from '../../../../shared/library-api.schema.ts'
import {
  type FileBirdInfo,
  type FolderAssignResponse,
  LIMITS,
} from '../../../../shared/library-api.ts'
import { env } from '../../config/env.ts'
import { activeSlotCount } from '../../lib/library/concurrency.ts'
import { LibraryError } from '../../lib/library/errors.ts'
import {
  jobsSettled,
  resetJobsForTests,
  startJob,
} from '../../lib/library/jobs.ts'
import {
  callsTo,
  type FakeHandler,
  fakeLibrary,
  httpError,
  libraryApp,
  plugin,
  type RecordedCall,
  resetLibrary,
  routeKey,
  wpErrorResponse,
  wpMediaFor,
} from '../../lib/library/specSupport.ts'
import {
  resetUploadResumeForTests,
  resumePolicy,
} from '../../lib/uploadResume.ts'

const originalWpUrl = env.wpUrl
beforeEach(() => {
  env.wpUrl = 'https://example.com'
})
afterEach(async () => {
  await jobsSettled()
  resetJobsForTests()
  resetUploadResumeForTests()
  env.wpUrl = originalWpUrl
  await resetLibrary()
})

const CREATE = 'POST /wp-json/wp/v2/media'
const ASSIGN = plugin('POST', '/folders/assign')
const NEW_ID = 1004

const media: FakeHandler = (call) => {
  const ids = String(call.params.include).split(',').map(Number)
  return fullItems
    .filter((entry) => ids.includes(entry.id))
    .map((entry) => wpMediaFor(entry))
}

/** Reads the multipart body WordPress would receive. */
async function readBody(call: RecordedCall): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of call.data as AsyncIterable<Buffer>) {
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

const received: { body?: string } = {}
const create: FakeHandler = async (call) => {
  received.body = await readBody(call)
  return { id: NEW_ID }
}

const assigned: FolderAssignResponse = {
  rev: '1795867200005',
  previous: [{ id: NEW_ID, folder: 0 }],
  skipped: [],
  moved: 1,
  counts: { all: 18, uncategorized: 2, byId: {} },
}

function info(filebird: FileBirdInfo | null): FakeHandler {
  return () => ({ ...pluginInfo, filebird })
}

async function upload(fields: Record<string, string> = {}) {
  let req = request(libraryApp()).post('/upload')
  for (const [name, value] of Object.entries(fields)) {
    req = req.field(name, value)
  }
  return req.attach('file', Buffer.from('jpeg bytes'), {
    filename: 'Strand ved Skagen.jpg',
    contentType: 'image/jpeg',
  })
}

async function settled(res: request.Response) {
  expect(res.status).toBe(202)
  const { jobId } = JobAcceptedSchema.parse(res.body)
  await jobsSettled()
  const poll = await request(libraryApp()).get(`/upload/jobs?ids=${jobId}`)
  return UploadJobSchema.parse(poll.body.jobs[0])
}

describe('POST upload', () => {
  it.each([
    ['batch', 'has space'],
    ['batch', 'x'.repeat(65)],
    ['width', '0'],
    ['width', '12.5'],
    ['height', String(LIMITS.uploadDimension + 1)],
  ])(
    'answers 400 for a bad %s (%s) and keeps no temp file',
    async (name, value) => {
      fakeLibrary()
      const tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'wpu-upload-field-'),
      )
      const originalTmpdir = process.env.TMPDIR
      process.env.TMPDIR = tempDir
      onTestFinished(() => {
        if (originalTmpdir === undefined) {
          delete process.env.TMPDIR
        } else {
          process.env.TMPDIR = originalTmpdir
        }
        fs.rmSync(tempDir, { recursive: true, force: true })
      })
      const res = await upload({ [name]: value })
      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({
        code: 'invalid_request',
        details: { param: name },
      })
      await vi.waitFor(() => expect(fs.readdirSync(tempDir)).toEqual([]))
    },
  )

  it('uploads, files into the folder through the plugin and reads the item back', async () => {
    const spy = fakeLibrary({
      [CREATE]: create,
      [ASSIGN]: () => assigned,
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job).toMatchObject({
      kind: 'upload',
      state: 'succeeded',
      filename: 'Strand ved Skagen.jpg',
      progress: { done: 10, total: 10, unit: 'bytes' },
      error: null,
    })
    expect(job.result?.item).toMatchObject({ id: NEW_ID, view: 'tile' })
    expect(job.result?.folder).toEqual({
      id: 14,
      assigned: true,
      message: null,
    })
    expect(callsTo(spy, ASSIGN)[0]?.data).toEqual({ folder: 14, ids: [NEW_ID] })
    expect(received.body).toContain(
      'name="file"; filename="Strand ved Skagen.jpg"\r\nContent-Type: image/jpeg\r\n\r\njpeg bytes\r\n',
    )
    const [call] = callsTo(spy, CREATE)
    expect(call?.timeout).toBe(env.wpRequestTimeoutMs)
    expect(call?.headers['Content-Length']).toBe(
      Buffer.byteLength(received.body ?? ''),
    )
  })

  it.each<[Record<string, string>, string]>([
    [{}, 'absent'],
    [{ folder: '' }, 'empty'],
    [{ folder: '0' }, '0'],
  ])('leaves the item in Uncategorized when folder is %s', async (fields) => {
    const spy = fakeLibrary({
      [CREATE]: create,
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload(fields))
    expect(job.state).toBe('succeeded')
    expect(job.result?.folder).toBeNull()
    expect(callsTo(spy, ASSIGN)).toHaveLength(0)
  })

  it('reports a filing failure without failing the upload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeLibrary({
      [CREATE]: create,
      [ASSIGN]: () => {
        throw wpErrorResponse(404, 'wpu_folder_not_found', 'No such folder.')
      },
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '99' }))
    expect(job.state).toBe('succeeded')
    expect(job.result?.folder).toEqual({
      id: 99,
      assigned: false,
      message: 'No such folder.',
    })
  })

  it('reports an item the plugin skipped as not assigned', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeLibrary({
      [CREATE]: create,
      [ASSIGN]: () => ({
        ...assigned,
        previous: [],
        moved: 0,
        skipped: [
          {
            id: NEW_ID,
            ok: false,
            error: { code: 'wpu_forbidden', message: 'Not yours.' },
          },
        ],
      }),
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job.result?.folder).toEqual({
      id: 14,
      assigned: false,
      message: 'Not yours.',
    })
  })

  it('reports a generic reason when filing fails unexpectedly', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeLibrary({
      [CREATE]: create,
      [ASSIGN]: () => ({ rev: assigned.rev }),
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job.state).toBe('succeeded')
    expect(job.result?.folder).toEqual({
      id: 14,
      assigned: false,
      message: 'Could not file the upload into the FileBird folder.',
    })
  })

  it('skips filing in FileBird’s per-user mode', async () => {
    const spy = fakeLibrary({
      [plugin('GET', '/info')]: info({
        active: true,
        version: '6.5.9',
        pro: false,
        perUser: true,
      }),
      [CREATE]: create,
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job.result?.folder).toMatchObject({ id: 14, assigned: false })
    expect(job.result?.folder?.message).toMatch(/per-user/)
    expect(callsTo(spy, ASSIGN)).toHaveLength(0)
  })

  it.each<[string, FileBirdInfo | null]>([
    [
      'inactive',
      { active: false, version: '6.5.9', pro: false, perUser: false },
    ],
    ['not installed', null],
  ])('ignores the folder when FileBird is %s', async (_label, filebird) => {
    const spy = fakeLibrary({
      [plugin('GET', '/info')]: info(filebird),
      [CREATE]: create,
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job.result?.folder).toBeNull()
    expect(callsTo(spy, ASSIGN)).toHaveLength(0)
  })

  it('fails the job with WordPress’s mapped error', async () => {
    fakeLibrary({
      [CREATE]: async (call) => {
        await readBody(call)
        throw wpErrorResponse(
          413,
          'rest_upload_file_too_big',
          'This file is too big.',
        )
      },
    })
    const job = await settled(await upload())
    expect(job.state).toBe('failed')
    expect(job.error).toEqual({
      code: 'rest_upload_file_too_big',
      message: 'This file is too big.',
    })
  })

  it('files nothing when the upload itself fails', async () => {
    const spy = fakeLibrary({
      [CREATE]: async (call) => {
        await readBody(call)
        throw wpErrorResponse(413, 'rest_upload_file_too_big', 'Too big.')
      },
      [ASSIGN]: () => assigned,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job.state).toBe('failed')
    expect(callsTo(spy, ASSIGN)).toHaveLength(0)
  })

  it('keeps a non-ASCII file name intact on its way to WordPress', async () => {
    fakeLibrary({ [CREATE]: create, 'GET /wp-json/wp/v2/media': media })
    const res = await request(libraryApp())
      .post('/upload')
      .attach('file', Buffer.from('jpeg bytes'), {
        filename: 'café 写真.jpg',
        contentType: 'image/jpeg',
      })
    const job = await settled(res)
    expect(job.filename).toBe('café 写真.jpg')
    expect(received.body).toContain('filename="café 写真.jpg"\r\n')
  })

  it('closes the temp file when WordPress fails part-way through the body', async () => {
    const realCreateReadStream = fs.createReadStream
    const fileStreams: fs.ReadStream[] = []
    vi.spyOn(fs, 'createReadStream').mockImplementation((...args) => {
      const stream = realCreateReadStream(...(args as [string]))
      fileStreams.push(stream)
      return stream
    })
    let sent: Readable | null = null
    fakeLibrary({
      [CREATE]: async (call) => {
        sent = call.data as Readable
        // A manual iterator: breaking out of `for await` would destroy the
        // body itself.
        const chunks = sent[Symbol.asyncIterator]()
        await chunks.next()
        await chunks.next()
        throw httpError(500, '<html>Fatal error</html>')
      },
    })
    const job = await settled(await upload())
    expect(job.state).toBe('failed')
    expect((sent as Readable | null)?.destroyed).toBe(true)
    expect(fileStreams.length).toBeGreaterThan(0)
    await vi.waitFor(() =>
      expect(fileStreams.every((stream) => stream.closed)).toBe(true),
    )
  })

  it('lets the filing finish when the upload is cancelled meanwhile', async () => {
    let release = () => {}
    const filing = new Promise<void>((resolve) => {
      release = resolve
    })
    let filed = false
    const spy = fakeLibrary({
      [CREATE]: create,
      [ASSIGN]: async () => {
        await filing
        filed = true
        return assigned
      },
      'GET /wp-json/wp/v2/media': media,
    })
    const { jobId } = JobAcceptedSchema.parse(
      (await upload({ folder: '14' })).body,
    )
    await vi.waitFor(() => expect(callsTo(spy, ASSIGN)).toHaveLength(1))

    const cancel = await request(libraryApp()).delete(`/upload/jobs/${jobId}`)
    expect(cancel.status).toBe(204)
    release()
    await jobsSettled()

    // The item exists in WordPress by then: it ends up in its folder, and the
    // cancel never reaches the filing request.
    expect(filed).toBe(true)
    const filingConfig = spy.mock.calls
      .map(([config]) => config)
      .find((config) => routeKey(config) === ASSIGN)
    expect(filingConfig?.signal?.aborted ?? false).toBe(false)
    expect(activeSlotCount()).toBe(0)
    const poll = await request(libraryApp()).get(`/upload/jobs?ids=${jobId}`)
    expect(poll.body.jobs[0]).toEqual({ id: jobId, state: 'dismissed' })
  })

  it('goes from running to processing once every byte is sent', async () => {
    let respond: () => void = () => {}
    fakeLibrary({
      [CREATE]: async (call) => {
        await readBody(call)
        await new Promise<void>((resolve) => {
          respond = resolve
        })
        return { id: NEW_ID }
      },
      'GET /wp-json/wp/v2/media': media,
    })
    const res = await upload()
    const { jobId } = res.body
    await vi.waitFor(async () => {
      const poll = await request(libraryApp()).get(`/upload/jobs?ids=${jobId}`)
      expect(poll.body.jobs[0]).toMatchObject({
        state: 'processing',
        progress: { done: 10, total: 10, unit: 'bytes' },
      })
    })
    respond()
  })

  it.each(['abc', '-1', '1.5', '01'])(
    'rejects folder=%s with 400 invalid_request',
    async (folder) => {
      const spy = fakeLibrary()
      const res = await upload({ folder })
      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({
        code: 'invalid_request',
        details: { param: 'folder' },
      })
      expect(callsTo(spy, CREATE)).toHaveLength(0)
    },
  )

  it('makes the next cached read see the new item at once (polls /rev again)', async () => {
    // The plugin's rev moves when WordPress creates the attachment.
    let rev = '1795867200000'
    const spy = fakeLibrary({
      [plugin('GET', '/rev')]: () => ({ rev, index: pluginInfo.index }),
      [plugin('GET', '/collection')]: () => ({ ...collectionAll, rev }),
      [CREATE]: async (call) => {
        rev = '1795867200009'
        return create(call)
      },
      'GET /wp-json/wp/v2/media': media,
    })
    const before = await request(libraryApp()).get('/collection')
    expect(before.headers['x-library-rev']).toBe('1795867200000')

    // Without a folder: no plugin response reports the new rev.
    const job = await settled(await upload())
    expect(job.state).toBe('succeeded')

    // Well within the 2 s throttle, but the upload expired the last poll.
    const after = await request(libraryApp()).get('/collection')
    expect(after.headers['x-library-rev']).toBe('1795867200009')
    expect(after.body.rev).toBe('1795867200009')
    expect(callsTo(spy, plugin('GET', '/collection'))).toHaveLength(2)
  })

  it('answers 413 over MAX_FILE_SIZE_MB and leaves no temp file behind', async () => {
    fakeLibrary()
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wpu-upload-limit-'))
    const originalTmpdir = process.env.TMPDIR
    const originalMaxMb = env.maxFileSizeMb
    process.env.TMPDIR = tempDir
    env.maxFileSizeMb = 1
    onTestFinished(() => {
      // Assigning undefined would store the string "undefined", a relative directory.
      if (originalTmpdir === undefined) {
        delete process.env.TMPDIR
      } else {
        process.env.TMPDIR = originalTmpdir
      }
      env.maxFileSizeMb = originalMaxMb
      fs.rmSync(tempDir, { recursive: true, force: true })
    })
    const res = await request(libraryApp())
      .post('/upload')
      .attach('file', Buffer.alloc(1024 * 1024 + 1), 'big.jpg')
    expect(res.status).toBe(413)
    expect(res.body.code).toBe('file_too_large')
    expect(fs.readdirSync(tempDir)).toEqual([])
  })

  it('answers 400 upload_error without a file', async () => {
    fakeLibrary()
    const res = await request(libraryApp()).post('/upload').field('folder', '1')
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('upload_error')
  })

  it('answers 409 plugin_incompatible while the plugin is outdated', async () => {
    fakeLibrary({
      [plugin('GET', '/info')]: () => ({ ...pluginInfo, api: '0.9' }),
    })
    const res = await upload()
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('plugin_incompatible')
  })
})

describe('POST upload when WordPress dies making the sub-sizes', () => {
  const POST_PROCESS = `POST /wp-json/wp/v2/media/${NEW_ID}/post-process`
  const BY_TOKEN = plugin('GET', '/media/by-upload-token/')
  const policy = { ...resumePolicy }
  beforeEach(() => {
    resumePolicy.backoffMs = [0]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    Object.assign(resumePolicy, policy)
  })

  /** PHP's max_execution_time fatal: an HTML 500 that still names the attachment. */
  const fatal = () =>
    httpError(500, '<html>critical error</html>', {
      'x-wp-upload-attachment-id': String(NEW_ID),
    })
  const dies: FakeHandler = async (call) => {
    await readBody(call)
    throw fatal()
  }

  /** A WordPress that stores each create's token on NEW_ID, then fails with `failure`. */
  function tokenStore(failure: () => unknown) {
    const tokens = new Set<string>()
    const create: FakeHandler = async (call) => {
      const body = await readBody(call)
      const token = /name="meta\[_wpu_upload_token\]"\r\n\r\n([^\r]+)\r\n/.exec(
        body,
      )?.[1]
      if (token) tokens.add(token)
      throw failure()
    }
    const lookup: FakeHandler = (call) => {
      if (!tokens.has(call.url.split('/').pop() ?? '')) {
        throw wpErrorResponse(404, 'wpu_not_found', 'No such token.')
      }
      return { id: NEW_ID, status: 'inherit' }
    }
    return { tokens, create, lookup }
  }

  it('finishes the item through post-process, then files and reads it back', async () => {
    let failures = 1
    const spy = fakeLibrary({
      [CREATE]: dies,
      [POST_PROCESS]: () => {
        if (failures-- > 0) throw fatal()
        return { id: NEW_ID }
      },
      [ASSIGN]: () => assigned,
      'GET /wp-json/wp/v2/media': media,
    })
    const job = await settled(await upload({ folder: '14' }))
    expect(job).toMatchObject({ state: 'succeeded', error: null })
    expect(job.result?.item.id).toBe(NEW_ID)
    expect(job.result?.folder).toMatchObject({ id: 14, assigned: true })
    expect(callsTo(spy, CREATE)).toHaveLength(1)
    expect(callsTo(spy, POST_PROCESS)).toHaveLength(2)
    expect(callsTo(spy, POST_PROCESS)[0]?.data).toEqual({
      action: 'create-image-subsizes',
    })
  })

  it('fails as before when the 500 names no attachment and none turns up', async () => {
    const spy = fakeLibrary({
      [CREATE]: async (call) => {
        await readBody(call)
        throw httpError(500, '<html>critical error</html>')
      },
    })
    const job = await settled(await upload())
    expect(job.state).toBe('failed')
    expect(job.error).toEqual({
      code: 'wp_unexpected_response',
      message: expect.stringContaining('HTTP 500'),
      details: { upstreamStatus: 500 },
    })
    expect(callsTo(spy, POST_PROCESS)).toHaveLength(0)
  })

  it('keeps the item id when post-process keeps failing, and a retry resumes it', async () => {
    resumePolicy.attempts = 2
    let finishes = false
    const spy = fakeLibrary({
      [CREATE]: dies,
      [POST_PROCESS]: () => {
        if (!finishes) throw fatal()
        return { id: NEW_ID }
      },
      [ASSIGN]: () => assigned,
      'GET /wp-json/wp/v2/media': media,
      // Read before the retry finishes it: not trashed meanwhile.
      [`GET /wp-json/wp/v2/media/${NEW_ID}`]: () => ({
        id: NEW_ID,
        status: 'inherit',
      }),
    })
    const failed = await settled(await upload({ folder: '14' }))
    expect(failed.state).toBe('failed')
    expect(failed.error).toMatchObject({
      code: 'wp_upload_unfinished',
      details: { itemId: NEW_ID },
    })
    expect(failed.error?.details?.applied).toBeUndefined()
    expect(callsTo(spy, POST_PROCESS)).toHaveLength(2)

    // The client's Retry sends the same file again.
    finishes = true
    const retried = await settled(await upload({ folder: '14' }))
    expect(retried).toMatchObject({ state: 'succeeded', error: null })
    expect(retried.result?.item.id).toBe(NEW_ID)
    expect(callsTo(spy, CREATE)).toHaveLength(1)
    expect(callsTo(spy, POST_PROCESS)).toHaveLength(3)
    expect(callsTo(spy, ASSIGN)).toHaveLength(1)
  })

  it('finds the item by its upload token when PHP was killed and the proxy answered 502', async () => {
    const wp = tokenStore(() => httpError(502, '<html>502 Bad Gateway</html>'))
    const spy = fakeLibrary({
      [CREATE]: wp.create,
      [`${BY_TOKEN}*`]: wp.lookup,
      [POST_PROCESS]: () => ({ id: NEW_ID }),
      'GET /wp-json/wp/v2/media': media,
    })
    const res = await upload()
    const job = await settled(res)
    expect(job).toMatchObject({ state: 'succeeded', error: null })
    expect(job.result?.item.id).toBe(NEW_ID)
    expect(wp.tokens.size).toBe(1)
    expect(callsTo(spy, POST_PROCESS)).toHaveLength(1)
    const poll = await request(libraryApp()).get(
      `/upload/jobs?ids=${res.body.jobId}`,
    )
    expect(poll.body.jobs[0].result).not.toHaveProperty('warning')
  })

  it('finishes, files and reads back an item WordPress refused with a 400 after the insert, with a warning', async () => {
    // e.g. handle_terms failing after the meta (with the token) was stored.
    const wp = tokenStore(() =>
      wpErrorResponse(400, 'rest_invalid_param', 'Invalid parameter(s): terms'),
    )
    const spy = fakeLibrary({
      [CREATE]: wp.create,
      [`${BY_TOKEN}*`]: wp.lookup,
      [POST_PROCESS]: () => ({ id: NEW_ID }),
      [ASSIGN]: () => assigned,
      'GET /wp-json/wp/v2/media': media,
    })
    const res = await upload({ folder: '14' })
    const job = await settled(res)
    expect(job).toMatchObject({ state: 'succeeded', error: null })
    expect(job.result?.item.id).toBe(NEW_ID)
    expect(job.result?.folder).toMatchObject({ id: 14, assigned: true })
    expect(callsTo(spy, CREATE)).toHaveLength(1)
    expect(callsTo(spy, POST_PROCESS)).toHaveLength(1)
    const poll = await request(libraryApp()).get(
      `/upload/jobs?ids=${res.body.jobId}`,
    )
    expect(poll.body.jobs[0].result.warning).toBe(
      'WordPress saved the file but then refused part of the upload (HTTP 400: Invalid parameter(s): terms). Some of its details may be missing.',
    )
  })

  it('fails as before after WordPress’s own JSON 500 when no item has the token', async () => {
    const spy = fakeLibrary({
      [CREATE]: async (call) => {
        await readBody(call)
        throw wpErrorResponse(500, 'db_update_error', 'Could not insert.')
      },
      [`${BY_TOKEN}*`]: () => {
        throw wpErrorResponse(404, 'wpu_not_found', 'No such token.')
      },
    })
    const job = await settled(await upload())
    expect(job.state).toBe('failed')
    expect(job.error).toMatchObject({
      code: 'wp_error',
      details: { upstreamCode: 'db_update_error' },
    })
    const urls = spy.mock.calls.map(([config]) => config.url)
    expect(urls).toContainEqual(expect.stringMatching(/by-upload-token/))
    expect(urls).not.toContainEqual(expect.stringMatching(/post-process/))
  })

  it('maps a post-process 401 like any other WordPress answer', async () => {
    fakeLibrary({
      [CREATE]: dies,
      [POST_PROCESS]: () => {
        throw wpErrorResponse(401, 'incorrect_password', 'Nope.')
      },
    })
    const job = await settled(await upload())
    expect(job.state).toBe('failed')
    expect(job.error?.code).toBe('wp_auth_failed')
  })
})

describe('upload jobs', () => {
  it('finds only upload jobs', async () => {
    fakeLibrary()
    const edit = startJob({
      kind: 'edit',
      itemId: 1000,
      run: async () => {
        throw new LibraryError(409, 'wpu_locked', 'Locked.')
      },
    })
    await jobsSettled()
    const res = await request(libraryApp()).get(`/upload/jobs?ids=${edit}`)
    expect(res.status).toBe(200)
    expect(JobsResponseSchema.parse(res.body)).toEqual({
      jobs: [{ id: edit, state: 'not_found' }],
    })
    expect(res.headers['cache-control']).toBe('no-store')
    const all = await request(libraryApp()).get(`/jobs?ids=${edit}`)
    expect(all.body.jobs[0]).toMatchObject({ id: edit, state: 'failed' })
  })

  it('cancels a running upload (204), then it reads dismissed; a re-upload finishes what WordPress made', async () => {
    const BY_TOKEN = plugin('GET', '/media/by-upload-token/*')
    const spy = fakeLibrary({
      // WordPress created the item before the cancel reached it.
      [BY_TOKEN]: () => ({ id: NEW_ID, status: 'inherit' }),
      [`POST /wp-json/wp/v2/media/${NEW_ID}/post-process`]: () => ({
        id: NEW_ID,
      }),
      'GET /wp-json/wp/v2/media': media,
    })
    const fallback = spy.getMockImplementation()
    let aborted = false
    let creates = 0
    spy.mockImplementation(async (config) => {
      if (routeKey(config) !== CREATE || creates++ > 0) {
        return fallback?.(config) as never
      }
      // WordPress never answers; only the cancel ends the request.
      return new Promise((_resolve, reject) => {
        config.signal?.addEventListener?.('abort', () => {
          aborted = true
          reject(new Error('canceled'))
        })
      })
    })
    const res = await upload()
    const { jobId } = res.body
    await vi.waitFor(async () => {
      const poll = await request(libraryApp()).get(`/upload/jobs?ids=${jobId}`)
      expect(poll.body.jobs[0].state).not.toBe('queued')
    })
    const cancel = await request(libraryApp()).delete(`/upload/jobs/${jobId}`)
    expect(cancel.status).toBe(204)
    expect(aborted).toBe(true)
    const poll = await request(libraryApp()).get(`/upload/jobs?ids=${jobId}`)
    expect(poll.body.jobs[0]).toEqual({ id: jobId, state: 'dismissed' })
    await jobsSettled()
    const lookups = () =>
      spy.mock.calls.filter(([config]) =>
        routeKey(config).startsWith(BY_TOKEN.slice(0, -1)),
      )
    expect(lookups()).toHaveLength(0)

    const reupload = await settled(await upload())
    expect(reupload).toMatchObject({ state: 'succeeded', error: null })
    expect(reupload.result?.item.id).toBe(NEW_ID)
    expect(lookups()).toHaveLength(1)
    expect(creates).toBe(1)
  })

  it('answers 404 job_not_found for an unknown job', async () => {
    fakeLibrary()
    const unknown = await request(libraryApp()).delete('/upload/jobs/nope')
    expect(unknown.status).toBe(404)
    expect(unknown.body.code).toBe('job_not_found')
  })

  it('dismisses a finished job (204): it leaves the list and reads dismissed', async () => {
    fakeLibrary({ [CREATE]: create, 'GET /wp-json/wp/v2/media': media })
    const job = await settled(await upload())
    const finished = await request(libraryApp()).delete(
      `/upload/jobs/${job.id}`,
    )
    expect(finished.status).toBe(204)
    const list = await request(libraryApp()).get('/upload/jobs')
    expect(UploadJobListSchema.parse(list.body).jobs).toEqual([])
    const poll = await request(libraryApp()).get(`/upload/jobs?ids=${job.id}`)
    expect(poll.body.jobs[0]).toEqual({ id: job.id, state: 'dismissed' })
  })

  it('lists every upload job without ids, in start order, with the file’s facts', async () => {
    fakeLibrary({ [CREATE]: create, 'GET /wp-json/wp/v2/media': media })
    const first = await settled(
      await upload({ batch: 'drop-1', width: '4000', height: '3000' }),
    )
    const second = await settled(await upload())
    startJob({
      kind: 'edit',
      itemId: 1000,
      run: async () => {
        throw new Error('not listed')
      },
    })
    const res = await request(libraryApp()).get('/upload/jobs')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    const { jobs } = UploadJobListSchema.parse(res.body)
    expect(jobs.map((job) => job.id)).toEqual([first.id, second.id])
    expect(jobs[0]).toMatchObject({
      filename: 'Strand ved Skagen.jpg',
      folder: null,
      size: 10,
      mime: 'image/jpeg',
      width: 4000,
      height: 3000,
      batch: 'drop-1',
    })
    expect(jobs[1]).toMatchObject({ width: null, height: null, batch: null })
  })

  it.each([
    ['/jobs', 'ids'],
    ['/jobs?ids=a,,b', 'ids'],
    ['/jobs?ids=a%20b', 'ids'],
    [
      `/jobs?ids=${Array.from({ length: 101 }, (_, i) => `j${i}`).join(',')}`,
      'ids',
    ],
    ['/upload/jobs?ids=a&kind=upload', 'kind'],
  ])('GET %s → 400 (param %s)', async (path, param) => {
    fakeLibrary()
    const res = await request(libraryApp()).get(path)
    expect(res.status).toBe(400)
    expect(res.body.details).toEqual({ param })
  })

  it('jobs answers every kind, in request order, deduplicated', async () => {
    fakeLibrary({ [CREATE]: create, 'GET /wp-json/wp/v2/media': media })
    const uploaded = await settled(await upload())
    const res = await request(libraryApp()).get(
      `/jobs?ids=missing,${uploaded.id},missing`,
    )
    expect(res.status).toBe(200)
    expect(res.body.jobs.map((job: { state: string }) => job.state)).toEqual([
      'not_found',
      'succeeded',
    ])
  })
})

describe('GET upload/check', () => {
  it('finds items with the file name’s slug', async () => {
    const svg = fullItems.find((entry) => entry.id === 1091)
    const spy = fakeLibrary({
      'GET /wp-json/wp/v2/media': () => (svg ? [wpMediaFor(svg)] : []),
    })
    const res = await request(libraryApp()).get(
      '/upload/check?filename=logo-mark.svg',
    )
    expect(res.status).toBe(200)
    expect(UploadCheckResponseSchema.parse(res.body)).toEqual(
      uploadCheckDuplicate,
    )
    expect(res.headers['cache-control']).toBe('no-store')
    expect(callsTo(spy, 'GET /wp-json/wp/v2/media')[0]?.params).toMatchObject({
      slug: 'logo-mark',
      per_page: 5,
      context: 'view',
    })
  })

  it('answers no duplicate for a name without a slug, without asking WordPress', async () => {
    const spy = fakeLibrary()
    const res = await request(libraryApp()).get('/upload/check?filename=.jpg')
    expect(res.body).toEqual({ duplicate: false, matches: [] })
    expect(callsTo(spy, 'GET /wp-json/wp/v2/media')).toHaveLength(0)
  })

  it.each([
    ['/upload/check', 'filename'],
    [`/upload/check?filename=${'a'.repeat(256)}`, 'filename'],
    ['/upload/check?filename=a.jpg&size=1', 'size'],
  ])('%s → 400 (param %s)', async (path, param) => {
    fakeLibrary()
    const res = await request(libraryApp()).get(path)
    expect(res.status).toBe(400)
    expect(res.body.details).toEqual({ param })
  })
})
