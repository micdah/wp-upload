// Reads the multipart uploads the mock routes receive (upload, replace and
// the editor's replace). On a real iPad every dropped file once failed as
// "not valid multipart data", and WebKit's formData() turns a file part with
// a non-ASCII name into a text field. So the mock parses the body itself
// (parseMultipart), falls back to the browser's formData() only when that
// fails, and when neither can read the body throws an error that says what
// arrived: content type, byte count and both errors, readable in the tray on
// the device. Every outcome is recorded for the upload log (uploadLog.ts,
// `?mock-uploadlog`).
//
// Mock only: nothing in the production build imports this file.

import { fakeError } from './fake/errors'
import { SEND_PATH_HEADER } from './multipartBytes'
import { recordUpload, type UploadRecord } from './uploadLog'

export interface MultipartPart {
  name: string
  /** null for a text field; may be '' for an empty file input */
  filename: string | null
  contentType: string | null
  data: Uint8Array<ArrayBuffer>
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
const latin1 = new TextDecoder('latin1')

function decodeText(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes)
  } catch {
    return latin1.decode(bytes)
  }
}

function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number) {
  const first = needle[0]
  const last = haystack.length - needle.length
  outer: for (let at = haystack.indexOf(first ?? 0, from); at !== -1; ) {
    if (at > last) return -1
    for (let offset = 1; offset < needle.length; offset++) {
      if (haystack[at + offset] !== needle[offset]) {
        at = haystack.indexOf(first ?? 0, at + 1)
        continue outer
      }
    }
    return at
  }
  return -1
}

/**
 * Splits a header value's `;`-separated parameters, honouring quoted values.
 * Names are lower-cased. A backslash is kept as it is: browsers send it raw
 * in file names and escape only `"`, CR and LF (as %22, %0D, %0A).
 */
function headerParams(value: string): Map<string, string> {
  const params = new Map<string, string>()
  let at = value.indexOf(';')
  while (at !== -1 && at < value.length) {
    at++
    while (value[at] === ' ' || value[at] === '\t') at++
    const equals = value.indexOf('=', at)
    if (equals === -1) break
    const name = value.slice(at, equals).trim().toLowerCase()
    at = equals + 1
    let paramValue = ''
    if (value[at] === '"') {
      const close = value.indexOf('"', at + 1)
      paramValue = value.slice(at + 1, close === -1 ? undefined : close)
      at = close === -1 ? -1 : value.indexOf(';', close)
    } else {
      const end = value.indexOf(';', at)
      paramValue = value.slice(at, end === -1 ? undefined : end).trim()
      at = end
    }
    if (name && !params.has(name)) params.set(name, paramValue)
  }
  return params
}

/** The boundary of a `multipart/form-data` content type, or null. */
export function multipartBoundary(contentType: string | null): string | null {
  if (!contentType) return null
  const type = contentType.split(';', 1)[0]?.trim().toLowerCase()
  if (type !== 'multipart/form-data') return null
  const boundary = headerParams(contentType).get('boundary')
  return boundary ? boundary : null
}

/** Browsers escape `"`, CR and LF in names as %22, %0D and %0A (HTML spec). */
function unescapeFormName(value: string): string {
  return value.replace(/%(22|0D|0A)/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  )
}

