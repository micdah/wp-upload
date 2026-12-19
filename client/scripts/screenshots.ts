// Renders the README's screenshots and its demo animation from the mock UI
// with real photos (`?mock-images=picsum`), each in a light and a dark colour
// scheme:
//
// - docs/screenshots/<name>.jpg and <name>-dark.jpg: one still per feature;
// - docs/screenshots/demo.webp and demo-dark.webp: an animated walk through
//   upload → organise → edit.
//
// It starts the mock dev server (client/vite.mock.config.ts) itself and runs
// the captures side by side, each in its own browser context. The photos,
// and the files it uploads, come from picsum.photos: the first run needs
// internet access and caches them in node_modules/.cache/wpu-screenshots/,
// later runs read the cache. It also needs Playwright's Chromium
// (`npx playwright install chromium`).
//
//   npm run screenshots -w client                  # everything
//   npm run screenshots -w client -- editor usage  # only these stills
//   npm run screenshots -w client -- demo          # only the demo

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
} from 'playwright'
import sharp from 'sharp'
import { createServer, type ViteDevServer } from 'vite'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const OUT_DIR = join(REPO_ROOT, 'docs/screenshots')
const CACHE_DIR = join(REPO_ROOT, 'node_modules/.cache/wpu-screenshots')
const SCHEMES = ['light', 'dark'] as const
type Scheme = (typeof SCHEMES)[number]

/** Captures running at once; each has its own browser context. */
const PARALLEL = 6

interface Viewport {
  width: number
  height: number
}

const DESKTOP: Viewport = { width: 1440, height: 900 }
/** Stills are captured sharp, then scaled down to this width. */
const STILL_WIDTH = 1440
const JPEG = { quality: 80, mozjpeg: true }
// Effort 4: a few percent larger than 6, but encodes in about a second, not 13.
const WEBP = { quality: 75, effort: 4 }

/** Photos the upload steps pick, as the names they upload under. */
const UPLOAD_PHOTOS: Record<string, number> = {
  'alpine-meadow.jpg': 1018,
  'canyon-overlook.jpg': 1016,
  'city-at-dusk.jpg': 1043,
  'coastal-cliffs.jpg': 1019,
  'harbour-at-dawn.jpg': 1015,
  'northern-lights.jpg': 1022,
  'waterfall-trail.jpg': 1039,
  'winter-forest.jpg': 1036,
}

/** Spring campaign: a folder two levels down with ten photos. */
const SPRING = 7
/** detail-luca-zanon-525.jpg, used in three places, in Spring campaign. */
const USED_IMAGE = 1084

// The mock's own scenario switcher isn't part of the app.
const HIDE_MOCK_SWITCHER =
  '[data-mock-scenario-switcher] { display: none !important; }'

// ---- Photo cache -------------------------------------------------------------

const cacheStats = { fetched: 0, cached: 0 }
const pending = new Map<string, Promise<Buffer>>()

/**
 * The bytes at `url`, from the cache or fetched once and stored. Captures
 * running side by side share one download of the same URL.
 */
function cachedFetch(url: string, path: string): Promise<Buffer> {
  let result = pending.get(url)
  if (!result) {
    result = readOrFetch(url, path)
    pending.set(url, result)
  }
  return result
}

async function readOrFetch(url: string, path: string): Promise<Buffer> {
  if (existsSync(path)) {
    cacheStats.cached++
    return readFile(path)
  }
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`)
  }
  const body = Buffer.from(await response.arrayBuffer())
  // Written whole, then renamed: an interrupted run leaves no broken file.
  const partial = `${path}.${process.pid}.partial`
  await writeFile(partial, body)
  await rename(partial, path)
  cacheStats.fetched++
  return body
}

function photoCachePath(url: string): string {
  const key = createHash('sha256').update(url).digest('hex').slice(0, 32)
  return join(CACHE_DIR, 'picsum', `${key}.jpg`)
}

/** The upload photos as files named as they upload, from the cache. */
async function uploadPhotos(): Promise<string[]> {
  const dir = join(CACHE_DIR, 'uploads')
  await mkdir(dir, { recursive: true })
  const files = await Promise.all(
    Object.entries(UPLOAD_PHOTOS).map(async ([name, id]) => {
      const path = join(dir, name)
      await cachedFetch(`https://picsum.photos/id/${id}/2400/1600.jpg`, path)
      return path
    }),
  )
  return files.sort()
}

