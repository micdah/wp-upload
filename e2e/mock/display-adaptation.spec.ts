import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { walkTabOrder } from '../support/focus.ts'

// The WCAG 2.2 AA checks axe can't make, in a real browser: reflow at
// 320 CSS px and the page at 200 % zoom (1.4.10, 1.4.4), text spacing
// (1.4.12), target size (2.5.8), reduced motion, and forced colours.

function grid(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' })
}

async function openLibrary(page: Page, query = ''): Promise<void> {
  await page.goto(`./${query}`)
  await expect(grid(page).getByRole('gridcell').first()).not.toHaveAttribute(
    'aria-label',
    'Loading',
    { timeout: 20_000 },
  )
}

/** The page itself never scrolls, in either direction. */
async function expectNoPageScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement as HTMLElement
    return {
      x: root.scrollWidth - window.innerWidth,
      y: root.scrollHeight - window.innerHeight,
    }
  })
  expect(overflow).toEqual({ x: expect.any(Number), y: expect.any(Number) })
  expect(overflow.x, 'horizontal page overflow').toBeLessThanOrEqual(0)
  expect(overflow.y, 'vertical page overflow').toBeLessThanOrEqual(0)
}

test.describe('reflow at 320 CSS px (1.4.10)', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true })

  test('the library: every control reachable and in view, no page scroll', async ({
    page,
  }) => {
    await openLibrary(page)
    await expectNoPageScroll(page)
    const stops = await walkTabOrder(page)
    expect(stops.length).toBeGreaterThan(5)
    await expectNoPageScroll(page)
  })

  test('detail and the inspector sheet', async ({ page }) => {
    await openLibrary(page, '?item=1085')
    await expect(page.getByRole('region', { name: 'Detail' })).toBeVisible()
    await walkTabOrder(page)
    await expectNoPageScroll(page)
  })
})

test.describe('the page at 200 % zoom (1.4.4)', () => {
  // A 1280 × 800 window at 200 %: half the CSS pixels, twice the scale.
  test.use({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 })

  test('the library and detail: every control reachable and in view', async ({
    page,
  }) => {
    await openLibrary(page)
    await walkTabOrder(page)
    await expectNoPageScroll(page)
    await page.goto('./?item=1085')
    await expect(page.getByRole('region', { name: 'Detail' })).toBeVisible({
      timeout: 20_000,
    })
    await walkTabOrder(page)
    await expectNoPageScroll(page)
  })
})

// WCAG 1.4.12's minimum overrides, as a user style sheet would set them.
const TEXT_SPACING = `
  * {
    line-height: 1.5 !important;
    letter-spacing: 0.12em !important;
    word-spacing: 0.16em !important;
  }
  p { margin-bottom: 2em !important; }
`

/** Controls whose own text no longer fits inside them. */
function clippedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      'button, [role="button"], [role="menuitem"], [role="radio"], [role="tab"], label, [role="treeitem"]'
    const clipped: string[] = []
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (element.getClientRects().length === 0) continue
      if (element.closest('[data-mock-devtools]')) continue
      const style = getComputedStyle(element)
      if (style.textOverflow === 'ellipsis') continue
      const text = element.innerText.trim()
      if (!text) continue
      if (
        element.scrollHeight > element.clientHeight + 1 &&
        style.overflowY !== 'visible'
      ) {
        clipped.push(`${element.tagName.toLowerCase()} "${text.slice(0, 40)}"`)
      }
    }
    return clipped
  })
}

test.describe('text spacing (1.4.12)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('the library, a menu and a dialog keep their text and controls', async ({
    page,
  }) => {
    await openLibrary(page)
    await page.addStyleTag({ content: TEXT_SPACING })
    expect(await clippedControls(page)).toEqual([])
    await walkTabOrder(page)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('m')
    await expect(page.getByRole('dialog', { name: /^Move “/ })).toBeVisible({
      timeout: 10_000,
    })
    expect(await clippedControls(page)).toEqual([])
  })
})

/**
 * Pointer targets under 24 × 24 CSS px whose 24 px circle (centred on the
 * target) overlaps another target: WCAG 2.5.8's size and spacing rule.
 */
function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector = [
      'button',
      'a[href]',
      'input:not([type="hidden"])',
      'select',
      'summary',
      '[role="button"]',
      '[role="menuitem"]',
      '[role="radio"]',
      '[role="tab"]',
      '[role="treeitem"]',
      '[role="gridcell"]',
      '[role="option"]',
      '[role="slider"]',
      '[role="separator"][tabindex]',
      '[data-mm-check]',
    ].join(', ')
    type Box = { name: string; rect: DOMRect }
    const targets: Box[] = []
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (
        element.closest(
          '[data-mock-devtools], [inert], [aria-hidden="true"]:not([data-mm-check])',
        )
      )
        continue
      const style = getComputedStyle(element)
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.right < 0 || rect.bottom < 0) continue
      if (rect.left > innerWidth || rect.top > innerHeight) continue
      // Inline links in a sentence are exempt.
      if (element.tagName === 'A' && style.display === 'inline') continue
      const name =
        element.getAttribute('aria-label') ??
        element.innerText?.trim().slice(0, 30) ??
        element.tagName
      targets.push({
        name: `${element.getAttribute('role') ?? element.tagName.toLowerCase()} "${name}"`,
        rect,
      })
    }
    const small: string[] = []
    for (const target of targets) {
      const { rect } = target
      if (rect.width >= 24 && rect.height >= 24) continue
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const overlaps = targets.some((other) => {
        if (other === target) return false
        const r = other.rect
        // Containment (a circle inside its tile) isn't spacing.
        if (
          r.left <= rect.left &&
          r.right >= rect.right &&
          r.top <= rect.top &&
          r.bottom >= rect.bottom
        ) {
          return false
        }
        const nx = Math.max(r.left, Math.min(cx, r.right))
        const ny = Math.max(r.top, Math.min(cy, r.bottom))
        return Math.hypot(nx - cx, ny - cy) < 12
      })
      if (overlaps) {
        small.push(
          `${target.name} ${Math.round(rect.width)}×${Math.round(rect.height)}`,
        )
      }
    }
    return small
  })
}

