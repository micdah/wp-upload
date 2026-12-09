// Download links in the mock (`plugin/download`, `items/:id/download`).
//
// Chromium hands a click on `<a download>` to its download manager, which
// fetches the file past the service worker, so MSW never sees it and the
// request reaches the dev server (a 503) or the static build (index.html).
// The mock therefore answers download links itself: a plain click on a link
// to a backend path is fetched through MSW, and the answer is saved through
// a `blob:` link. Plain links (detail's Download) take the same path, so no
// engine has to send a navigation through the worker. Hidden-frame downloads
// (the inspector's, features/trash/download.ts) are navigations, which the
// worker does see (serviceWorker.js).
//
// Mock-only: mocks/browser.ts installs it.

import { isBackendPath } from './watchdog'

/** What decides whether a click on a link is the mock's to answer. */
export interface LinkClick {
  /** the link's resolved `href` */
  href: string
  /** the link's `target` attribute */
  target: string
  button: number
  modified: boolean
  defaultPrevented: boolean
}

/** The URL to fetch for this click, or null to leave it to the browser. */
export function mockDownloadUrl(click: LinkClick, pageUrl: string): URL | null {
  if (click.defaultPrevented || click.button !== 0 || click.modified) {
    return null
  }
  if (click.target !== '' && click.target !== '_self') {
    return null
  }
  const url = new URL(click.href, pageUrl)
  if (url.origin !== new URL(pageUrl).origin) {
    return null
  }
  return isBackendPath(url.pathname) ? url : null
}

/** The file name from `Content-Disposition` (`filename*` first). */
export function attachmentName(
  disposition: string | null,
  fallback: string,
): string {
  const extended = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')
  if (extended?.[1]) {
    try {
      return decodeURIComponent(extended[1])
    } catch {
      // Malformed: try the plain parameter.
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(disposition ?? '')
  return plain?.[1] ?? fallback
}

/** How long a saved file's `blob:` URL lives (the save reads it at once). */
const REVOKE_MS = 60_000

async function save(url: URL, link: HTMLAnchorElement): Promise<void> {
  const response = await fetch(url)
  if (!response.ok) {
    // As the real server's error document would: show it.
    console.warn(`[mock] Download failed (${response.status}): ${url.href}`)
    window.location.assign(url.href)
    return
  }
  const name = attachmentName(
    response.headers.get('content-disposition'),
    link.getAttribute('download') || 'download',
  )
  const objectUrl = URL.createObjectURL(await response.blob())
  const saver = document.createElement('a')
  saver.href = objectUrl
  saver.download = name
  saver.hidden = true
  document.body.append(saver)
  saver.click()
  saver.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_MS)
}

export function installDownloadLinks(): void {
  // Bubble phase, so a handler of the app that cancels the click wins.
  window.addEventListener('click', (event) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href]')
        : null
    if (!link) {
      return
    }
    const url = mockDownloadUrl(
      {
        href: link.href,
        target: link.target,
        button: event.button,
        modified:
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
        defaultPrevented: event.defaultPrevented,
      },
      document.baseURI,
    )
    if (!url) {
      return
    }
    event.preventDefault()
    save(url, link).catch((error: unknown) => {
      console.warn('[mock] Download failed', error)
    })
  })
}