/**
 * Answers picsum.photos (and the CDN host it redirects to) from the cache.
 * The app's own requests go through the mock's service worker, which leaves
 * other origins to the browser, so these reach the context's routes.
 */
async function routePhotosThroughCache(context: BrowserContext) {
  await context.route(
    /^https:\/\/(fastly\.)?picsum\.photos\//,
    async (route) => {
      const url = route.request().url()
      try {
        const body = await cachedFetch(url, photoCachePath(url))
        await route.fulfill({
          status: 200,
          contentType: 'image/jpeg',
          // The editor draws the photo on a canvas, which needs CORS.
          headers: { 'access-control-allow-origin': '*' },
          body,
        })
      } catch (error) {
        console.warn(`  ${String(error)}`)
        await route.abort()
      }
    },
  )
}

// ---- Set-up ----------------------------------------------------------------

/** The mock UI on a free local port; the caller closes it. */
async function startMockServer(): Promise<{
  server: ViteDevServer
  url: string
}> {
  const server = await createServer({
    configFile: join(REPO_ROOT, 'client/vite.mock.config.ts'),
    root: join(REPO_ROOT, 'client'),
    server: { port: 0, host: '127.0.0.1' },
    logLevel: 'warn',
  })
  await server.listen()
  const url = server.resolvedUrls?.local[0]
  if (!url) {
    await server.close()
    throw new Error('the mock dev server has no local URL')
  }
  return { server, url }
}

interface PageOptions {
  viewport?: Viewport
  scale?: number
  hasTouch?: boolean
}

/**
 * A fresh context per capture. The fake library lives in the page (the
 * service worker hands every request to it), so each capture starts from
 * the seed library and none sees another's changes.
 */
async function newPage(
  browser: Browser,
  scheme: Scheme,
  options: PageOptions = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: options.viewport ?? DESKTOP,
    deviceScaleFactor: options.scale ?? 2,
    colorScheme: scheme,
    hasTouch: options.hasTouch ?? false,
  })
  await routePhotosThroughCache(context)
  await context.addInitScript((css) => {
    const add = () => {
      const style = document.createElement('style')
      style.textContent = css
      document.head.appendChild(style)
    }
    if (document.head) add()
    else document.addEventListener('DOMContentLoaded', add)
  }, HIDE_MOCK_SWITCHER)
  return { context, page: await context.newPage() }
}

// ---- Locators and steps ------------------------------------------------------

const tiles = (page: Page) =>
  page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
const tile = (page: Page, id: number) => page.locator(`[data-mm-tile="${id}"]`)
const panel = (page: Page) => page.getByTestId('inspector-panel')
const tray = (page: Page) => page.getByRole('region', { name: 'Uploads' })
const toast = (page: Page, text: string | RegExp) =>
  page.locator('.mantine-Notification-root').filter({ hasText: text })
const filmstrip = (page: Page) => page.getByRole('grid', { name: 'Filmstrip' })

function folderRow(page: Page, name: string): Locator {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return page
    .getByRole('tree', { name: 'Folders' })
    .getByRole('treeitem', { name: new RegExp(`^${escaped}\\s*(,|$)`) })
}

/** Opens the library at `query` once the tiles on screen have hydrated. */
async function openLibrary(page: Page, base: string, query = '') {
  const params = new URLSearchParams(query)
  params.set('mock-images', 'picsum')
  await page.goto(`${base}?${params}`)
  await tiles(page).first().waitFor({ timeout: 60_000 })
  await waitForHydratedTiles(page)
}

/** A tile is labelled "Loading" until its chunk of the library arrives. */
async function waitForHydratedTiles(page: Page) {
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="gridcell"]')].every((cell) => {
      const box = cell.getBoundingClientRect()
      const inView = box.bottom > 0 && box.top < innerHeight
      return !inView || cell.getAttribute('aria-label') !== 'Loading'
    }),
  )
}

/** Opens a folder's children by its twisty, without opening the folder. */
async function expandFolder(page: Page, name: string) {
  const row = folderRow(page, name)
  if ((await row.getAttribute('aria-expanded')) === 'false') {
    await row.locator('[data-twisty]').click()
    await page.waitForFunction(
      (element) => element?.getAttribute('aria-expanded') === 'true',
      await row.elementHandle(),
    )
  }
}