/** An RFC 5987 extended value (`UTF-8''na%C3%AFve.png`), or null. */
function extendedValue(value: string): string | null {
  const match = /^([^']*)'[^']*'(.*)$/.exec(value)
  if (!match) return null
  const charset = (match[1] ?? '').toLowerCase()
  const encoded = match[2] ?? ''
  const bytes: number[] = []
  for (let at = 0; at < encoded.length; at++) {
    const hex = encoded.slice(at + 1, at + 3)
    if (encoded[at] === '%' && /^[0-9a-f]{2}$/i.test(hex)) {
      bytes.push(Number.parseInt(hex, 16))
      at += 2
    } else {
      bytes.push(encoded.charCodeAt(at) & 0xff)
    }
  }
  try {
    return new TextDecoder(charset || 'utf-8', { fatal: true }).decode(
      new Uint8Array(bytes),
    )
  } catch {
    return null
  }
}

function parseHeaders(block: Uint8Array): Map<string, string> {
  const headers = new Map<string, string>()
  for (const line of decodeText(block).split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    headers.set(
      line.slice(0, colon).trim().toLowerCase(),
      line.slice(colon + 1).trim(),
    )
  }
  return headers
}

function partOf(
  index: number,
  headerBlock: Uint8Array,
  data: Uint8Array<ArrayBuffer>,
): MultipartPart {
  const headers = parseHeaders(headerBlock)
  const disposition = headers.get('content-disposition')
  if (!disposition || !/^\s*form-data\s*(;|$)/i.test(disposition)) {
    throw new Error(`part ${index} has no form-data Content-Disposition`)
  }
  const params = headerParams(disposition)
  const name = params.get('name')
  if (name === undefined) throw new Error(`part ${index} has no name`)
  const starred = params.get('filename*')
  const plain = params.get('filename')
  const filename =
    (starred === undefined ? null : extendedValue(starred)) ??
    (plain === undefined ? null : unescapeFormName(plain))
  return {
    name: unescapeFormName(name),
    filename,
    contentType: headers.get('content-type') ?? null,
    data,
  }
}

const CRLF = new Uint8Array([13, 10])
const LF = new Uint8Array([10])

/**
 * Parses a `multipart/form-data` body (RFC 7578). Lenient where browsers
 * differ (bare LF line ends, a preamble); throws an Error that names what is
 * wrong when the body is empty, cut short or has no such boundary.
 */
export function parseMultipart(
  body: Uint8Array<ArrayBuffer>,
  boundary: string,
): MultipartPart[] {
  if (body.length === 0) throw new Error('the body is empty')
  const encoder = new TextEncoder()
  const delimiter = encoder.encode(`--${boundary}`)
  let at = indexOf(body, delimiter, 0)
  if (at === -1) throw new Error('the boundary does not occur in the body')
  const parts: MultipartPart[] = []
  for (;;) {
    at += delimiter.length
    if (body[at] === 45 && body[at + 1] === 45) return parts // "--": the end
    // Transport padding, then the line end after the delimiter.
    while (body[at] === 32 || body[at] === 9) at++
    if (body[at] === 13 && body[at + 1] === 10) at += 2
    else if (body[at] === 10) at += 1
    else if (at >= body.length) {
      throw new Error(`the body ends after ${parts.length} part(s)`)
    } else {
      throw new Error(`no line end after boundary ${parts.length + 1}`)
    }
    let headerEnd = indexOf(body, encoder.encode('\r\n\r\n'), at)
    let separator = 4
    const bareEnd = indexOf(body, encoder.encode('\n\n'), at)
    if (bareEnd !== -1 && (headerEnd === -1 || bareEnd < headerEnd)) {
      headerEnd = bareEnd
      separator = 2
    }
    if (headerEnd === -1) {
      throw new Error(`part ${parts.length + 1}'s headers are cut short`)
    }
    const dataStart = headerEnd + separator
    const next = indexOf(
      body,
      new Uint8Array([...CRLF, ...delimiter]),
      dataStart,
    )
    const bareNext =
      next === -1
        ? indexOf(body, new Uint8Array([...LF, ...delimiter]), dataStart)
        : -1
    if (next === -1 && bareNext === -1) {
      throw new Error(
        `part ${parts.length + 1} is cut short after ${body.length - dataStart} bytes`,
      )
    }
    const dataEnd = next === -1 ? bareNext : next
    parts.push(
      partOf(
        parts.length + 1,
        body.subarray(at, headerEnd),
        body.subarray(dataStart, dataEnd),
      ),
    )
    at = dataEnd + (next === -1 ? LF.length : CRLF.length)
  }
}

/** The parts as FormData: files as File entries, the rest as strings. */
export function partsToFormData(parts: readonly MultipartPart[]): FormData {
  const form = new FormData()
  for (const part of parts) {
    if (part.filename === null) {
      form.append(part.name, decodeText(part.data))
    } else {
      const type = part.contentType ?? 'application/octet-stream'
      form.append(
        part.name,
        new File([part.data], part.filename, { type }),
        part.filename,
      )
    }
  }
  return form
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function filesOf(form: FormData): UploadRecord['files'] {
  const files: UploadRecord['files'] = []
  for (const value of form.values()) {
    if (typeof value !== 'string') {
      files.push({ name: value.name, size: value.size, type: value.type })
    }
  }
  return files
}

/**
 * The request's multipart form, read by the mock's own parser, or by the
 * browser's formData() when that fails. Throws a 400 `upload_error`
 * describing the body when neither can read it.
 */
export async function readMultipartForm(
  request: Request,
  route: string,
): Promise<FormData> {
  const contentType = request.headers.get('content-type')
  const send =
    request.headers.get(SEND_PATH_HEADER) === 'bytes' ? 'bytes' : 'form'
  const record = (
    path: UploadRecord['path'],
    files: UploadRecord['files'],
    bytes: number,
    error: string | null,
  ) =>
    recordUpload({
      at: Date.now(),
      route,
      contentType,
      bytes,
      send,
      path,
      files,
      error,
    })
  let body: Uint8Array<ArrayBuffer>
  try {
    body = new Uint8Array(await request.arrayBuffer())
  } catch (error) {
    const detail = `content-type ${contentType ?? '(none)'}; the body could not be read: ${message(error)}`
    record('failed', [], 0, detail)
    throw fakeError(
      400,
      'upload_error',
      `The upload is not valid multipart data (${detail}).`,
    )
  }
  let parserError: unknown
  try {
    const boundary = multipartBoundary(contentType)
    if (boundary === null) {
      throw new Error('content-type has no multipart boundary')
    }
    const form = partsToFormData(parseMultipart(body, boundary))
    record('parser', filesOf(form), body.length, null)
    return form
  } catch (error) {
    parserError = error
  }
  let formDataError: unknown
  try {
    const form = await new Response(body, {
      headers: contentType ? { 'content-type': contentType } : {},
    }).formData()
    record('formData', filesOf(form), body.length, message(parserError))
    return form
  } catch (error) {
    formDataError = error
  }
  const detail = [
    `content-type ${contentType ?? '(none)'}`,
    `${body.length} bytes`,
    `parser: ${message(parserError)}`,
    `formData error: ${message(formDataError)}`,
  ].join('; ')
  record('failed', [], body.length, detail)
  throw fakeError(
    400,
    'upload_error',
    `The upload is not valid multipart data (${detail}).`,
  )
}
