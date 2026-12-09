// Sends a multipart upload (upload, replace) on an opened XHR as FormData.
// The mock build sends the same body as bytes instead (mocks/multipartBytes.ts):
// iPad Safari gives the mock's service worker an empty FormData body. The
// branch is gone from the production build, which has no VITE_MOCK.

export type MultipartField = readonly [name: string, value: string | File]

/**
 * Sends the fields; the XHR's own events report the outcome. `onError` is
 * called only when the mock build can't read a file before sending.
 */
export function sendMultipart(
  xhr: XMLHttpRequest,
  fields: readonly MultipartField[],
  signal: AbortSignal | undefined,
  onError: (error: unknown) => void,
): void {
  if (import.meta.env.VITE_MOCK) {
    import('../../mocks/multipartBytes')
      .then(({ sendMultipartBytes }) => sendMultipartBytes(xhr, fields, signal))
      .catch(onError)
    return
  }
  const form = new FormData()
  for (const [name, value] of fields) {
    if (typeof value === 'string') {
      form.append(name, value)
    } else {
      form.append(name, value, value.name)
    }
  }
  xhr.send(form)
}