/**
 * Waits until every image on screen has loaded and decoded, and React has
 * marked the tiles loaded. The screenshot then finishes their fade-in.
 */
async function waitForImages(page: Page) {
  try {
    await page.waitForFunction(
      () =>
        [...document.images]
          .filter((image) => {
            const box = image.getBoundingClientRect()
            return (
              box.width > 0 &&
              box.bottom > 0 &&
              box.right > 0 &&
              box.top < innerHeight &&
              box.left < innerWidth
            )
          })
          .every((image) => image.complete && image.naturalWidth > 0),
      undefined,
      { timeout: 30_000, polling: 100 },
    )
    await page.evaluate(() =>
      Promise.all(
        [...document.images].map((image) => image.decode().catch(() => {})),
      ),
    )
  } catch {
    const broken = await page.evaluate(() =>
      [...document.images]
        .filter((image) => !(image.complete && image.naturalWidth > 0))
        .map((image) => image.currentSrc || image.src),
    )
    console.warn(`  images not loaded: ${broken.slice(0, 5).join(', ')}`)
  }
  await nextFrames(page)
}

/** Two animation frames: state set in a load handler has rendered. */
async function nextFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  )
}

/** Waits until `locator` has stopped moving (panels settle around it). */
async function waitForStableBox(page: Page, locator: Locator) {
  let last = ''
  for (let attempt = 0; attempt < 100; attempt++) {
    await nextFrames(page)
    const box = await locator.boundingBox()
    const now = box
      ? [box.x, box.y, box.width, box.height].map(Math.round).join(',')
      : ''
    if (now !== '' && now === last) return
    last = now
  }
}

/** Waits until `locator` has the keyboard focus. */
async function waitForFocus(page: Page, locator: Locator) {
  await page.waitForFunction(
    (element) => element !== null && element === document.activeElement,
    await locator.elementHandle(),
  )
}

/**
 * Parks the mouse where it hovers nothing. A move outside the viewport
 * doesn't end a hover, so it goes to the bottom-left corner, the folder
 * column's empty padding.
 */
async function parkMouse(page: Page) {
  const height = page.viewportSize()?.height ?? DESKTOP.height
  await page.mouse.move(1, height - 1)
}

/** Closes the toasts, so a frame shows only the one its step made. */
async function dismissToasts(page: Page) {
  const roots = page.locator('.mantine-Notification-root')
  for (let attempt = 0; attempt < 10 && (await roots.count()) > 0; attempt++) {
    await roots
      .locator('.mantine-Notification-closeButton:visible')
      .first()
      .click({ timeout: 1000 })
      .catch(() => {})
  }
  await roots
    .first()
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {})
}

/** Selects tiles with Ctrl/Cmd+click (a plain click only focuses). */
async function selectTiles(locators: Locator[]) {
  for (const locator of locators) {
    await locator.click({ modifiers: ['ControlOrMeta'] })
  }
}

/** Drags `from` over a folder row and holds it there, mouse still down. */
async function dragOver(page: Page, from: Locator, target: Locator) {
  const start = await from.boundingBox()
  const end = await target.boundingBox()
  if (!start || !end) throw new Error('drag source or target not on screen')
  const startX = start.x + start.width / 2
  const startY = start.y + start.height / 2
  const endX = end.x + 60
  const endY = end.y + end.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  // Several steps: Chromium starts a native drag after a few pixels.
  for (let step = 1; step <= 12; step++) {
    await page.mouse.move(
      startX + ((endX - startX) * step) / 12,
      startY + ((endY - startY) * step) / 12,
    )
  }
  // Chromium sends dragover only while the mouse moves: nudge until the row
  // takes the drop.
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await target.getAttribute('data-drop')) === 'combine') return
    const box = await target.boundingBox()
    if (box) {
      await page.mouse.move(box.x + 60, box.y + box.height / 2)
      await page.mouse.move(box.x + 64, box.y + box.height / 2)
    }
  }
  console.warn('  the folder row never took the drop')
}

