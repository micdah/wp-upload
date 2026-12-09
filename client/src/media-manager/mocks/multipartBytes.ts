// The mock build's multipart send (core/data/multipartSend.ts loads it only
// when VITE_MOCK is set): the body is built in memory and sent as bytes,
// because iPad Safari hands the service worker an empty body for a FormData
// upload (0 bytes in the upload log, whether the File was picked or built).
// Bytes from memory arrive whole. The parser in multipart.ts reads them back.
//
// Mock only: nothing in the production build imports this file.

import type { MultipartField } from '../core/data/multipartSend'

/** Tells the mock's upload log (multipart.ts) the body was sent as bytes. */
export const SEND_PATH_HEADER = 'X-Wpu-Mock-Send'

export interface MultipartBytes {
  body: Uint8Array<ArrayBuffer>
  contentType: string
}

/** Lone CR and LF as CRLF, as browsers do for names and text values. */
function normalizeLineBreaks(value: string): string {
  return value.replace(/\r(?!\n)|(?<!\r)\n/g, '\r\n')
}

/** Escapes a name the way browsers do in form-data headers (HTML spec). */
function escapeName(value: string): string {
  return value.replace(/"/g, '%22').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
}

function randomBoundary(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return `----WpuMockFormBoundary${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/**
 * The fields as a `multipart/form-data` body (RFC 7578), as the HTML spec's
 * encoder writes it: UTF-8; line breaks in names and text values as CRLF;
 * `"`, CR and LF in names and file names escaped as %22, %0D and %0A.
 * The body is the only copy of the files' bytes.
 */
export async function encodeMultipartBytes(
  fields: readonly MultipartField[],
  boundary = randomBoundary(),
): Promise<MultipartBytes> {
  const encoder = new TextEncoder()
  const parts: BlobPart[] = []
  for (const [name, value] of fields) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${escapeName(normalizeLineBreaks(name))}"`
    if (typeof value === 'string') {
      parts.push(
        encoder.encode(`${head}\r\n\r\n${normalizeLineBreaks(value)}\r\n`),
      )
    } else {
      head += `; filename="${escapeName(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}`
      parts.push(
        encoder.encode(`${head}\r\n\r\n`),
        value,
        encoder.encode('\r\n'),
      )
    }
  }
  parts.push(encoder.encode(`--${boundary}--\r\n`))
  const body = new Uint8Array(await new Blob(parts).arrayBuffer())
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}

/**
 * Sends the fields on an opened XHR as bytes. Aborted while the files are
 * read: nothing is sent and the XHR fires `abort`, as a sent one would.
 */
export async function sendMultipartBytes(
  xhr: XMLHttpRequest,
  fields: readonly MultipartField[],
  signal: AbortSignal | undefined,
): Promise<void> {
  const { body, contentType } = await encodeMultipartBytes(fields)
  if (signal?.aborted) {
    xhr.dispatchEvent(new Event('abort'))
    return
  }
  xhr.setRequestHeader('Content-Type', contentType)
  xhr.setRequestHeader(SEND_PATH_HEADER, 'bytes')
  xhr.send(body)
}
