import type { CDPSession, Locator, Page, TestInfo } from '@playwright/test'
import { animationsFinished } from './animations.ts'
import { expectNoAxeViolationsInBothSchemes } from './axe.ts'
import { expect, test } from './fixtures.ts'

// Responsive layouts end to end in the mock project: the toolbar and panels
// at the target iPad sizes (834×1194 and 1194×834), a small and a large
// desktop, and a phone (390×844), with axe in both colour schemes on every
// screen: the drawer, the inspector sheet (open,
// tabs, drag to close), the More menu, the collapsed search, detail full
// screen with swipe, and toasts. Rotating keeps the focused tile in view.
// Pure client layout, so there is no live copy.

export type ResponsiveOptions = {
  // Elements axe should skip (the mock's dev scenario switcher).
  axeExclude?: string[]
}

const LIBRARY = './'

function app(page: Page): Locator {
  return page.locator('[data-mm-app]')
}

function toolbar(page: Page): Locator {
  return page.locator('[data-mm-app] > header')
}

function inspector(page: Page): Locator {
  return page.locator('aside[aria-label="Inspector"]')
}

function tiles(page: Page): Locator {
  return page.getByRole('gridcell')
}

function detailOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Detail' })
}

async function openLibrary(page: Page, query = ''): Promise<void> {
  await page.goto(`${LIBRARY}?${query.replace(/^&/, '')}`)
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  // A tile is labelled "Loading" until its chunk has hydrated.
  await expect(tiles(page).nth(2)).not.toHaveAttribute('aria-label', 'Loading')
}

async function axeBoth(
  page: Page,
  testInfo: TestInfo,
  options: ResponsiveOptions,
): Promise<void> {
  await expectNoAxeViolationsInBothSchemes(page, testInfo, {
    exclude: options.axeExclude,
  })
}

/** The document never scrolls (core/ui/pageOverscroll.ts). */
async function expectNoPageScroll(page: Page): Promise<void> {
  const [scrollHeight, innerHeight, scrolled] = await page.evaluate(() => {
    window.scrollTo(0, 500)
    const result: [number, number, number] = [
      document.documentElement.scrollHeight,
      window.innerHeight,
      window.scrollY,
    ]
    window.scrollTo(0, 0)
    return result
  })
  expect(scrollHeight).toBeLessThanOrEqual(innerHeight)
  expect(scrolled).toBe(0)
}

async function openDetailOnSecond(page: Page): Promise<Locator> {
  await tiles(page).nth(1).click()
  await page.keyboard.press('Enter')
  const detail = detailOf(page)
  await expect(detail).toBeVisible()
  await expect(detail.locator('[data-mm-stage-media]')).toBeVisible()
  return detail
}

/** A real one-finger swipe through the DevTools protocol (Chromium). */
async function swipe(
  cdp: CDPSession,
  from: { x: number; y: number },
  dx: number,
): Promise<void> {
  const steps = 8
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: from.x, y: from.y }],
  })
  for (let step = 1; step <= steps; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + (dx * step) / steps, y: from.y }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  })
}

/** Where the focused tile is against the grid's viewport. */
/** Tiles in the grid's frame still waiting for their data. */
async function loadingTilesInView(page: Page): Promise<number> {
  return page.evaluate(() => {
    const scroller = document.querySelector('[data-mm-grid-scroll]')
    if (!scroller) return 0
    const frame = scroller.getBoundingClientRect()
    const loading = scroller.querySelectorAll(
      '[role="gridcell"][aria-label="Loading"]',
    )
    return [...loading].filter((tile) => {
      const box = tile.getBoundingClientRect()
      return box.bottom > frame.top && box.top < frame.bottom
    }).length
  })
}

async function focusedTileInView(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const tile = document.activeElement
    const scroller = document.querySelector('[data-mm-grid-scroll]')
    if (!(tile instanceof HTMLElement) || !tile.dataset.mmTile || !scroller) {
      return false
    }
    const box = tile.getBoundingClientRect()
    const frame = scroller.getBoundingClientRect()
    return box.bottom > frame.top && box.top < frame.bottom
  })
}