/** Keeps dispatching file dragovers, so the drop overlay stays up. */
async function holdFileDrag(page: Page, files: string[]) {
  await page.evaluate((names) => {
    const transfer = new DataTransfer()
    for (const name of names) {
      transfer.items.add(
        new File([new Uint8Array(1)], name, { type: 'image/jpeg' }),
      )
    }
    const send = () =>
      document.body.dispatchEvent(
        new DragEvent('dragover', {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      )
    send()
    Reflect.set(window, '__readmeDrag', setInterval(send, 100))
  }, files.map(fileName))
  await page.locator('[data-mm-drop-overlay]').waitFor()
}

async function releaseFileDrag(page: Page) {
  await page.evaluate(() => clearInterval(Reflect.get(window, '__readmeDrag')))
  await page.locator('[data-mm-drop-overlay]').waitFor({ state: 'detached' })
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** Picks files with the Upload button's native picker. */
async function pickUploads(page: Page, files: string[]) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('banner').getByRole('button', { name: 'Upload' }).click()
  await (await chooser).setFiles(files)
  await tray(page).waitFor()
}

/** Waits until the tray shows at least this many rows in each state. */
async function waitForTrayRows(page: Page, counts: Record<string, number>) {
  await page.waitForFunction(
    ([region, wanted]) =>
      region !== null &&
      Object.entries(wanted).every(
        ([status, count]) =>
          region.querySelectorAll(`[data-status="${status}"]`).length >= count,
      ),
    [await tray(page).elementHandle(), counts] as const,
    { timeout: 60_000 },
  )
}

const cropBox = (page: Page) =>
  page
    .getByRole('region', { name: /^Editing / })
    .getByRole('group', { name: /^Crop area/ })

/** Opens the editor on the focused image and waits for its stage to settle. */
async function openEditor(page: Page) {
  await page.keyboard.press('e')
  await waitForFocus(page, cropBox(page))
  await waitForStableBox(page, cropBox(page))
}

/** Drags a crop handle by (dx, dy), in steps so the canvas sees the moves. */
async function dragHandle(page: Page, which: string, dx: number, dy: number) {
  const handle = cropBox(page).locator(`[data-handle="${which}"]`)
  const box = await handle.boundingBox()
  if (!box) throw new Error(`crop handle ${which} not on screen`)
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 })
  await page.mouse.move(x + dx, y + dy, { steps: 4 })
  await page.mouse.up()
}

/** Crops from two corners and waits until the editor shows the new size. */
async function cropFromCorners(
  page: Page,
  corner: { dx: number; dy: number },
  opposite: { dx: number; dy: number },
) {
  await dragHandle(page, 'se', corner.dx, corner.dy)
  await dragHandle(page, 'nw', opposite.dx, opposite.dy)
  await page.getByTestId('editor-dims').filter({ hasText: '→' }).waitFor()
  await waitForStableBox(page, cropBox(page))
}

/** Opens detail on a tile and waits for its photo and the filmstrip. */
async function openDetail(page: Page, from: Locator) {
  await from.dblclick()
  await page.locator('[data-mm-stage-media]').waitFor()
  await filmstrip(page).waitFor()
  await waitForStableBox(page, page.locator('[data-mm-stage-media]'))
}

// ---- Stills ----------------------------------------------------------------

interface Still {
  options?: PageOptions
  /** the written JPEG's width */
  width?: number
  /** false: the shot is mid-flow, don't wait for images first */
  settle?: boolean
  run(page: Page, base: string, uploads: string[]): Promise<void>
}

