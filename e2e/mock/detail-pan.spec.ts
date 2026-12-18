import type { Locator, Page } from '@playwright/test'
import { animationsFinished } from '../support/animations.ts'
import { expect, test } from '../support/fixtures.ts'
import { appSettled, openLibrary } from '../support/settled.ts'

// Panning a zoomed picture with a two-finger scroll, which must stay smooth
// on an iPad. A burst of real wheel input over the stage at 100 %:
// the browser scrolls the stage itself, so no main-thread work per event.
// The numbers (frames, gaps, long tasks, DOM writes) are kept as a test
// annotation so runs can be compared.

function detailOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Detail' })
}

interface PanMetrics {
  wheels: number
  cancelled: number
  mutations: number
  pictureSwaps: number
  longTasks: number
  frames: number
  worstGapMs: number
  scrollTop: number
  maxScrollTop: number
}

test('a burst of 120 wheel events pans a zoomed picture smoothly, clamped at the edge', async ({
  page,
}, testInfo) => {
  await openLibrary(page, 'type=image')
  await page.getByRole('gridcell').first().dblclick()
  const stage = page.locator('[data-mm-stage]')
  await expect(detailOf(page).locator('[data-mm-stage-media]')).toBeVisible()
  await page.keyboard.press('z')
  await expect(stage).toHaveAttribute('data-zoomed', '')
  await expect
    .poll(() =>
      stage.evaluate(
        (element) => element.scrollHeight - element.clientHeight > 600,
      ),
    )
    .toBe(true)
  // Nothing left from opening and zooming to land during the burst.
  await animationsFinished(page)
  await appSettled(page)
  // Start at the top, so 120 × 10 px runs past the bottom edge only if the
  // picture is short: the clamp is checked either way.
  await stage.evaluate((element) => {
    element.scrollTop = 0
  })

  await page.evaluate(() => {
    const stageElement = document.querySelector('[data-mm-stage]') as Element
    const metrics = {
      wheels: 0,
      cancelled: 0,
      mutations: 0,
      pictureSwaps: 0,
      longTasks: 0,
      frames: [] as number[],
      running: true,
    }
    Reflect.set(window, '__pan', metrics)
    window.addEventListener('wheel', (event) => {
      metrics.wheels += 1
      // Read after the stage's own listener ran.
      setTimeout(() => {
        if (event.defaultPrevented) metrics.cancelled += 1
      }, 0)
    })
    new MutationObserver((records) => {
      for (const record of records) {
        // The swap to a sharper picture loads in its own time.
        const swap =
          record.attributeName === 'src' &&
          (record.target as Element).matches('[data-mm-stage-media]')
        if (swap) {
          metrics.pictureSwaps += 1
        } else {
          metrics.mutations += 1
        }
      }
    }).observe(stageElement, {
      attributes: true,
      childList: true,
      subtree: true,
    })
    try {
      new PerformanceObserver((list) => {
        metrics.longTasks += list.getEntries().length
      }).observe({ type: 'longtask' })
    } catch {
      // No long task timing here.
    }
    const frame = (time: number) => {
      metrics.frames.push(time)
      if (metrics.running) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })

  const box = await stage.boundingBox()
  await page.mouse.move(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  )
  for (let event = 0; event < 120; event += 1) {
    await page.mouse.wheel(0, 10)
  }
  const expected = await stage.evaluate((element) =>
    Math.min(1200, element.scrollHeight - element.clientHeight),
  )
  await expect
    .poll(() => stage.evaluate((element) => Math.round(element.scrollTop)), {
      timeout: 5000,
    })
    .toBe(Math.round(expected))

  const metrics = (await page.evaluate(() => {
    const raw = Reflect.get(window, '__pan') as {
      wheels: number
      cancelled: number
      mutations: number
      pictureSwaps: number
      longTasks: number
      frames: number[]
      running: boolean
    }
    raw.running = false
    const gaps = raw.frames.slice(1).map((time, index) => {
      const before = raw.frames[index] as number
      return time - before
    })
    const stageElement = document.querySelector(
      '[data-mm-stage]',
    ) as HTMLElement
    return {
      wheels: raw.wheels,
      cancelled: raw.cancelled,
      mutations: raw.mutations,
      pictureSwaps: raw.pictureSwaps,
      longTasks: raw.longTasks,
      frames: raw.frames.length,
      worstGapMs: Math.round(Math.max(0, ...gaps)),
      scrollTop: Math.round(stageElement.scrollTop),
      maxScrollTop: stageElement.scrollHeight - stageElement.clientHeight,
    }
  })) as PanMetrics
  testInfo.annotations.push({
    type: 'pan metrics',
    description: JSON.stringify(metrics),
  })

  expect(metrics.wheels).toBe(120)
  // The browser's own scroll: nothing cancelled, nothing re-rendered.
  expect(metrics.cancelled).toBe(0)
  expect(metrics.mutations).toBe(0)
  // At most the one upgrade to the sharper picture, never one per event.
  expect(metrics.pictureSwaps).toBeLessThanOrEqual(1)
  // Long tasks are the whole page's (and the machine's): only reported.
  // A real guard: the document itself has nothing to scroll.
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight >
        document.documentElement.clientHeight,
    ),
  ).toBe(false)
})
