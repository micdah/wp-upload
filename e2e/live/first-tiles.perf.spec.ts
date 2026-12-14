import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import { stackEnv } from '../support/env.ts'
import { expect, test } from '../support/fixtures.ts'

// How long the library takes to show its first picture: from navigation
// start to the first frame after a tile's image has loaded, with the
// production image under /wp-upload/ behind the test proxy, on the `large`
// seed (50 000 items), logged in. Cold: a new browser context each run (an
// empty HTTP cache); warm: reloads in one context. The median and p95 of each
// are printed as `[first tiles]` lines, with the network shape behind them:
// the requests made before the first tile, the protocol they used and when
// each stage ended. For the record, cold loads also run with every response
// held back by REMOTE_LATENCY_MS (Chromium's network emulation), which shows
// what the number of files costs over a remote HTTP/1.1 connection.
//
// The perf tier runs it alone on the large seed (WPU_PERF=1, tagged @perf).
// The budget (p95 at most 1.5 s, cold and warm) is enforced only with
// WPU_TIMING_BUDGETS=enforce, which the local tier sets; elsewhere it only
// fails on a load that never shows a tile. Enforced too: the app asks for its
// data at most START_GAP_MS after its scripts have arrived (median), which a
// lazy root broke once by holding the app back for 300 ms.

const BUDGET_MS = 1500
const START_GAP_MS = 150
const RUNS = 7
const REMOTE_LATENCY_MS = 50
const VIEWPORT = { width: 1440, height: 900 }

declare global {
  interface Window {
    __firstTileAt: number | null
  }
}

type Sample = { ms: number; shape: NetworkShape }

type NetworkShape = {
  requests: number
  byKind: Record<string, number>
  protocols: string[]
  transferBytes: number
  /** Scripts and stylesheets requested before the first API call. */
  bootFiles: number
  bootFilesEndMs: number | null
  firstApiStartMs: number | null
  apiEndMs: number | null
  lastScriptEndMs: number | null
  firstImageStartMs: number | null
}

/** Notes when the first tile's picture has loaded and a frame has passed. */
async function watchFirstTile(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    window.__firstTileAt = null
    document.addEventListener(
      'load',
      (event) => {
        const target = event.target
        if (
          window.__firstTileAt !== null ||
          !(target instanceof HTMLImageElement) ||
          !target.closest('[role="gridcell"]')
        ) {
          return
        }
        // The next frame paints the picture; the one after starts after it.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            window.__firstTileAt ??= performance.now()
          }),
        )
      },
      true,
    )
  })
}

function kindOf(entry: { name: string; initiatorType: string }): string {
  const url = new URL(entry.name)
  if (url.pathname.includes('/api/')) return 'api'
  if (entry.initiatorType === 'img') return 'image'
  if (/\.css$/.test(url.pathname)) return 'css'
  if (/\.js$/.test(url.pathname)) return 'js'
  if (/\.woff2?$/.test(url.pathname)) return 'font'
  return entry.initiatorType
}

async function loadOnce(page: Page): Promise<Sample> {
  await page.goto('./')
  await page.waitForFunction(() => window.__firstTileAt !== null, null, {
    timeout: 30_000,
  })
  const { firstTileAt, entries, navigationProtocol } = await page.evaluate(
    () => ({
      firstTileAt: window.__firstTileAt as number,
      entries: performance.getEntriesByType('resource').map((entry) => {
        const resource = entry as PerformanceResourceTiming
        return {
          name: resource.name,
          initiatorType: resource.initiatorType,
          startTime: resource.startTime,
          responseEnd: resource.responseEnd,
          protocol: resource.nextHopProtocol,
          transferSize: resource.transferSize,
        }
      }),
      navigationProtocol: (
        performance.getEntriesByType(
          'navigation',
        )[0] as PerformanceNavigationTiming
      ).nextHopProtocol,
    }),
  )
  const before = entries.filter((entry) => entry.startTime < firstTileAt)
  const byKind: Record<string, number> = {}
  for (const entry of before) {
    const kind = kindOf(entry)
    byKind[kind] = (byKind[kind] ?? 0) + 1
  }
  const latest = (entries: typeof before) =>
    entries.length
      ? Math.round(Math.max(...entries.map((entry) => entry.responseEnd)))
      : null
  const earliest = (entries: typeof before) =>
    entries.length
      ? Math.round(Math.min(...entries.map((entry) => entry.startTime)))
      : null
  const api = before.filter((entry) => kindOf(entry) === 'api')
  const firstApiStart = earliest(api) ?? firstTileAt
  const boot = before.filter(
    (entry) =>
      ['js', 'css'].includes(kindOf(entry)) && entry.startTime < firstApiStart,
  )
  return {
    ms: Math.round(firstTileAt),
    shape: {
      requests: before.length,
      byKind,
      protocols: [
        ...new Set([navigationProtocol, ...before.map((e) => e.protocol)]),
      ].filter(Boolean),
      transferBytes: before.reduce((sum, entry) => sum + entry.transferSize, 0),
      bootFiles: boot.length,
      bootFilesEndMs: latest(boot),
      firstApiStartMs: earliest(api),
      apiEndMs: latest(api),
      lastScriptEndMs: latest(before.filter((e) => kindOf(e) === 'js')),
      firstImageStartMs: earliest(
        before.filter((entry) => entry.initiatorType === 'img'),
      ),
    },
  }
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.ceil(fraction * sorted.length) - 1
  return sorted[Math.min(sorted.length - 1, Math.max(0, index))] as number
}

