import type { Page, TestInfo } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'

// Plan §9 at 50k in mock mode (A1 brief §7), in the production mock build:
// `?mock-scenario=large` (50 000 items) at 1440 × 900. It scrolls the grid
// with the mouse wheel and with scrollbar-like jumps, and records every long
// task (main-thread work over 50 ms) while doing so; then it times density,
// layout, select-all and filter changes at 50k.
//
// Two runs:
// - "app": the mock's placeholder pictures are kept off the page. They are
//   SVGs, which MSW makes on the main thread and Chromium rasterises on the
//   main thread, so they measure the mock, not the app; real renditions are
//   JPEGs decoded off the main thread (`decoding=async`). The budget (no
//   long task over 50 ms while scrolling, nor on select all in the median
//   of five runs, inspector open and closed) applies to this run.
// - "with placeholders": the mock as it is, reported for the record.
//
// The numbers are attached to the report and printed as `[grid perf]` lines.
//
// Both tests are tagged @perf: the default e2e-mock run leaves them out, and
// the perf tier runs them with WPU_PERF=1 (playwright.config.ts).
//
// Enforcing: only with WPU_TIMING_BUDGETS=enforce, which the local perf tier
// sets when it runs this file alone with one worker (as the A1 handoff's
// numbers were taken):
//
//   WPU_PERF=1 WPU_TIMING_BUDGETS=enforce npx playwright test \
//     --config e2e/playwright.config.ts --project=mock --workers=1 \
//     mock/grid.perf.spec.ts
//
// Otherwise (parallel workers, whose CPU shows up here as long tasks, or the
// report-only `[perf]` CI job, D46) it fails only on a frozen UI (a long task
// over FROZEN_MS while scrolling, over PARALLEL_SWITCH_MS in the median
// select all) and reports the rest.

const LONG_TASK_MS = 50
const FROZEN_MS = 250
/** Select all and Move to… when budgets aren't enforced (D46): a frozen-UI bound. */
const PARALLEL_SWITCH_MS = 1000
const SELECT_ALL_RUNS = 5

test.use({ viewport: { width: 1440, height: 900 } })

declare global {
  interface Window {
    __gridLongTasks: number[]
  }
}

/** Records long tasks from the first script on; optionally drops pictures. */
async function instrument(page: Page, withoutPictures: boolean): Promise<void> {
  await page.addInitScript((dropPictures: boolean) => {
    window.__gridLongTasks = []
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__gridLongTasks.push(entry.duration)
      }
    }).observe({ type: 'longtask', buffered: true })
    if (!dropPictures) return
    const prototype = HTMLImageElement.prototype
    const setAttribute = prototype.setAttribute
    const src = Object.getOwnPropertyDescriptor(prototype, 'src')
    const isMock = (value: unknown) => String(value).includes('mock-media')
    prototype.setAttribute = function (name: string, value: string) {
      if (name === 'src' && isMock(value)) return
      setAttribute.call(this, name, value)
    }
    Object.defineProperty(prototype, 'src', {
      ...src,
      set(value: string) {
        if (!isMock(value)) src?.set?.call(this, value)
      },
    })
  }, withoutPictures)
}

/** Long tasks recorded while `run` runs (waits for the page to settle). */
async function longTasksDuring(
  page: Page,
  run: () => Promise<void>,
): Promise<number[]> {
  await page.evaluate(() => {
    window.__gridLongTasks = []
  })
  await run()
  await page.waitForTimeout(300)
  return page.evaluate(() => window.__gridLongTasks)
}

function overBudget(tasks: number[]): number[] {
  return tasks.filter((ms) => ms > LONG_TASK_MS)
}

/** The run with the median number of long tasks over the budget. */
function medianRun(runs: number[][]): number[] {
  const sorted = [...runs].sort(
    (a, b) => overBudget(a).length - overBudget(b).length,
  )
  return sorted[Math.floor(sorted.length / 2)] ?? []
}

function summary(tasks: number[]): string {
  const over = overBudget(tasks)
  return `${over.length} over ${LONG_TASK_MS} ms (max ${Math.round(Math.max(0, ...tasks))} ms)`
}

async function openLarge(page: Page): Promise<void> {
  await page.goto('./?mock-scenario=large')
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 60_000,
  })
  await expect(
    page.getByRole('group', { name: 'Filters' }).getByRole('radio', {
      name: /^All/,
    }),
  ).toBeVisible({ timeout: 30_000 })
  // Let start-up work (the 50k fake, the first hydration) finish.
  await page.waitForTimeout(1500)
}

/** 120 wheel steps of a screen each, then 40 jumps across the grid. */
async function scrollThrough(page: Page): Promise<void> {
  const grid = page.locator('[data-mm-grid-scroll]')
  const box = await grid.boundingBox()
  await page.mouse.move(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  )
  for (let step = 0; step < 120; step++) {
    await page.mouse.wheel(0, 700)
    await page.waitForTimeout(16)
  }
  for (let jump = 0; jump < 40; jump++) {
    await grid.evaluate(
      (element, fraction) => {
        element.scrollTop = fraction * element.scrollHeight
      },
      ((jump * 7919) % 100) / 100,
    )
    await page.waitForTimeout(50)
  }
}

async function report(testInfo: TestInfo, line: string): Promise<void> {
  console.log(`[grid perf] ${line}`)
  testInfo.annotations.push({ type: 'grid perf', description: line })
}