const STILLS: Record<string, Still> = {
  hero: {
    async run(page, base) {
      await openLibrary(page, base, `folder=${SPRING}&density=3`)
      await waitForImages(page)
      await selectTiles([0, 1, 3].map((index) => tiles(page).nth(index)))
      await panel(page).getByText('Editing 3 items').waitFor()
      await parkMouse(page)
    },
  },

  upload: {
    settle: false,
    async run(page, base, uploads) {
      await openLibrary(page, base, `folder=${SPRING}&mock-job-speed=10`)
      await waitForImages(page)
      await pickUploads(page, uploads)
      await parkMouse(page)
      // The default three at a time: three processing, the rest queued.
      await waitForTrayRows(page, { processing: 3, queued: 3 })
      await waitForImages(page)
    },
  },

  folders: {
    settle: false,
    async run(page, base) {
      await openLibrary(page, base)
      for (const name of ['Blog', '2026', 'Events', 'Products']) {
        await expandFolder(page, name)
      }
      await waitForImages(page)
      await selectTiles([1, 2, 5].map((index) => tiles(page).nth(index)))
      await dragOver(page, tiles(page).nth(5), folderRow(page, 'Outdoor'))
      await page.locator('[data-mm-drag-preview]').waitFor()
    },
  },

  detail: {
    async run(page, base) {
      await openLibrary(page, base)
      await openDetail(page, tiles(page).nth(1))
      await parkMouse(page)
    },
  },

  'alt-pass': {
    async run(page, base) {
      await openLibrary(page, base)
      await waitForImages(page)
      await panel(page)
        .getByRole('button', { name: 'Start alt-text pass' })
        .click()
      await page.getByTestId('alt-pass-strip').waitFor()
      const alt = panel(page).getByLabel('Alt text', { exact: true })
      await waitForFocus(page, alt)
      await alt.pressSequentially('Red doors of Massey Hall on a brick façade')
      await parkMouse(page)
    },
  },

  editor: {
    async run(page, base) {
      await openLibrary(page, base, `folder=${SPRING}&density=3`)
      await waitForImages(page)
      await tile(page, USED_IMAGE).click()
      await openEditor(page)
      await waitForImages(page)
      await cropFromCorners(page, { dx: -150, dy: -30 }, { dx: 90, dy: 40 })
      await parkMouse(page)
    },
  },

  usage: {
    async run(page, base) {
      await openLibrary(page, base, `folder=${SPRING}&density=3`)
      await waitForImages(page)
      await tile(page, USED_IMAGE).click()
      await page
        .getByRole('navigation', { name: 'Inspector panels' })
        .getByRole('button', { name: /^Usage/ })
        .click()
      await panel(page).getByText('Five ideas for summer').waitFor()
      await parkMouse(page)
    },
  },

  delete: {
    async run(page, base) {
      await openLibrary(page, base, `folder=${SPRING}&density=3`)
      await waitForImages(page)
      await tile(page, USED_IMAGE).click()
      // Without MEDIA_TRASH, Shift+Delete asks with the where-used list.
      await page.keyboard.press('Shift+Delete')
      await page
        .getByRole('dialog')
        .getByTestId('usage-notice')
        .filter({ hasText: 'Used in 3 places' })
        .waitFor()
      await parkMouse(page)
    },
  },

  trash: {
    async run(page, base) {
      await openLibrary(page, base, 'mock-scenario=trash')
      await waitForImages(page)
      // Six more beside the scenario's two, so the Trash isn't sparse.
      await selectTiles(
        [1, 4, 6, 9, 10, 12].map((index) => tiles(page).nth(index)),
      )
      await page.keyboard.press('Delete')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Move to Trash' })
        .click()
      await toast(page, /to Trash/).waitFor()
      await folderRow(page, 'Trash').click()
      const trashed = page
        .getByRole('grid', { name: 'Trash' })
        .getByRole('gridcell')
      await trashed.nth(7).waitFor()
      await dismissToasts(page)
      await trashed.first().click()
      await panel(page).getByTestId('trash-notice').waitFor()
      await parkMouse(page)
    },
  },

  'big-library': {
    async run(page, base) {
      await openLibrary(page, base, 'mock-items=50000')
      await page
        .getByRole('group', { name: 'Filters' })
        .getByRole('radio', { name: /^All 50,000/ })
        .waitFor({ timeout: 60_000 })
      await page.locator('[data-mm-grid-scroll]').evaluate((element) => {
        element.scrollTop = element.scrollHeight * 0.47
      })
      await nextFrames(page)
      await waitForHydratedTiles(page)
      await parkMouse(page)
    },
  },

  palette: {
    async run(page, base) {
      await openLibrary(page, base)
      await waitForImages(page)
      await page.keyboard.press('ControlOrMeta+k')
      const input = page.getByRole('combobox', {
        name: 'Search actions, folders and media',
      })
      await waitForFocus(page, input)
      await input.pressSequentially('spring')
      const dialog = page.getByRole('dialog', { name: 'Command palette' })
      await dialog.getByRole('option', { name: /^Spring campaign/ }).waitFor()
      await dialog
        .getByRole('option', { name: /^press-release-spring/ })
        .waitFor()
    },
  },

  tablet: {
    options: { viewport: { width: 1180, height: 820 }, hasTouch: true },
    async run(page, base) {
      await openLibrary(page, base)
    },
  },

  phone: {
    options: { viewport: { width: 390, height: 844 }, hasTouch: true },
    width: 780,
    async run(page, base) {
      await openLibrary(page, base)
    },
  },
}