/** The p95 and the median wait between the boot scripts and the first API call. */
async function report(
  testInfo: TestInfo,
  name: string,
  samples: Sample[],
): Promise<{ p95: number; startGap: number }> {
  const times = samples.map((sample) => sample.ms)
  const median = percentile(times, 0.5)
  const p95 = percentile(times, 0.95)
  const startGap = percentile(
    samples.map(
      ({ shape }) => (shape.firstApiStartMs ?? 0) - (shape.bootFilesEndMs ?? 0),
    ),
    0.5,
  )
  const shape = samples[samples.length - 1]?.shape
  const lines = [
    `${name}: median ${median} ms, p95 ${p95} ms (budget ${BUDGET_MS} ms) over ${times.length} runs: ${times.join(', ')} ms; first API call ${startGap} ms after the boot scripts (median)`,
    `${name}, network before the first tile (last run): ${shape?.requests} requests ${JSON.stringify(shape?.byKind)}, ${shape?.transferBytes} bytes transferred, protocols ${shape?.protocols.join('/')}; ${shape?.bootFiles} scripts and stylesheets before the first API call, loaded by ${shape?.bootFilesEndMs} ms; first API call at ${shape?.firstApiStartMs} ms, API done at ${shape?.apiEndMs} ms, last script at ${shape?.lastScriptEndMs} ms, first picture requested at ${shape?.firstImageStartMs} ms`,
  ]
  for (const line of lines) {
    console.log(`[first tiles] ${line}`)
    testInfo.annotations.push({ type: 'first tiles', description: line })
  }
  return { p95, startGap }
}

/** Holds back every response by `latency` ms, as a remote connection would. */
async function emulateLatency(page: Page, latency: number): Promise<void> {
  const session = await page.context().newCDPSession(page)
  await session.send('Network.enable')
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
}

/**
 * Runs `measure` in a new logged-in context, closed afterwards whatever
 * happens. Console errors and page errors of its pages go to `errors` (the
 * shared guard only watches the test's own page).
 */
async function inLoggedInContext<T>(
  browser: import('@playwright/test').Browser,
  baseURL: string,
  errors: string[],
  measure: (context: BrowserContext) => Promise<T>,
): Promise<T> {
  const context = await browser.newContext({ baseURL, viewport: VIEWPORT })
  try {
    context.on('page', (page) => {
      page.on('pageerror', (error) => errors.push(String(error)))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
    })
    await watchFirstTile(context)
    const { loginUser, loginPassword } = stackEnv()
    const response = await context.request.post('session', {
      data: { username: loginUser, password: loginPassword },
    })
    expect(response.status(), 'log in through POST session').toBe(200)
    return await measure(context)
  } finally {
    await context.close()
  }
}

test.describe('first tiles at 50k', { tag: '@perf' }, () => {
  test.setTimeout(300_000)

  test('show within the budget, with a cold and a warm cache', async ({
    browser,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL as string

    const errors: string[] = []
    const cold: Sample[] = []
    for (let run = 0; run < RUNS; run++) {
      cold.push(
        await inLoggedInContext(browser, baseURL, errors, async (context) =>
          loadOnce(await context.newPage()),
        ),
      )
    }

    const warm = await inLoggedInContext(
      browser,
      baseURL,
      errors,
      async (context) => {
        const page = await context.newPage()
        await loadOnce(page)
        const samples: Sample[] = []
        for (let run = 0; run < RUNS; run++) {
          samples.push(await loadOnce(page))
        }
        return samples
      },
    )

    const remote: Sample[] = []
    for (let run = 0; run < RUNS; run++) {
      remote.push(
        await inLoggedInContext(browser, baseURL, errors, async (context) => {
          const page = await context.newPage()
          await emulateLatency(page, REMOTE_LATENCY_MS)
          return loadOnce(page)
        }),
      )
    }
    expect(errors, 'console or page errors during the loads').toEqual([])

    const coldResult = await report(testInfo, 'cold cache', cold)
    const warmResult = await report(testInfo, 'warm cache', warm)
    await report(
      testInfo,
      `cold cache, ${REMOTE_LATENCY_MS} ms per response (not budgeted)`,
      remote,
    )
    if (process.env.WPU_TIMING_BUDGETS === 'enforce') {
      for (const [cache, result] of [
        ['cold', coldResult],
        ['warm', warmResult],
      ] as const) {
        expect(
          result.p95,
          `first tiles, ${cache} cache, p95`,
        ).toBeLessThanOrEqual(BUDGET_MS)
        expect(
          result.startGap,
          `first API call after the boot scripts, ${cache} cache, median`,
        ).toBeLessThanOrEqual(START_GAP_MS)
      }
    }
  })
})
