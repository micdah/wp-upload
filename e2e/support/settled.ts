import { type BrowserContext, expect, type Page } from '@playwright/test'

// The one wait for "the app has finished what the last step started", for
// the mock and the live build alike, with no hook in the app: a script the
// test adds to every page counts the app's requests in flight.
//
//   await appSettled(page)
//
// Settled means: no request to the app's own API (`api/…`, `session`) in
// flight, every open overlay fully opaque, the toolbar search's text
// written to the URL, and no grid <-> detail morph running, all holding over
// two frames. The shared helpers that
// open the library and run axe call it, so a step can't start before the
// data it relies on has arrived.

const BUSY = '__e2eBusy'

/** What the page is still doing; `window.__e2eBusy()` (see appSettled). */
export interface PageBusy {
  /** The app's API requests in flight. */
  requests: number
  /** Open overlays (menu, dialog, listbox, tooltip) not yet fully opaque. */
  fadingOverlays: number
  /** The toolbar search's text isn't in the URL yet (its debounce). */
  searchUnwritten: boolean
  /** The grid <-> detail morph is running (`data-mm-morphing` on the root). */
  morphing: boolean
}

// Runs in the page before the app's own scripts: counts the app's requests
// and defines `window[key]()`, the one busy check every e2e helper uses.
function installBusyCheck(key: string): void {
  let inFlight = 0
  const isAppRequest = (url: string | URL): boolean => {
    const { pathname } = new URL(url, location.href)
    return pathname.includes('/api/') || pathname.endsWith('/session')
  }
  const started = (): (() => void) => {
    inFlight++
    let open = true
    return () => {
      if (open) {
        open = false
        inFlight--
      }
    }
  }

  const nativeFetch = window.fetch
  window.fetch = function fetch(input, init) {
    const url = input instanceof Request ? input.url : input
    if (!isAppRequest(url)) {
      return nativeFetch.call(this, input, init)
    }
    const done = started()
    return nativeFetch.call(this, input, init).then(
      (response) => {
        done()
        return response
      },
      (error: unknown) => {
        done()
        throw error
      },
    )
  }

  // Uploads send with XMLHttpRequest, for their progress events.
  const urls = new WeakMap<XMLHttpRequest, string | URL>()
  const nativeOpen = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function open(
    this: XMLHttpRequest,
    ...args: Parameters<XMLHttpRequest['open']>
  ) {
    urls.set(this, args[1])
    return nativeOpen.apply(this, args)
  } as XMLHttpRequest['open']
  const nativeSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function send(body) {
    const url = urls.get(this)
    if (url !== undefined && isAppRequest(url)) {
      this.addEventListener('loadend', started(), { once: true })
    }
    return nativeSend.call(this, body)
  }

  // Mantine fades menus, dialogs and tooltips; one can sit at opacity 0 for
  // a frame before its fade starts.
  const fading = (overlay: Element): boolean => {
    if (overlay.getClientRects().length === 0) {
      return false
    }
    let opacity = 1
    for (let el: Element | null = overlay; el; el = el.parentElement) {
      opacity *= Number(getComputedStyle(el).opacity)
    }
    return opacity !== 1
  }

  const busy = (): PageBusy => {
    const overlays = document.querySelectorAll(
      '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="tooltip"]',
    )
    const box = document.querySelector<HTMLInputElement>(
      'input[type="search"][aria-label="Search media"]',
    )
    const typed = box?.value.replace(/\s+/g, ' ').trim() ?? ''
    const written = new URL(location.href).searchParams.get('q') ?? ''
    return {
      requests: inFlight,
      fadingOverlays: [...overlays].filter(fading).length,
      searchUnwritten: box !== null && typed !== written,
      morphing: document.documentElement.hasAttribute('data-mm-morphing'),
    }
  }
  Object.defineProperty(window, key, { value: busy })
}

/** Installs the busy check in every page of `context` (the shared fixture does this). */
export async function trackAppRequests(context: BrowserContext): Promise<void> {
  await context.addInitScript(installBusyCheck, BUSY)
}

/**
 * Resolves once the app has settled (see above). Don't call it while the
 * test holds a request on purpose: it waits for that request too.
 */
export async function appSettled(page: Page, timeout = 15_000): Promise<void> {
  const handle = await page.waitForFunction(
    ({ key, call }) => {
      const check = Reflect.get(window, key) as (() => PageBusy) | undefined
      if (!check) {
        throw new Error('This page has no busy check (trackAppRequests)')
      }
      const { requests, fadingOverlays, searchUnwritten, morphing } = check()
      const quiet =
        requests === 0 && fadingOverlays === 0 && !searchUnwritten && !morphing
      const state = window as { __e2eQuiet?: { call: number; frames: number } }
      const counted =
        state.__e2eQuiet?.call === call ? state.__e2eQuiet.frames : 0
      state.__e2eQuiet = { call, frames: quiet ? counted + 1 : 0 }
      return state.__e2eQuiet.frames >= 3
    },
    { key: BUSY, call: Math.random() },
    { polling: 'raf', timeout },
  )
  await handle.dispose()
}

/**
 * Waits until every open overlay (menu, dialog, listbox, tooltip) is fully
 * opaque. A dropdown can sit at opacity 0 for a few frames before its fade
 * starts, so a snapshot of running animations can miss the fade; axe would
 * then measure colours blended with what is behind.
 */
export async function overlaysOpaque(page: Page): Promise<void> {
  await page.waitForFunction((key) => {
    const check = Reflect.get(window, key) as (() => PageBusy) | undefined
    if (!check) {
      throw new Error('This page has no busy check (trackAppRequests)')
    }
    return check().fadingOverlays === 0
  }, BUSY)
}

/**
 * Opens the library at `query` (`folder=7`, with or without a leading `?` or
 * `./?`) and resolves once its first tiles show and the app has settled.
 */
export async function openLibrary(page: Page, query = ''): Promise<void> {
  const search = query.replace(/^(\.\/)?[?&]/, '')
  await page.goto(search === '' ? './' : `./?${search}`)
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
  await appSettled(page)
}

/**
 * openLibrary(), then the folder tree: a lazy chunk that sends its own
 * request once it has loaded, which appSettled() alone can't foresee.
 */
export async function openLibraryWithTree(
  page: Page,
  query = '',
): Promise<void> {
  await openLibrary(page, query)
  await expect(page.getByRole('tree', { name: 'Folders' })).toBeVisible()
  await appSettled(page)
}

/** Reloads the library and resolves once it has settled again. */
export async function reloadLibrary(page: Page): Promise<void> {
  await page.reload()
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
  await appSettled(page)
}
