import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { AxiosResponse } from 'axios'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { pluginInfo } from '../../../shared/fixtures/index.ts'
import { connectionState, wpAxios } from '../config/wpClient.ts'
import { currentRev, noteRev, resetCacheForTests } from './library/cache.ts'
import {
  callsTo,
  fakeWordPress,
  httpError,
  plugin,
} from './library/specSupport.ts'
import { resetUploadResumeForTests, resumePolicy } from './uploadResume.ts'
import {
  filenameToSlug,
  findExistingMediaBySlug,
  isWpError,
  multipartFilename,
  normaliseWpError,
  uploadToWordPress,
} from './wpUpload.ts'

describe.concurrent('normaliseWpError', () => {
  it('maps ECONNABORTED to a 504 timeout error', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      code: 'ECONNABORTED',
    })

    expect(result).toEqual({
      status: 504,
      code: 'wp_timeout',
      message: expect.stringContaining('did not respond in time'),
    })
  })

  it('passes through a JSON error body from WordPress', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: {
        status: 400,
        data: { code: 'rest_invalid_param', message: 'Bad request' },
      },
    })

    expect(result).toEqual({
      status: 400,
      code: 'rest_invalid_param',
      message: 'Bad request',
    })
  })

  it('falls back to "wp_error" when the JSON body has a message but no code', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: { status: 400, data: { message: 'Bad request' } },
    })

    expect(result).toEqual({
      status: 400,
      code: 'wp_error',
      message: 'Bad request',
    })
  })

  it('classifies a non-JSON response body as an unexpected response', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: { status: 503, data: '<html>Maintenance</html>' },
    })

    expect(result.status).toBe(503)
    expect(result.code).toBe('wp_unexpected_response')
  })

  it('maps a redirect to a 502 that names the redirect target', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: {
        status: 301,
        data: '',
        headers: { location: 'https://example.com/wp-json/wp/v2/media' },
      },
    })

    expect(result).toEqual({
      status: 502,
      code: 'wp_redirect',
      message: expect.stringContaining(
        'https://example.com/wp-json/wp/v2/media',
      ),
    })
    expect(result.message).toContain('WP_URL')
  })

  it('classifies a response-less axios error as unreachable', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      code: 'ECONNREFUSED',
      message: 'connect ECONNREFUSED',
    })

    expect(result).toEqual({
      status: 502,
      code: 'wp_unreachable',
      message: expect.stringContaining('ECONNREFUSED'),
    })
  })

  it('classifies a non-axios Error as unreachable using its message', () => {
    const result = normaliseWpError(new Error('boom'))

    expect(result).toEqual({
      status: 502,
      code: 'wp_unreachable',
      message: expect.stringContaining('boom'),
    })
  })

  it('stringifies a thrown non-Error value', () => {
    const result = normaliseWpError('oops')

    expect(result.message).toContain('oops')
  })
})

describe.concurrent('isWpError', () => {
  it('accepts a well-shaped WpError', () => {
    expect(isWpError({ status: 500, code: 'x', message: 'y' })).toBe(true)
  })

  it.each([
    null,
    undefined,
    'string',
    42,
    {},
    { status: 1 },
    { status: 1, code: 'x' },
  ])('rejects %j', (value) => {
    expect(isWpError(value)).toBe(false)
  })
})