/** A screenshot with transitions finished, so nothing is caught mid-fade. */
function screenshot(page: Page): Promise<Buffer> {
  return page.screenshot({ animations: 'disabled' })
}

/** Captures one still and writes it as a JPEG scaled to `width`. */
async function captureStill(
  browser: Browser,
  base: string,
  uploads: string[],
  name: string,
  scheme: Scheme,
) {
  const still = STILLS[name]
  if (!still) throw new Error(`no still named ${name}`)
  const { context, page } = await newPage(browser, scheme, still.options)
  try {
    await still.run(page, base, uploads)
    if (still.settle !== false) {
      await waitForImages(page)
    }
    const file = scheme === 'light' ? `${name}.jpg` : `${name}-dark.jpg`
    await sharp(await screenshot(page))
      .resize({ width: still.width ?? STILL_WIDTH })
      .jpeg(JPEG)
      .toFile(join(OUT_DIR, file))
  } finally {
    await context.close()
  }
}

// ---- Demo: upload → organise → edit -------------------------------------------

/**
 * How long each frame shows, in ms (about 20 s in all): longer on the
 * frames that show a result (done, moved, saved, cropping).
 */
const DEMO_DELAYS = [1400, 1800, 1800, 2600, 1800, 2400, 1900, 2600, 1700, 2700]

/** Plays the story and returns its frames as PNGs. */
async function demoFrames(
  page: Page,
  base: string,
  uploads: string[],
): Promise<Buffer[]> {
  const frames: Buffer[] = []
  const frame = async (settle = true) => {
    if (settle) await waitForImages(page)
    frames.push(await screenshot(page))
  }
  const names = uploads.map(fileName)

  // Fast jobs and reads: the frames wait for states, not for time to pass.
  await openLibrary(page, base, 'mock-job-speed=0.3&mock-latency=20')
  await expandFolder(page, 'Products')
  await waitForImages(page)
  await parkMouse(page)

  // Photos dragged in from the desktop.
  await holdFileDrag(page, uploads)
  await frame()
  await releaseFileDrag(page)

  // Four uploading at once, then later with the first ones in.
  await pickUploads(page, uploads)
  await parkMouse(page)
  await waitForTrayRows(page, { processing: 4, queued: 4 })
  await frame(false)
  await tray(page)
    .locator('[title="Uploaded"]')
    .first()
    .waitFor({ timeout: 60_000 })
  await frame(false)

  // Done: the new tiles lead the grid.
  await tray(page)
    .getByText(`Done · ${uploads.length} uploaded`)
    .waitFor({ timeout: 90_000 })
  await frame()

  // Four of them dragged onto Products › Outdoor, then the Undo toast.
  await tray(page).getByRole('button', { name: 'Close uploads' }).click()
  const fresh = names
    .slice(0, 4)
    .map((name) => page.getByRole('gridcell', { name, exact: true }))
  await selectTiles(fresh)
  const last = fresh[3]
  if (!last) throw new Error('fewer than four uploads')
  await dragOver(page, last, folderRow(page, 'Outdoor'))
  await page.locator('[data-mm-drag-preview]').waitFor()
  await frame(false)
  await page.mouse.up()
  await toast(page, /^Moved 4 items to/).waitFor()
  await parkMouse(page)
  await frame()

  // In Outdoor, all four selected, one alt text typed for them, then saved.
  await dismissToasts(page)
  await folderRow(page, 'Outdoor').click()
  await fresh[0]?.waitFor()
  await page.keyboard.press('Escape')
  await selectTiles(fresh)
  await panel(page).getByText('Editing 4 items').waitFor()
  // The batch field's label carries a count ("Alt text · 4 images").
  const alt = panel(page).getByRole('textbox', { name: /^Alt text/ })
  await alt.click()
  await alt.pressSequentially('Landscape from the 2026 outdoor collection')
  await parkMouse(page)
  await frame()
  await page.keyboard.press('ControlOrMeta+Enter')
  await toast(page, /alt text on 4 items/).waitFor()
  await frame()

  // One opened in detail, then cropped in the editor.
  await dismissToasts(page)
  const second = fresh[1]
  if (!second) throw new Error('fewer than two uploads')
  await openDetail(page, second)
  await parkMouse(page)
  await frame()
  await openEditor(page)
  await cropFromCorners(page, { dx: -160, dy: -60 }, { dx: 100, dy: 50 })
  await parkMouse(page)
  await frame()

  return frames
}