test.describe('the grid at 50k (plan §9)', { tag: '@perf' }, () => {
  test.setTimeout(180_000)

  test('app: no long task while scrolling; switches stay responsive', async ({
    page,
  }, testInfo) => {
    await instrument(page, true)
    await openLarge(page)
    // Best of three passes: other suites run in parallel workers, and CPU
    // they take shows up here as extra long tasks, never as fewer.
    const passes: number[][] = []
    for (let pass = 0; pass < 3; pass++) {
      passes.push(await longTasksDuring(page, () => scrollThrough(page)))
      if (overBudget(passes[pass] as number[]).length === 0) break
    }
    const scrolling = passes.reduce((best, next) =>
      overBudget(next).length < overBudget(best).length ? next : best,
    )
    await report(
      testInfo,
      `app, scrolling (best of ${passes.length}): long tasks ${summary(scrolling)}; all passes: ${passes.map(summary).join(' / ')}`,
    )

    // Switches at 50k, from a focused tile.
    await page.getByRole('gridcell').nth(3).click()
    const switches: string[] = []
    const timeSwitch = async (name: string, act: () => Promise<void>) => {
      const tasks = await longTasksDuring(page, act)
      switches.push(`${name} ${summary(tasks)}`)
    }
    await timeSwitch('density +', () => page.keyboard.press('+'))
    await timeSwitch('layout', () => page.keyboard.press('l'))
    await timeSwitch('select all', () => page.keyboard.press('ControlOrMeta+a'))
    await timeSwitch('Esc', () => page.keyboard.press('Escape'))
    await timeSwitch('type chip', () =>
      page
        .getByRole('group', { name: 'Filters' })
        .getByRole('radio', { name: /^Images/ })
        .click(),
    )
    await report(testInfo, `app, switches: ${switches.join('; ')}`)

    // Select all, with the inspector open (its batch panel) and closed: five
    // runs each, Esc between. The median run is enforced, so a GC pause in
    // one run doesn't fail it; a regression in most runs (M4: 3 long tasks
    // up to 109 ms on every select-all) does.
    await page
      .getByRole('group', { name: 'Filters' })
      .getByRole('radio', { name: /^All/ })
      .click()
    await page.getByRole('gridcell').nth(3).click()
    await expect(page.getByTestId('inspector-panel')).toBeVisible()
    const selectAll: Record<string, number[][]> = {}
    for (const inspector of ['open', 'closed']) {
      if (inspector === 'closed') {
        await page.keyboard.press('i')
        await expect(page.getByTestId('inspector-panel')).toBeHidden()
      }
      const runs: number[][] = []
      for (let run = 0; run < SELECT_ALL_RUNS; run++) {
        runs.push(
          await longTasksDuring(page, () =>
            page.keyboard.press('ControlOrMeta+a'),
          ),
        )
        await page.keyboard.press('Escape')
        await page.waitForTimeout(300)
      }
      selectAll[inspector] = runs
      await report(
        testInfo,
        `app, select all (inspector ${inspector}): ${runs.map(summary).join(' / ')}`,
      )
    }

    // Move to… (M) with all 50k selected: its "From" reads the cache for
    // the targets, so it must not walk them all.
    const moveRuns: number[][] = []
    const moveDialog = page.getByRole('dialog', { name: /^Move / })
    for (let run = 0; run < SELECT_ALL_RUNS; run++) {
      await page.keyboard.press('ControlOrMeta+a')
      await page.waitForTimeout(300)
      moveRuns.push(
        await longTasksDuring(page, async () => {
          await page.keyboard.press('m')
          await expect(moveDialog).toBeVisible()
        }),
      )
      await page.keyboard.press('Escape')
      await expect(moveDialog).toBeHidden()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
    }
    await report(
      testInfo,
      `app, select all then M: ${moveRuns.map(summary).join(' / ')}`,
    )

    const enforced = process.env.WPU_TIMING_BUDGETS === 'enforce'
    await report(
      testInfo,
      enforced
        ? 'budgets enforced'
        : 'budgets reported only (the "over 50 ms" counts); a frozen UI fails',
    )
    const limit = enforced ? LONG_TASK_MS : FROZEN_MS
    expect(
      scrolling.filter((ms) => ms > limit),
      `long tasks over ${limit} ms while scrolling`,
    ).toEqual([])
    // Unenforced (a parallel run, where a mount competes with every other
    // worker for the CPU, or CI, D46): the median run gets a frozen-UI bound.
    const switchLimit = enforced ? LONG_TASK_MS : PARALLEL_SWITCH_MS
    for (const [name, runs] of [
      ...Object.entries(selectAll).map(
        ([inspector, runs]) =>
          [`select all (inspector ${inspector})`, runs] as const,
      ),
      ['select all then M', moveRuns] as const,
    ]) {
      expect(
        medianRun(runs).filter((ms) => ms > switchLimit),
        `long tasks over ${switchLimit} ms on ${name}, median of ${runs.length} runs`,
      ).toEqual([])
    }
  })

  test('with the mock’s placeholder pictures (for the record)', async ({
    page,
  }, testInfo) => {
    await instrument(page, false)
    await openLarge(page)
    const scrolling = await longTasksDuring(page, () => scrollThrough(page))
    await report(
      testInfo,
      `with placeholders, scrolling: long tasks ${summary(scrolling)}`,
    )
  })
})