// Plain describe: every test here spies on the shared `wpAxios.post` instance
// and reads/mutates the shared `connectionState`, so concurrent execution
// could interleave mid-await and observe another test's half-applied change.
describe('uploadToWordPress', () => {
  const file = {
    path: '/tmp/upload',
    mimetype: 'image/png',
    originalname: 'photo.png',
    size: 42,
  } as Express.Multer.File

  beforeEach(() => {
    // A 5xx without the attachment header makes uploadResume look for the
    // attachment; no WordPress here, so that lookup finds nothing.
    vi.spyOn(wpAxios, 'request').mockRejectedValue(new Error('no WordPress'))
  })

  it('returns a mapped UploadResult on success', async () => {
    vi.spyOn(wpAxios, 'post').mockResolvedValue({
      data: {
        id: 7,
        title: { rendered: 'Photo' },
        source_url: 'https://example.invalid/photo.png',
        mime_type: 'image/png',
      },
    } as unknown as AxiosResponse)

    const result = await uploadToWordPress(file)

    expect(result).toEqual({
      id: 7,
      title: 'Photo',
      sourceUrl: 'https://example.invalid/photo.png',
      mimeType: 'image/png',
    })
  })

  it('makes the media manager poll the library rev again after a success', async () => {
    noteRev('100', 'poll')
    vi.spyOn(wpAxios, 'post').mockResolvedValue({
      data: { id: 7, source_url: 'https://example.invalid/photo.png' },
    } as unknown as AxiosResponse)
    const revPoll = fakeWordPress({
      [plugin('GET', '/rev')]: () => ({ rev: '101', index: pluginInfo.index }),
    })
    try {
      // Fresh poll: no need to ask the plugin.
      expect(await currentRev()).toBe('100')
      await uploadToWordPress(file)
      expect(await currentRev()).toBe('101')
      expect(callsTo(revPoll, plugin('GET', '/rev'))).toHaveLength(1)
    } finally {
      revPoll.mockRestore()
      resetCacheForTests()
    }
  })

  it('falls back to the original filename when WordPress omits a title', async () => {
    vi.spyOn(wpAxios, 'post').mockResolvedValue({
      data: {
        id: 7,
        source_url: 'https://example.invalid/photo.png',
        mime_type: 'image/png',
      },
    } as unknown as AxiosResponse)

    const result = await uploadToWordPress(file)

    expect(result.title).toBe('photo.png')
  })

  it('invalidates the connection and rethrows the normalised error on a 401/403', async () => {
    vi.spyOn(wpAxios, 'post').mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 401,
        data: {
          code: 'rest_forbidden',
          message: 'Sorry, you are not allowed.',
        },
      },
    })

    await expect(uploadToWordPress(file)).rejects.toEqual({
      status: 401,
      code: 'rest_forbidden',
      message: 'Sorry, you are not allowed.',
    })
    expect(connectionState.connected).toBe(false)
    expect(connectionState.reason).toBe(
      'WordPress rejected the configured credentials.',
    )
  })

  it('does not invalidate the connection for non-auth errors', async () => {
    connectionState.connected = true
    connectionState.reason = null
    vi.spyOn(wpAxios, 'post').mockRejectedValue({
      isAxiosError: true,
      response: { status: 500, data: {} },
    })

    await expect(uploadToWordPress(file)).rejects.toMatchObject({ status: 500 })
    expect(connectionState.connected).toBe(true)
    expect(connectionState.reason).toBeNull()
  })

  it('forwards the abort signal through to wpAxios.post', async () => {
    const postSpy = vi.spyOn(wpAxios, 'post').mockResolvedValue({
      data: {
        id: 7,
        title: { rendered: 'Photo' },
        source_url: 'https://example.invalid/photo.png',
        mime_type: 'image/png',
      },
    } as unknown as AxiosResponse)
    const controller = new AbortController()

    await uploadToWordPress(file, { signal: controller.signal })

    expect(postSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.anything(),
      expect.objectContaining({ signal: controller.signal }),
    )
  })

  it('rejects with a normalised WpError when the request is cancelled', async () => {
    vi.spyOn(wpAxios, 'post').mockRejectedValue({
      isAxiosError: true,
      code: 'ERR_CANCELED',
      message: 'canceled',
    })
    const controller = new AbortController()

    await expect(
      uploadToWordPress(file, { signal: controller.signal }),
    ).rejects.toEqual({
      status: 502,
      code: 'wp_unreachable',
      message: expect.stringContaining('ERR_CANCELED'),
    })
  })
})