/** Plays the demo and writes it as an animated WebP. */
async function captureDemo(
  browser: Browser,
  base: string,
  uploads: string[],
  scheme: Scheme,
) {
  const { context, page } = await newPage(browser, scheme, { scale: 1 })
  // Four at a time, so the tray shows uploads running in parallel.
  await context.addInitScript(() =>
    localStorage.setItem('wp-upload.concurrency', '4'),
  )
  try {
    const frames = await demoFrames(page, base, uploads)
    if (frames.length !== DEMO_DELAYS.length) {
      throw new Error(
        `the demo has ${frames.length} frames, not ${DEMO_DELAYS.length}`,
      )
    }
    const file = scheme === 'light' ? 'demo.webp' : 'demo-dark.webp'
    await sharp(frames, { join: { animated: true } })
      .webp({ ...WEBP, delay: DEMO_DELAYS, loop: 0 })
      .toFile(join(OUT_DIR, file))
  } finally {
    await context.close()
  }
}

// ---- Runner ----------------------------------------------------------------

interface Capture {
  label: string
  run: () => Promise<void>
}

/** The captures the command line asks for (all when it names none). */
function selectedNames(args: string[]): string[] {
  const known = [...Object.keys(STILLS), 'demo']
  const unknown = args.filter((name) => !known.includes(name))
  if (unknown.length > 0) {
    throw new Error(
      `unknown shot ${unknown.join(', ')}; choose from ${known.join(', ')}`,
    )
  }
  // The demo first: it takes longest, so it shouldn't start last.
  const names = args.length > 0 ? args : known
  return [...names].sort((a, b) => Number(b === 'demo') - Number(a === 'demo'))
}

/** Runs the captures `PARALLEL` at a time, timing each. */
async function runPool(captures: Capture[]) {
  const queue = [...captures]
  const failures: string[] = []
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const started = performance.now()
      try {
        await next.run()
        console.log(`${next.label.padEnd(20)} ${seconds(started)}`)
      } catch (error) {
        failures.push(next.label)
        console.error(`${next.label.padEnd(20)} FAILED: ${String(error)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  if (failures.length > 0) {
    throw new Error(`failed: ${failures.join(', ')}`)
  }
}

function seconds(since: number): string {
  return `${((performance.now() - since) / 1000).toFixed(1)} s`
}

/** One page load before the captures, so Vite has its dependencies ready. */
async function warmUp(browser: Browser, base: string) {
  const { context, page } = await newPage(browser, 'light', { scale: 1 })
  try {
    await openLibrary(page, base)
  } finally {
    await context.close()
  }
}

async function main() {
  const started = performance.now()
  const names = selectedNames(process.argv.slice(2))
  await mkdir(OUT_DIR, { recursive: true })
  await mkdir(join(CACHE_DIR, 'picsum'), { recursive: true })
  const [uploads, { server, url }] = await Promise.all([
    uploadPhotos(),
    startMockServer(),
  ])
  const browser = await chromium.launch()
  try {
    await warmUp(browser, url)
    const captures = names.flatMap((name) =>
      SCHEMES.map((scheme) => ({
        label: `${name} (${scheme})`,
        run: () =>
          name === 'demo'
            ? captureDemo(browser, url, uploads, scheme)
            : captureStill(browser, url, uploads, name, scheme),
      })),
    )
    await runPool(captures)
  } finally {
    await browser.close()
    await server.close()
  }
  console.log(
    `photos: ${cacheStats.fetched} fetched, ${cacheStats.cached} from the cache`,
  )
  console.log(`total ${seconds(started)}`)
}

await main()
