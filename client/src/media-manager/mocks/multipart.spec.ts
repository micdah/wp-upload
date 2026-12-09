import { describe, expect, it } from 'vitest'
import { FakeError } from './fake/errors'
import {
  multipartBoundary,
  parseMultipart,
  partsToFormData,
  readMultipartForm,
} from './multipart'
import { uploadRecords } from './uploadLog'

const BOUNDARY = '----WebKitFormBoundaryAbC123'
const encoder = new TextEncoder()

function bytes(...chunks: (string | Uint8Array)[]): Uint8Array<ArrayBuffer> {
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

/** Every byte value, plus line ends and a near-boundary inside the data. */
const BINARY = bytes(
  Uint8Array.from({ length: 256 }, (_, index) => index),
  `\r\n--${BOUNDARY.slice(0, -1)}\r\n--\r\n`,
  new Uint8Array([0, 13, 10, 13, 10, 255]),
)

function filePart(disposition: string, type: string, data: Uint8Array) {
  return bytes(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; ${disposition}\r\nContent-Type: ${type}\r\n\r\n`,
    data,
    '\r\n',
  )
}

function textPart(name: string, value: string) {
  return `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
}

const END = `--${BOUNDARY}--\r\n`

function request(body: BodyInit, contentType?: string): Request {
  const headers: Record<string, string> = {}
  if (contentType !== undefined) headers['content-type'] = contentType
  return new Request('http://mock.test/api/library/upload', {
    method: 'POST',
    headers,
    body,
  })
}

describe('multipartBoundary', () => {
  it('reads a plain, a quoted and a mixed-case boundary', () => {
    expect(multipartBoundary(`multipart/form-data; boundary=${BOUNDARY}`)).toBe(
      BOUNDARY,
    )
    expect(
      multipartBoundary('multipart/form-data; boundary="a b;c=d"; x=y'),
    ).toBe('a b;c=d')
    expect(
      multipartBoundary('Multipart/Form-Data;charset=utf-8;BOUNDARY=xyz'),
    ).toBe('xyz')
  })

  it('is null without a multipart type or a boundary', () => {
    expect(multipartBoundary(null)).toBeNull()
    expect(multipartBoundary('multipart/form-data')).toBeNull()
    expect(multipartBoundary('multipart/form-data; boundary=')).toBeNull()
    expect(multipartBoundary('application/json; boundary=xyz')).toBeNull()
  })
})

describe('parseMultipart', () => {
  it('reads several text and file parts, binary data intact', () => {
    const body = bytes(
      textPart('folder', '12'),
      filePart('name="file"; filename="a.png"', 'image/png', BINARY),
      filePart('name="other"; filename="b.bin"', 'application/x-thing', BINARY),
      textPart('note', 'two\r\nlines'),
      END,
    )
    const parts = parseMultipart(body, BOUNDARY)
    expect(parts.map((part) => [part.name, part.filename])).toEqual([
      ['folder', null],
      ['file', 'a.png'],
      ['other', 'b.bin'],
      ['note', null],
    ])
    expect(parts[1]?.contentType).toBe('image/png')
    expect([...(parts[1]?.data ?? [])]).toEqual([...BINARY])
    expect([...(parts[2]?.data ?? [])]).toEqual([...BINARY])
    expect(new TextDecoder().decode(parts[3]?.data)).toBe('two\r\nlines')
  })

  it('reads raw UTF-8 names and the escapes browsers use', () => {
    const body = bytes(
      filePart(
        'name="file"; filename="Blåbær 日本 %22quoted%22 a\\b.heic"',
        'image/heic',
        new Uint8Array([1]),
      ),
      END,
    )
    expect(parseMultipart(body, BOUNDARY)[0]?.filename).toBe(
      'Blåbær 日本 "quoted" a\\b.heic',
    )
  })

  it('prefers an RFC 5987 filename*', () => {
    const body = bytes(
      filePart(
        `name="file"; filename="fallback.png"; filename*=UTF-8''na%C3%AFve%20%E2%9C%93.png`,
        'image/png',
        new Uint8Array([1]),
      ),
      filePart(
        `name="latin"; filename*=iso-8859-1'da'bl%E5b%E6r.png`,
        'image/png',
        new Uint8Array([2]),
      ),
      END,
    )
    expect(parseMultipart(body, BOUNDARY).map((part) => part.filename)).toEqual(
      ['naïve ✓.png', 'blåbær.png'],
    )
  })

  it('tolerates a preamble, transport padding and bare LF line ends', () => {
    const body = bytes(
      'preamble\r\n',
      `--${BOUNDARY}  \nContent-Disposition: form-data; name="a"\n\nx\n`,
      `--${BOUNDARY}\ncontent-disposition: form-data; name=b; filename=c.txt\n\nyz\n`,
      `--${BOUNDARY}--`,
    )
    const parts = parseMultipart(body, BOUNDARY)
    expect(parts.map((part) => [part.name, part.filename])).toEqual([
      ['a', null],
      ['b', 'c.txt'],
    ])
    expect(new TextDecoder().decode(parts[1]?.data)).toBe('yz')
  })

  it('says what is wrong with an empty, foreign or cut-short body', () => {
    expect(() => parseMultipart(bytes(), BOUNDARY)).toThrow('the body is empty')
    expect(() =>
      parseMultipart(bytes(textPart('a', '1'), END), 'other'),
    ).toThrow('the boundary does not occur in the body')
    const full = bytes(
      filePart('name="file"; filename="a.png"', 'image/png', BINARY),
      END,
    )
    expect(() => parseMultipart(full.subarray(0, 200), BOUNDARY)).toThrow(
      /part 1 is cut short after \d+ bytes/,
    )
    expect(() => parseMultipart(full.subarray(0, 40), BOUNDARY)).toThrow(
      "part 1's headers are cut short",
    )
    expect(() =>
      parseMultipart(bytes(textPart('a', '1'), `--${BOUNDARY}`), BOUNDARY),
    ).toThrow('the body ends after 1 part(s)')
    expect(() =>
      parseMultipart(
        bytes(`--${BOUNDARY}\r\nX-Other: 1\r\n\r\nx\r\n`, END),
        BOUNDARY,
      ),
    ).toThrow('part 1 has no form-data Content-Disposition')
  })
})

describe('partsToFormData', () => {
  it('makes files File entries and the rest strings', async () => {
    const form = partsToFormData(
      parseMultipart(
        bytes(
          textPart('folder', '7'),
          filePart('name="file"; filename="æ.png"', 'image/png', BINARY),
          END,
        ),
        BOUNDARY,
      ),
    )
    expect(form.get('folder')).toBe('7')
    const file = form.get('file')
    expect(file).toBeInstanceOf(File)
    if (!(file instanceof File)) return
    expect(file.name).toBe('æ.png')
    expect(file.type).toBe('image/png')
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...BINARY])
  })
})