test.describe('target size (2.5.8)', () => {
  test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test('the grid with a selection, the inspector and detail', async ({
      page,
    }) => {
      await openLibrary(page, '?mock-scenario=plugin-update-available')
      expect(await smallTargets(page)).toEqual([])
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('x')
      await page.keyboard.press('Shift+ArrowRight')
      expect(await smallTargets(page)).toEqual([])
      await page.goto('./?item=1085')
      await expect(page.getByRole('region', { name: 'Detail' })).toBeVisible({
        timeout: 20_000,
      })
      expect(await smallTargets(page)).toEqual([])
    })
  })

  test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test('the toolbar, the filter bar, the selection bar and the tray', async ({
      page,
    }) => {
      await openLibrary(page)
      expect(await smallTargets(page)).toEqual([])
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('x')
      await page.keyboard.press('Shift+ArrowRight')
      await expect(page.getByRole('group', { name: 'Selection' })).toBeVisible()
      expect(await smallTargets(page)).toEqual([])
    })
  })
})

/**
 * Samples the running animations every frame from the first load and keeps
 * those that move something: a position property (transform,
 * background-position, left) taking more than one value (a view
 * transition's root group keeps one), for longer than reduced motion's 1 ms.
 */
async function recordMotion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = new Set<string>()
    ;(window as unknown as { __motion: Set<string> }).__motion = seen
    const sample = () => {
      for (const animation of document.getAnimations()) {
        const effect = animation.effect as KeyframeEffect | null
        if (animation.playState !== 'running' || !effect) continue
        if (Number(effect.getComputedTiming().duration ?? 0) <= 1) continue
        const frames = effect.getKeyframes()
        const moves = ['transform', 'backgroundPosition', 'left'].some(
          (property) =>
            new Set(
              frames
                .map((frame) => frame[property])
                .filter((value) => value !== undefined),
            ).size > 1,
        )
        if (moves) {
          const name = (animation as CSSAnimation).animationName ?? 'animation'
          seen.add(`${name} ${effect.pseudoElement ?? ''}`.trim())
        }
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}

function motion(page: Page): Promise<string[]> {
  return page.evaluate(() => [
    ...(window as unknown as { __motion: Set<string> }).__motion,
  ])
}

/** Loading skeletons, opening detail with its morph, and leaving it. */
async function loadOpenAndLeaveDetail(page: Page): Promise<void> {
  await page.goto('./?mock-scenario=loading')
  await expect(page.getByRole('status', { name: 'Loading media' })).toBeVisible(
    { timeout: 20_000 },
  )
  await expect(grid(page).getByRole('gridcell').first()).not.toHaveAttribute(
    'aria-label',
    'Loading',
    { timeout: 20_000 },
  )
  const detail = page.getByRole('region', { name: 'Detail' })
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(detail).toBeVisible()
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await page.waitForTimeout(500)
}

test.describe('motion', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('the detector sees the skeleton’s shimmer and the morph', async ({
    page,
  }) => {
    await recordMotion(page)
    await loadOpenAndLeaveDetail(page)
    expect(await motion(page)).not.toEqual([])
  })

  test('with reduced motion nothing moves: skeletons, detail and back', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await recordMotion(page)
    await loadOpenAndLeaveDetail(page)
    expect(await motion(page)).toEqual([])
  })
})

test.describe('forced colours', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' })
  })

  test('every Tab stop shows its focus, in the library and in detail', async ({
    page,
  }) => {
    await openLibrary(page)
    await walkTabOrder(page)
    await page.goto('./?item=1085')
    await expect(page.getByRole('grid', { name: 'Filmstrip' })).toBeVisible({
      timeout: 20_000,
    })
    await walkTabOrder(page)
  })

  test('selection and the check circles stay visible on tiles and the filmstrip', async ({
    page,
  }) => {
    await openLibrary(page)
    const second = page.locator('[data-mm-tile]').nth(1)
    // Focus stays on the first tile, so only selection changes the second.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    const unselected = await second.screenshot({ animations: 'disabled' })
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('x')
    await page.keyboard.press('ArrowLeft')
    await expect(second).toHaveAttribute('aria-selected', 'true')
    const selected = await second.screenshot({ animations: 'disabled' })
    expect(selected.equals(unselected), 'selected tile looks the same').toBe(
      false,
    )
    // While something is selected every circle shows, with its border.
    const circle = page
      .locator('[data-mm-tile]')
      .nth(2)
      .locator('[data-mm-check]')
    await expect(circle).toHaveCSS('opacity', '1')
    await expect(circle).not.toHaveCSS('border-top-style', 'none')

    await page.keyboard.press('Enter')
    const strip = page.getByRole('grid', { name: 'Filmstrip' })
    await expect(strip).toBeVisible({ timeout: 20_000 })
    const selectedCell = await strip
      .locator('[aria-selected="true"]:not([aria-current])')
      .first()
      .screenshot({ animations: 'disabled' })
    const plainCell = await strip
      .locator('[aria-selected="false"]:not([aria-current])')
      .first()
      .screenshot({ animations: 'disabled' })
    expect(selectedCell.equals(plainCell)).toBe(false)
  })
})
