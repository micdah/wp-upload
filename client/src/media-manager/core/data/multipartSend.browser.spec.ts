import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseMultipart } from '../../mocks/multipart'
import { SEND_PATH_HEADER } from '../../mocks/multipartBytes'
import { startUpload } from '../uploads/transport'
import { uploadReplacement } from './editor'
import { LibraryError } from './errors'

// The media manager's multipart sends: FormData, as production sends it,
// unless VITE_MOCK is set (the mock build), which sends the same fields as
// bytes (mocks/multipartBytes.ts). bundle-budget.mjs checks that the
// production build has no trace of the bytes path. The request is caught at
// XMLHttpRequest.send and aborted there.

const picked = new File(['hello'], 'Blåbær 1.heic', {
  type: 'image/heic',
  lastModified: 1_700_000_000_000,
})

interface Sent {
  body: unknown
  headers: Map<string, string>
}

function captureSend(): Promise<Sent> {
  const headers = new Map<string, string>()
  vi.spyOn(XMLHttpRequest.prototype, 'setRequestHeader').mockImplementation(
    (name, value) => {
      headers.set(name, value)
    },
  )
  return new Promise((resolve) => {
    vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(function (
      this: XMLHttpRequest,
      body,
    ) {
      resolve({ body, headers })
      queueMicrotask(() => this.dispatchEvent(new ProgressEvent('abort')))
    })
  })
}

/** Files the code under test builds with the File constructor. */
function watchFileConstructor(): unknown[][] {
  const built: unknown[][] = []
  vi.stubGlobal(
    'File',
    new Proxy(File, {
      construct(target, args) {
        built.push(args)
        return Reflect.construct(target, args)
      },
    }),
  )
  return built
}

function textOf(data: Uint8Array | undefined): string {
  return new TextDecoder().decode(data)
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const senders = [
  {
    name: 'the upload',
    send: (signal?: AbortSignal) => startUpload(picked, { folder: 7, signal }),
    fields: [['folder', '7']],
  },
  {
    name: 'the editor’s replace',
    send: (signal?: AbortSignal) =>
      uploadReplacement(1003, picked, '2026-01-01T00:00:00Z', { signal }),
    fields: [['expectedModified', '2026-01-01T00:00:00Z']],
  },
] as const

describe.each(senders)('$name', ({ send, fields }) => {
  it('sends FormData with the picked file without VITE_MOCK (production)', async () => {
    const built = watchFileConstructor()
    const sent = captureSend()
    const done = send().catch((error: unknown) => error)
    const { body, headers } = await sent
    expect(body).toBeInstanceOf(FormData)
    const form = body as FormData
    // append() with a name wraps the File in a new one, so compare its fields.
    const file = form.get('file') as File
    expect(file.name).toBe(picked.name)
    expect(file.type).toBe(picked.type)
    expect(file.lastModified).toBe(picked.lastModified)
    expect(await file.text()).toBe('hello')
    expect(built, 'no File built from the picked one').toEqual([])
    for (const [name, value] of fields) {
      expect(form.get(name)).toBe(value)
    }
    expect([...form.keys()]).toEqual(['file', ...fields.map(([name]) => name)])
    expect(headers.has(SEND_PATH_HEADER)).toBe(false)
    expect(headers.has('Content-Type')).toBe(false)
    expect(await done).toMatchObject({ name: 'AbortError' })
  })

  it('sends the same fields as bytes in the mock build', async () => {
    vi.stubEnv('VITE_MOCK', '1')
    const sent = captureSend()
    const done = send().catch((error: unknown) => error)
    const { body, headers } = await sent
    expect(body).toBeInstanceOf(Uint8Array)
    expect(headers.get(SEND_PATH_HEADER)).toBe('bytes')
    const boundary = headers.get('Content-Type')?.split('boundary=')[1] ?? ''
    const parts = parseMultipart(body as Uint8Array<ArrayBuffer>, boundary)
    expect(parts.map((part) => [part.name, part.filename])).toEqual([
      ['file', picked.name],
      ...fields.map(([name]) => [name, null]),
    ])
    expect(textOf(parts[0]?.data)).toBe('hello')
    expect(parts[0]?.contentType).toBe('image/heic')
    expect(parts.slice(1).map((part) => textOf(part.data))).toEqual(
      fields.map(([, value]) => value),
    )
    expect(await done).toMatchObject({ name: 'AbortError' })
  })

  it('sends nothing and rejects with an AbortError when aborted while the mock build reads the file', async () => {
    vi.stubEnv('VITE_MOCK', '1')
    const sendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send')
    const controller = new AbortController()
    const pending = send(controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(sendSpy).not.toHaveBeenCalled()
  })

  it('fails as an error of that upload when the mock build cannot read the file', async () => {
    vi.stubEnv('VITE_MOCK', '1')
    const sendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send')
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValue(
      new DOMException('The file is gone', 'NotReadableError'),
    )
    const error = await send().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(LibraryError)
    expect(error).toMatchObject({
      status: 0,
      code: 'upload_error',
      kind: 'action',
      message: 'The file could not be read: The file is gone',
    })
    expect(sendSpy).not.toHaveBeenCalled()
  })
})