// Plain describe: spies on the shared wpAxios instance and the module state
// of uploadResume.ts.
describe('uploadToWordPress when WordPress dies making the sub-sizes', () => {
  const policy = { ...resumePolicy }
  let dir: string
  let file: Express.Multer.File

  beforeEach(() => {
    resumePolicy.backoffMs = [0]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-upload-resume-'))
    file = {
      path: path.join(dir, 'upload'),
      mimetype: 'image/jpeg',
      originalname: 'IMG_0042.jpg',
      size: 10,
    } as Express.Multer.File
    fs.writeFileSync(file.path, 'jpeg bytes')
  })

  afterEach(() => {
    Object.assign(resumePolicy, policy)
    resetUploadResumeForTests()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const fatal = () =>
    httpError(500, '<html>critical error</html>', {
      'x-wp-upload-attachment-id': '77',
    })
  const finished = {
    id: 77,
    title: { raw: 'IMG_0042', rendered: 'IMG_0042' },
    source_url: 'https://example.invalid/IMG_0042-scaled.jpg',
    mime_type: 'image/jpeg',
  }

  it('finishes the attachment through post-process and returns it', async () => {
    const post = vi.spyOn(wpAxios, 'post').mockRejectedValue(fatal())
    const request = vi
      .spyOn(wpAxios, 'request')
      .mockRejectedValueOnce(fatal())
      .mockResolvedValueOnce({ data: finished } as AxiosResponse)

    await expect(uploadToWordPress(file)).resolves.toEqual({
      id: 77,
      title: 'IMG_0042',
      sourceUrl: 'https://example.invalid/IMG_0042-scaled.jpg',
      mimeType: 'image/jpeg',
    })
    expect(post).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[0]?.[0]).toMatchObject({
      method: 'POST',
      url: '/wp-json/wp/v2/media/77/post-process',
      data: { action: 'create-image-subsizes' },
    })
  })

  it('passes a post-process 401 on as the credentials being rejected', async () => {
    connectionState.connected = true
    vi.spyOn(wpAxios, 'post').mockRejectedValue(fatal())
    vi.spyOn(wpAxios, 'request').mockRejectedValue(
      httpError(401, { code: 'incorrect_password', message: 'Nope.' }),
    )

    await expect(uploadToWordPress(file)).rejects.toEqual({
      status: 401,
      code: 'incorrect_password',
      message: 'Nope.',
    })
    expect(connectionState.connected).toBe(false)
  })

  it('keeps the connection on a post-process 403, which is about that item', async () => {
    connectionState.connected = true
    connectionState.reason = null
    vi.spyOn(wpAxios, 'post').mockRejectedValue(fatal())
    vi.spyOn(wpAxios, 'request').mockRejectedValue(
      httpError(403, { code: 'rest_cannot_edit', message: 'No.' }),
    )

    await expect(uploadToWordPress(file)).rejects.toMatchObject({
      status: 403,
      code: 'rest_cannot_edit',
    })
    expect(connectionState.connected).toBe(true)
    expect(connectionState.reason).toBeNull()
  })

  it('invalidates the connection on a create 403, after a lookup finds nothing', async () => {
    connectionState.connected = true
    vi.spyOn(wpAxios, 'post').mockRejectedValue(
      httpError(403, { code: 'rest_cannot_create', message: 'No.' }),
    )
    const request = vi
      .spyOn(wpAxios, 'request')
      .mockRejectedValue(
        httpError(403, { code: 'rest_forbidden', message: 'No.' }),
      )

    await expect(uploadToWordPress(file)).rejects.toMatchObject({
      status: 403,
      code: 'rest_cannot_create',
    })
    expect(connectionState.connected).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0]?.[0].url).toMatch(/by-upload-token/)
  })

  it('finishes an item WordPress refused with a 4xx after saving it, with a warning', async () => {
    connectionState.connected = true
    vi.spyOn(wpAxios, 'post').mockRejectedValue(
      httpError(
        400,
        { code: 'rest_invalid_param', message: 'Invalid parameter(s): terms' },
        { 'x-wp-upload-attachment-id': '77' },
      ),
    )
    vi.spyOn(wpAxios, 'request').mockResolvedValue({
      data: finished,
    } as AxiosResponse)

    await expect(uploadToWordPress(file)).resolves.toEqual({
      id: 77,
      title: 'IMG_0042',
      sourceUrl: 'https://example.invalid/IMG_0042-scaled.jpg',
      mimeType: 'image/jpeg',
      warning:
        'WordPress saved the file but then refused part of the upload (HTTP 400: Invalid parameter(s): terms). Some of its details may be missing.',
    })
    expect(connectionState.connected).toBe(true)
  })

  it('fails with the attachment id when post-process keeps failing; a retry resumes', async () => {
    resumePolicy.attempts = 2
    const post = vi.spyOn(wpAxios, 'post').mockRejectedValue(fatal())
    const request = vi.spyOn(wpAxios, 'request').mockRejectedValue(fatal())

    await expect(uploadToWordPress(file)).rejects.toEqual({
      status: 502,
      code: 'wp_upload_unfinished',
      message: expect.stringContaining('media item 77'),
      attachmentId: 77,
    })
    expect(request).toHaveBeenCalledTimes(2)

    request.mockReset().mockResolvedValue({ data: finished } as AxiosResponse)
    await expect(uploadToWordPress(file)).resolves.toMatchObject({ id: 77 })
    expect(post).toHaveBeenCalledTimes(1)
  })
})

