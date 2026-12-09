import { describe, expect, it } from 'vitest'
import { parseMultipart, readMultipartForm } from './multipart'
import {
  encodeMultipartBytes,
  SEND_PATH_HEADER,
  sendMultipartBytes,
} from './multipartBytes'
import { uploadRecords } from './uploadLog'

const BOUNDARY = '----WpuMockFormBoundaryTest'
const encoder = new TextEncoder()

/** Every byte value, plus line ends and a near-boundary inside the data. */
const BINARY = new Uint8Array([
  ...Array.from({ length: 256 }, (_, index) => index),
  ...encoder.encode(`\r\n--${BOUNDARY.slice(0, -1)}\r\n--\r\n`),
  0,
  13,
  10,
  255,
])

const NAME = 'Blåbær 日本 “q” "1"\r\n.png'

function concat(...chunks: (string | Uint8Array)[]): Uint8Array {
  const parts = chunks.map((chunk) =>
    typeof chunk === 'string' ? encoder.encode(chunk) : chunk,
  )
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

describe('encodeMultipartBytes', () => {
  it('writes the body a browser writes, byte for byte', async () => {
    const { body, contentType } = await encodeMultipartBytes(
      [
        ['file', new File([BINARY], NAME, { type: 'image/png' })],
        ['folder', '7'],
      ],
      BOUNDARY,
    )
    expect(contentType).toBe(`multipart/form-data; boundary=${BOUNDARY}`)
    expect([...body]).toEqual([
      ...concat(
        `--${BOUNDARY}\r\n`,
        'Content-Disposition: form-data; name="file"; filename="Blåbær 日本 “q” %221%22%0D%0A.png"\r\n',
        'Content-Type: image/png\r\n\r\n',
        BINARY,
        `\r\n--${BOUNDARY}\r\n`,
        'Content-Disposition: form-data; name="folder"\r\n\r\n7\r\n',
        `--${BOUNDARY}--\r\n`,
      ),
    ])
  })

  it('matches what FormData serialises to, apart from the boundary', async () => {
    const file = new File([BINARY], NAME, { type: 'image/png' })
    const form = new FormData()
    form.append('file', file, file.name)
    form.append('expectedModified', '2026-01-01T00:00:00Z')
    const serialised = new Request('http://mock.invalid/', {
      method: 'POST',
      body: form,
    })
    const boundary = multipartBoundaryOf(serialised)
    const { body } = await encodeMultipartBytes(
      [
        ['file', file],
        ['expectedModified', '2026-01-01T00:00:00Z'],
      ],
      boundary,
    )
    expect([...body]).toEqual([
      ...new Uint8Array(await serialised.arrayBuffer()),
    ])
  })

  it('writes line breaks in names and text values as CRLF, as FormData does', async () => {
    const file = new File([BINARY], 'a\rb\nc\r\nd.png', { type: 'image/png' })
    const fields = [
      ['line\nbreaks\r"q"', 'one\rtwo\nthree\r\nfour\n\r'],
      ['file', file],
    ] as const
    const form = new FormData()
    form.append(fields[0][0], fields[0][1])
    form.append('file', file, file.name)
    const serialised = new Request('http://mock.invalid/', {
      method: 'POST',
      body: form,
    })
    const { body } = await encodeMultipartBytes(
      fields,
      multipartBoundaryOf(serialised),
    )
    expect([...body]).toEqual([
      ...new Uint8Array(await serialised.arrayBuffer()),
    ])
    expect(new TextDecoder().decode(body.subarray(0, 140))).toContain(
      'name="line%0D%0Abreaks%0D%0A%22q%22"\r\n\r\none\r\ntwo\r\nthree\r\nfour\r\n\r\n\r\n',
    )
  })

  it('reads back through the mock parser unchanged', async () => {
    const { body, contentType } = await encodeMultipartBytes([
      ['file', new File([BINARY], NAME, { type: '' })],
      ['folder', '12'],
    ])
    const boundary = contentType.split('boundary=')[1] ?? ''
    const [file, folder] = parseMultipart(body, boundary)
    expect(file?.name).toBe('file')
    expect(file?.filename).toBe(NAME)
    expect(file?.contentType).toBe('application/octet-stream')
    expect([...(file?.data ?? [])]).toEqual([...BINARY])
    expect(folder?.filename).toBeNull()
    expect(new TextDecoder().decode(folder?.data)).toBe('12')
  })

  it('picks a new boundary each time', async () => {
    const first = await encodeMultipartBytes([['folder', '1']])
    const second = await encodeMultipartBytes([['folder', '1']])
    expect(first.contentType).not.toBe(second.contentType)
  })
})

function multipartBoundaryOf(request: Request): string {
  const boundary = request.headers
    .get('content-type')
    ?.match(/boundary=(.+)$/)?.[1]
  if (!boundary) throw new Error('no boundary')
  return boundary
}

/** An XHR stand-in that keeps what was set and sent. */
class FakeXhr extends EventTarget {
  headers = new Map<string, string>()
  sent: unknown = undefined
  setRequestHeader(name: string, value: string) {
    this.headers.set(name, value)
  }
  send(body: unknown) {
    this.sent = body
  }
}

describe('sendMultipartBytes', () => {
  it('sends the bytes with their content type and the send-path header', async () => {
    const xhr = new FakeXhr()
    await sendMultipartBytes(
      xhr as unknown as XMLHttpRequest,
      [['file', new File([BINARY], NAME, { type: 'image/png' })]],
      undefined,
    )
    expect(xhr.sent).toBeInstanceOf(Uint8Array)
    expect(xhr.headers.get(SEND_PATH_HEADER)).toBe('bytes')
    const form = await readMultipartForm(
      new Request('http://mock.invalid/', {
        method: 'POST',
        headers: Object.fromEntries(xhr.headers),
        body: xhr.sent as Uint8Array<ArrayBuffer>,
      }),
      'upload',
    )
    expect((form.get('file') as File).name).toBe(NAME)
    expect(uploadRecords()[0]).toMatchObject({
      route: 'upload',
      send: 'bytes',
      path: 'parser',
      files: [{ name: NAME, size: BINARY.length, type: 'image/png' }],
      error: null,
    })
  })

  it('sends nothing and fires abort when aborted while reading', async () => {
    const xhr = new FakeXhr()
    const controller = new AbortController()
    let aborted = false
    xhr.addEventListener('abort', () => {
      aborted = true
    })
    const sending = sendMultipartBytes(
      xhr as unknown as XMLHttpRequest,
      [['file', new File([BINARY], NAME)]],
      controller.signal,
    )
    controller.abort()
    await sending
    expect(xhr.sent).toBeUndefined()
    expect(aborted).toBe(true)
  })
})
