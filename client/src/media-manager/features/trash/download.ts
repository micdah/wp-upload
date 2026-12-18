// Same-origin downloads through the server (`items/:id/download`), in a
// hidden iframe so the page stays put and a failure can be read.
//
// A file arrives as an attachment, which the browser saves without
// rendering anything in the frame. When the server can't fetch the file it
// answers with a JSON error instead (`docs/server-api.md`, "GET
// items/:id/download"), and the frame renders that document: its text is
// the error, and the toast says so.

/** How long a frame waits for an answer before it is removed. */
export const DOWNLOAD_FRAME_MS = 60_000

/** The message of a rendered error document, or null for none. */
export function downloadError(doc: Document | null): string | null {
  const text = doc?.body?.textContent?.trim() ?? ''
  if (text === '') return null
  try {
    const body = JSON.parse(text) as { message?: unknown }
    if (typeof body.message === 'string' && body.message !== '') {
      return body.message
    }
  } catch {
    // Not JSON: a proxy's error page, say.
  }
  return 'The server couldn’t send the file.'
}

/** Starts a download of `url` (relative); `onError` gets the server's message. */
export function startDownload(
  url: string,
  onError: (message: string) => void,
): void {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.tabIndex = -1
  frame.setAttribute('aria-hidden', 'true')
  frame.dataset.mmDownload = ''
  let timer = 0
  const remove = () => {
    window.clearTimeout(timer)
    frame.remove()
  }
  frame.addEventListener('load', () => {
    let message: string | null = null
    try {
      message = downloadError(frame.contentDocument)
    } catch {
      // Not readable (another origin after a redirect): nothing to report.
    }
    if (message !== null) {
      onError(message)
      remove()
    }
  })
  timer = window.setTimeout(remove, DOWNLOAD_FRAME_MS)
  frame.src = url
  document.body.append(frame)
}