describe('readMultipartForm', () => {
  it("reads a browser's FormData body with its own parser", async () => {
    const sent = new FormData()
    sent.append(
      'file',
      new File([BINARY], 'Blåbær "1".png', { type: 'image/png' }),
    )
    sent.append('folder', '3')
    const form = await readMultipartForm(request(sent), 'upload')
    const file = form.get('file')
    expect(file).toBeInstanceOf(File)
    expect((file as File).name).toBe('Blåbær "1".png')
    expect((file as File).size).toBe(BINARY.length)
    expect(form.get('folder')).toBe('3')
    expect(uploadRecords()[0]).toMatchObject({
      route: 'upload',
      send: 'form',
      path: 'parser',
      bytes: expect.any(Number),
      files: [
        { name: 'Blåbær "1".png', size: BINARY.length, type: 'image/png' },
      ],
      error: null,
    })
  })

  it('reads bare LF line ends, which formData() rejects', async () => {
    const body = bytes(
      `--${BOUNDARY}\nContent-Disposition: form-data; name="file"; filename="lf.png"\nContent-Type: image/png\n\n`,
      BINARY,
      `\n--${BOUNDARY}--\n`,
    )
    const form = await readMultipartForm(
      request(body, `multipart/form-data; boundary=${BOUNDARY}`),
      'replace',
    )
    const file = form.get('file') as File
    expect(file.name).toBe('lf.png')
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...BINARY])
    expect(uploadRecords()[0]).toMatchObject({
      route: 'replace',
      path: 'parser',
    })
  })

  it("falls back to the browser's formData() when its parser can't read it", async () => {
    const form = await readMultipartForm(
      request('folder=4', 'application/x-www-form-urlencoded'),
      'upload',
    )
    expect(form.get('folder')).toBe('4')
    expect(uploadRecords()[0]).toMatchObject({
      path: 'formData',
      error: 'content-type has no multipart boundary',
    })
  })

  it('describes an empty body in the error it throws', async () => {
    const contentType = `multipart/form-data; boundary=${BOUNDARY}`
    const error = await readMultipartForm(
      request(new Uint8Array(0), contentType),
      'upload',
    ).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(FakeError)
    const { status, body } = error as FakeError
    expect(status).toBe(400)
    expect(body.code).toBe('upload_error')
    expect(body.message).toContain(`content-type ${contentType}`)
    expect(body.message).toContain('; 0 bytes; parser: the body is empty')
    expect(body.message).toContain('; formData error: ')
    expect(uploadRecords()[0]).toMatchObject({ path: 'failed', bytes: 0 })
  })

  it('describes a missing boundary', async () => {
    const error = (await readMultipartForm(
      request('x', 'multipart/form-data'),
      'upload',
    ).catch((caught: unknown) => caught)) as FakeError
    expect(error.body.message).toContain(
      'content-type multipart/form-data; 1 bytes',
    )
    expect(error.body.message).toContain(
      'parser: content-type has no multipart boundary',
    )
  })
})