export function defineResponsiveTests(options: ResponsiveOptions): void {
  test.describe('responsive layouts', () => {
    test.describe('1280×800', () => {
      test.use({ viewport: { width: 1280, height: 800 } })

      test('the full toolbar and both panels', async ({ page }, testInfo) => {
        await openLibrary(page)
        await expect(app(page)).toHaveAttribute('data-viewport', 'wide')
        await expect(
          toolbar(page).getByRole('heading', { name: 'Media', level: 1 }),
        ).toBeVisible()
        await expect(
          page.getByRole('searchbox', { name: 'Search media' }),
        ).toBeVisible()
        await expect(
          page.getByRole('slider', { name: 'Thumbnail size' }),
        ).toBeVisible()
        await expect(page.getByRole('button', { name: 'More' })).toHaveCount(0)
        await expectNoPageScroll(page)
        await axeBoth(page, testInfo, options)
      })
    })

    test.describe('1024×768', () => {
      test.use({ viewport: { width: 1024, height: 768 } })

      test('the inspector starts collapsed; the folder column stays', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        await expect(app(page)).toHaveAttribute('data-viewport', 'medium')
        await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
        await expect(
          page.getByRole('complementary', { name: 'Folders' }),
        ).toBeVisible()
        await expect(
          page.getByRole('searchbox', { name: 'Search media' }),
        ).toBeVisible()
        await expectNoPageScroll(page)
        await axeBoth(page, testInfo, options)
      })
    })

    test.describe('1194×834 (iPad landscape)', () => {
      test.use({ viewport: { width: 1194, height: 834 } })

      test('the desktop layout, inspector collapsed; detail keeps its arrows and zoom', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        await expect(app(page)).toHaveAttribute('data-viewport', 'medium')
        await expect(
          page.getByRole('slider', { name: 'Thumbnail size' }),
        ).toBeVisible()
        await axeBoth(page, testInfo, options)
        const detail = await openDetailOnSecond(page)
        await expect(
          detail.getByRole('button', { name: /^Zoom/ }),
        ).toBeVisible()
        await expect(detail.getByRole('button', { name: 'Info' })).toHaveCount(
          0,
        )
        await expectNoPageScroll(page)
      })
    })

    test.describe('834×1194 (iPad portrait)', () => {
      test.use({ viewport: { width: 834, height: 1194 } })

      test('collapsed search, the folder drawer and the inspector sheet', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        await expect(app(page)).toHaveAttribute('data-viewport', 'narrow')
        // The wordmark stays only as the page's screen-reader-only heading.
        const wordmark = await toolbar(page)
          .getByRole('heading', { name: 'Media', level: 1 })
          .boundingBox()
        expect(wordmark?.width ?? 0).toBeLessThanOrEqual(1)
        await expect(
          page.getByRole('slider', { name: 'Thumbnail size' }),
        ).toBeHidden()
        await expectNoPageScroll(page)
        await axeBoth(page, testInfo, options)

        // Search: a button that expands the box over the toolbar.
        const toggle = page.getByRole('button', { name: 'Search', exact: true })
        const input = page.getByRole('searchbox', { name: 'Search media' })
        await expect(input).toBeHidden()
        await toggle.click()
        await expect(input).toBeFocused()
        const [bar, box] = await Promise.all([
          toolbar(page).boundingBox(),
          input.boundingBox(),
        ])
        expect(box?.width ?? 0).toBeGreaterThan((bar?.width ?? 0) * 0.7)
        await axeBoth(page, testInfo, options)
        await page.getByRole('button', { name: 'Close search' }).click()
        await expect(input).toBeHidden()
        await expect(toggle).toBeFocused()

        // The folder drawer over a scrim; the scrim closes it and focus
        // goes back to the toolbar button.
        const folders = page.getByRole('button', {
          name: 'Folders',
          exact: true,
        })
        if ((await folders.count()) > 0) {
          await folders.click()
          await expect(app(page)).toHaveAttribute('data-folders', 'open')
          await axeBoth(page, testInfo, options)
          await page.mouse.click(800, 600)
          await expect(app(page)).toHaveAttribute('data-folders', 'closed')
          await expect(folders).toBeFocused()
        }

        // The inspector sheet: the grid isn't re-laid out under it.
        const before = await tiles(page).first().boundingBox()
        await page.getByRole('button', { name: 'Inspector' }).click()
        await expect(app(page)).toHaveAttribute('data-inspector', 'open')
        await expect(inspector(page)).toBeVisible()
        expect(await tiles(page).first().boundingBox()).toEqual(before)
        await axeBoth(page, testInfo, options)
        await page.keyboard.press('Escape')
        await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
      })

      test('detail’s Info button opens the sheet over detail', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        const detail = await openDetailOnSecond(page)
        await detail.getByRole('button', { name: 'Info' }).click()
        await expect(app(page)).toHaveAttribute('data-inspector', 'open')
        await axeBoth(page, testInfo, options)
        await page.keyboard.press('Escape')
        await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
        await expect(detail).toBeVisible()
      })

      test('rotating keeps the focused tile in view (long tasks reported)', async ({
        page,
      }) => {
        await openLibrary(page)
        await tiles(page).nth(1).click()
        for (let step = 0; step < 12; step += 1) {
          await page.keyboard.press('ArrowDown')
        }
        await expect.poll(() => focusedTileInView(page)).toBe(true)
        // Loading is done before measuring.
        await expect.poll(() => loadingTilesInView(page)).toBe(0)
        await animationsFinished(page)
        await page.evaluate(() => {
          const durations: number[] = []
          Reflect.set(window, '__responsiveLongTasks', durations)
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              durations.push(Math.round(entry.duration))
            }
          }).observe({ type: 'longtask' })
        })
        for (const [width, height, viewport] of [
          [1194, 834, 'medium'],
          [834, 1194, 'narrow'],
        ] as const) {
          await page.setViewportSize({ width, height })
          await expect(app(page)).toHaveAttribute('data-viewport', viewport)
          await expect.poll(() => focusedTileInView(page)).toBe(true)
          await animationsFinished(page)
          expect(await focusedTileInView(page)).toBe(true)
        }
        const longTasks = await page.evaluate(
          () => Reflect.get(window, '__responsiveLongTasks') as number[],
        )
        // Reported, not enforced: the shared runner's load decides it (as
        // grid.perf.spec.ts). Idle, rotation makes none at 50k items.
        test.info().annotations.push({
          type: 'long tasks over 50 ms (report only)',
          description: JSON.stringify(longTasks.filter((ms) => ms > 50)),
        })
      })
    })

    test.describe('390×844 (phone)', () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

      test('one-row toolbar and the More menu', async ({ page }, testInfo) => {
        await openLibrary(page)
        await expect(app(page)).toHaveAttribute('data-viewport', 'phone')
        // One row: nothing spills past the toolbar's end.
        expect(
          await toolbar(page).evaluate(
            (element) => element.scrollWidth <= element.clientWidth,
          ),
        ).toBe(true)
        const moreBox = await page
          .getByRole('button', { name: 'More' })
          .boundingBox()
        expect((moreBox?.x ?? 999) + (moreBox?.width ?? 0)).toBeLessThanOrEqual(
          390,
        )
        await expect(
          page.getByRole('button', { name: 'Inspector' }),
        ).toHaveCount(0)
        await expect(page.locator('[data-mm-summary]')).toBeHidden()
        await expect(inspector(page)).toBeHidden()
        await expectNoPageScroll(page)
        await axeBoth(page, testInfo, options)

        const more = page.getByRole('button', { name: 'More' })
        await more.click()
        const menu = page.getByRole('menu')
        await expect(
          menu.getByRole('menuitem', { name: 'Newest' }),
        ).toHaveAttribute('aria-current', 'true')
        await axeBoth(page, testInfo, options)
        const length = await page.evaluate(() => history.length)
        await menu.getByRole('menuitem', { name: 'Oldest' }).click()
        await expect
          .poll(() => new URL(page.url()).searchParams.get('sort'))
          .toBe('date-asc')
        expect(await page.evaluate(() => history.length)).toBe(length)
        await expect(more).toBeFocused()

        // Esc closes it and gives focus back.
        await more.click()
        await expect(menu.getByRole('menuitem').first()).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(menu).toBeHidden()
        await expect(more).toBeFocused()
      })

      test('the inspector bottom sheet: tabs, drag to close', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        await tiles(page).nth(1).click()
        await page.getByRole('button', { name: 'More' }).click()
        await page.getByRole('menuitem', { name: 'Show info' }).click()
        const sheet = inspector(page)
        await expect(sheet).toBeVisible()
        // 72 dvh, at the bottom, once it has slid up.
        await expect
          .poll(async () => (await sheet.boundingBox())?.y ?? 0)
          .toBeLessThan(844 * 0.28 + 2)
        const sheetBox = await sheet.boundingBox()
        expect(Math.abs((sheetBox?.height ?? 0) - 844 * 0.72)).toBeLessThan(2)
        const tabs = sheet.getByRole('navigation', { name: 'Inspector panels' })
        await tabs.getByRole('button', { name: /^Usage/ }).click()
        await expect(
          tabs.getByRole('button', { name: /^Usage/ }),
        ).toHaveAttribute('aria-pressed', 'true')
        await axeBoth(page, testInfo, options)
        await tabs.getByRole('button', { name: /^Info/ }).click()

        // A short drag snaps back; a long one closes.
        const handle = sheet.getByRole('button', { name: 'Hide info' })
        const box = await handle.boundingBox()
        if (!box) throw new Error('no handle')
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x, y + 30, { steps: 10 })
        await page.mouse.up()
        await expect(app(page)).toHaveAttribute('data-inspector', 'open')
        // Back up (150 ms) before the next press.
        await expect
          .poll(() => sheet.evaluate((element) => element.style.transform))
          .toBe('')
        await animationsFinished(page)
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x, y + 400, { steps: 10 })
        await page.mouse.up()
        await expect(app(page)).toHaveAttribute('data-inspector', 'closed')
        await expectNoPageScroll(page)
      })

      test('detail is full screen, swipes, opens the sheet, and toasts span the width', async ({
        page,
      }, testInfo) => {
        await openLibrary(page)
        const detail = await openDetailOnSecond(page)
        const box = await detail.boundingBox()
        expect(box).toEqual({ x: 0, y: 0, width: 390, height: 844 })
        await expect(detail.getByRole('button', { name: /^Zoom/ })).toBeHidden()
        await axeBoth(page, testInfo, options)

        // Swipe left: the next item.
        const before = new URL(page.url()).searchParams.get('item')
        const cdp = await page.context().newCDPSession(page)
        await swipe(cdp, { x: 300, y: 420 }, -200)
        await expect
          .poll(() => new URL(page.url()).searchParams.get('item'))
          .not.toBe(before)

        // Info opens the sheet over detail.
        await detail.getByRole('button', { name: 'Info' }).click()
        await expect(inspector(page)).toBeVisible()
        await axeBoth(page, testInfo, options)
        await page.keyboard.press('Escape')
        await expect(app(page)).toHaveAttribute('data-inspector', 'closed')

        // A toast spans the width.
        await detail.getByRole('button', { name: 'More actions' }).click()
        await page.getByRole('menuitem', { name: 'Copy URL' }).click()
        const toast = page.locator('.mantine-Notification-root').first()
        await expect(toast).toBeVisible()
        const toastBox = await toast.boundingBox()
        expect(toastBox?.width ?? 0).toBeGreaterThanOrEqual(390 - 2 * 16 - 1)
        await axeBoth(page, testInfo, options)
        await expectNoPageScroll(page)
      })
    })
  })
}