// Plain describe: spies on the shared wpAxios.post instance. Uses a real
// temp file, so the request body can be read back and checked byte for byte.
describe('uploadToWordPress multipart body', () => {
  const FILE_BYTES = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x00, 0xff,
  ])
  let tempDir: string
  let tempPath: string

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-upload-spec-'))
    tempPath = path.join(tempDir, 'upload')
    fs.writeFileSync(tempPath, FILE_BYTES)
  })

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  function multerFile(originalname: string, mimetype = 'image/png') {
    return {
      path: tempPath,
      mimetype,
      originalname,
      size: FILE_BYTES.length,
    } as Express.Multer.File
  }

  // Runs an upload against a mocked wpAxios.post and reads back what would
  // have been sent to WordPress.
  async function captureRequest(file: Express.Multer.File) {
    let sent: { body: unknown; headers: Record<string, unknown> } | null = null
    vi.spyOn(wpAxios, 'post').mockImplementation(async (_url, body, config) => {
      const chunks: Buffer[] = []
      for await (const chunk of body as Readable) chunks.push(chunk)
      sent = {
        body: Buffer.concat(chunks),
        headers: (config?.headers ?? {}) as Record<string, unknown>,
      }
      expect(body).toBeInstanceOf(Readable)
      return {
        data: {
          id: 7,
          source_url: 'https://example.invalid/x',
          mime_type: 'image/png',
        },
      } as AxiosResponse
    })

    await uploadToWordPress(file)

    if (!sent) throw new Error('wpAxios.post was not called')
    const { body, headers } = sent as {
      body: Buffer
      headers: Record<string, unknown>
    }
    const boundary = /^multipart\/form-data; boundary=(\S+)$/.exec(
      String(headers['Content-Type']),
    )?.[1]
    return { body, headers, boundary }
  }

  it('sends the upload token, then the file as the "file" part, with an exact Content-Length', async () => {
    const { body, headers, boundary } = await captureRequest(
      multerFile('photo.png'),
    )

    expect(boundary).toBeTruthy()
    expect(headers['Content-Length']).toBe(body.length)
    const token =
      /name="meta\[_wpu_upload_token\]"\r\n\r\n([0-9a-f-]{36})\r\n/.exec(
        body.toString('latin1'),
      )?.[1]
    expect(token).toBeTruthy()
    const expected = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\n` +
          'Content-Disposition: form-data; name="meta[_wpu_upload_token]"\r\n' +
          '\r\n' +
          `${token}\r\n` +
          `--${boundary}\r\n` +
          'Content-Disposition: form-data; name="file"; filename="photo.png"\r\n' +
          'Content-Type: image/png\r\n' +
          '\r\n',
      ),
      FILE_BYTES,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    expect(body.equals(expected)).toBe(true)
  })

  // follow-redirects (axios's default transport) would otherwise keep a copy
  // of the whole request body in memory.
  it('disables redirects so the body is never buffered for replay', async () => {
    const postSpy = vi.spyOn(wpAxios, 'post').mockResolvedValue({
      data: { id: 7 },
    } as AxiosResponse)

    await uploadToWordPress(multerFile('photo.png'))

    expect(postSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.anything(),
      expect.objectContaining({ maxRedirects: 0 }),
    )
  })

  // axios pipes the body without destroying it when the request fails, so
  // uploadToWordPress must, or the temp file's descriptor would stay open.
  it('closes the file when the request fails part-way through the body', async () => {
    const realCreateReadStream = fs.createReadStream
    const fileStreams: fs.ReadStream[] = []
    vi.spyOn(fs, 'createReadStream').mockImplementation((...args) => {
      const stream = realCreateReadStream(...(args as [string]))
      fileStreams.push(stream)
      return stream
    })
    // The token lookup after the 500 finds nothing: no WordPress here.
    vi.spyOn(wpAxios, 'request').mockRejectedValue(new Error('no WordPress'))
    let sentBody: Readable | null = null
    vi.spyOn(wpAxios, 'post').mockImplementation(async (_url, body) => {
      sentBody = body as Readable
      // Read the part header and the first file chunk, then fail. A manual
      // iterator rather than `for await` + break, since breaking would
      // destroy the body itself.
      const chunks = sentBody[Symbol.asyncIterator]()
      await chunks.next()
      await chunks.next()
      throw { isAxiosError: true, response: { status: 500, data: {} } }
    })

    await expect(
      uploadToWordPress(multerFile('photo.png')),
    ).rejects.toMatchObject({ status: 500 })

    expect(sentBody).not.toBeNull()
    expect((sentBody as unknown as Readable).destroyed).toBe(true)
    expect(fileStreams).toHaveLength(1)
    await vi.waitFor(() => expect(fileStreams[0]?.closed).toBe(true))
  })

  it('uses a different boundary for each upload', async () => {
    const first = await captureRequest(multerFile('photo.png'))
    const second = await captureRequest(multerFile('photo.png'))

    expect(first.boundary).not.toBe(second.boundary)
  })

  it.each([
    ['a name with spaces', 'my photo.jpg', 'my photo.jpg'],
    ['a non-ASCII name', 'café 写真.jpg', 'café 写真.jpg'],
    ['a name with quotes', 'say "hi".jpg', 'say hi.jpg'],
  ])('sends %s unencoded, as UTF-8', async (_label, originalname, sentName) => {
    const { body, headers } = await captureRequest(multerFile(originalname))

    expect(
      body.includes(Buffer.from(`filename="${sentName}"\r\n`, 'utf8')),
    ).toBe(true)
    expect(headers['Content-Length']).toBe(body.length)
  })

  it('falls back to application/octet-stream without a MIME type', async () => {
    const { body } = await captureRequest(multerFile('photo.png', ''))

    expect(
      body.includes(Buffer.from('Content-Type: application/octet-stream\r\n')),
    ).toBe(true)
  })
})

describe.concurrent('multipartFilename', () => {
  it.each([
    ['my photo.jpg', 'my photo.jpg'],
    ['café.jpg', 'café.jpg'],
    ['写真.jpg', '写真.jpg'],
    ['say "hi".jpg', 'say hi.jpg'],
    ['back\\slash.jpg', 'backslash.jpg'],
    ['a/b.jpg', 'ab.jpg'],
    ['line\r\nbreak.jpg', 'linebreak.jpg'],
    ['tab\there.jpg', 'tabhere.jpg'],
    ['"".jpg', 'upload.jpg'],
    ['"/\\', 'upload'],
  ])('%j -> %j', (name, expected) => {
    expect(multipartFilename(name)).toBe(expected)
  })
})

describe.concurrent('filenameToSlug', () => {
  it('strips the extension and lowercases', () => {
    expect(filenameToSlug('Photo.PNG')).toBe('photo')
  })

  it('replaces whitespace with a single dash and deletes other punctuation', () => {
    expect(filenameToSlug('My Summer Trip (2024)!!.jpg')).toBe(
      'my-summer-trip-2024',
    )
  })

  it('deletes punctuation without inserting a dash in its place', () => {
    expect(filenameToSlug('photo(1).jpg')).toBe('photo1')
  })

  it('preserves underscores rather than folding them into a dash - camera default filenames rely on this', () => {
    expect(filenameToSlug('IMG_1234.JPG')).toBe('img_1234')
  })

  it('strips leading/trailing dashes left by punctuation at the edges', () => {
    expect(filenameToSlug('-- weird_name --.jpg')).toBe('weird_name')
  })

  it('strips accents', () => {
    expect(filenameToSlug('café.jpg')).toBe('cafe')
  })

  it('returns an empty string for a filename with no sluggable characters', () => {
    expect(filenameToSlug('.jpg')).toBe('')
  })
})

// Plain describe: spies on the shared wpAxios.get instance.
describe('findExistingMediaBySlug', () => {
  it('returns [] without calling WordPress when the slug is empty', async () => {
    const getSpy = vi.spyOn(wpAxios, 'get')

    const result = await findExistingMediaBySlug('.jpg')

    expect(result).toEqual([])
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('maps matching media items from the slug lookup', async () => {
    vi.spyOn(wpAxios, 'get').mockResolvedValue({
      data: [
        {
          id: 7,
          title: { rendered: 'Photo' },
          source_url: 'https://example.invalid/photo.png',
        },
      ],
    } as unknown as AxiosResponse)

    const result = await findExistingMediaBySlug('Photo.png')

    expect(result).toEqual([
      { id: 7, title: 'Photo', sourceUrl: 'https://example.invalid/photo.png' },
    ])
  })

  it('queries by the slugified filename', async () => {
    const getSpy = vi
      .spyOn(wpAxios, 'get')
      .mockResolvedValue({ data: [] } as unknown as AxiosResponse)

    await findExistingMediaBySlug('My Photo.png')

    expect(getSpy).toHaveBeenCalledWith(
      '/wp-json/wp/v2/media',
      expect.objectContaining({
        params: expect.objectContaining({ slug: 'my-photo' }),
      }),
    )
  })

  it('returns [] when WordPress responds with something unexpected', async () => {
    vi.spyOn(wpAxios, 'get').mockResolvedValue({
      data: null,
    } as unknown as AxiosResponse)

    const result = await findExistingMediaBySlug('photo.png')

    expect(result).toEqual([])
  })

  it('throws a normalised WpError when the lookup fails', async () => {
    vi.spyOn(wpAxios, 'get').mockRejectedValue({
      isAxiosError: true,
      response: { status: 500, data: {} },
    })

    await expect(findExistingMediaBySlug('photo.png')).rejects.toMatchObject({
      status: 500,
    })
  })
})
