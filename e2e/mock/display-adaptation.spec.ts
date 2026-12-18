import type { Locator, Page } from '@playwright/test'
import { animationsFinished } from '../support/animations.ts'
import { expect, test } from '../support/fixtures.ts'
import { walkTabOrder } from '../support/focus.ts'
import { appSettled, openLibrary } from '../support/settled.ts'

// The WCAG 2.2 AA checks axe can't make, in a real browser: reflow at
// 320 CSS px and the page at 200 % zoom (1.4.10, 1.4.4), text spacing
// (1.4.12), target size (2.5.8), reduced motion, and forced colours.

function grid(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' })
}

/** Detail mode on an image, with its stage, filmstrip and inspector loaded. */
async function openDetail(page: Page): Promise<void> {
  await page.goto('./?item=1085')
  await expect(page.getByRole('region', { name: 'Detail' })).toBeVisible({
    timeout: 20_000,
  })
  await appSettled(page)
}

/** The selection bar, once it has finished coming in. */
async function selectionBarShown(page: Page): Promise<void> {
  await expect(page.getByRole('group', { name: 'Selection' })).toBeVisible()
  await animationsFinished(page)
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
    await openDetail(page)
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
    await openDetail(page)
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
    // Its folder list loaded.
    await appSettled(page)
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
      // Not the folder column's 7 px resizer: widening it over the grid's
      // gutter took that strip's scrolling away, so it stays as it is (arrow
      // keys and a double-click are its alternatives).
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
      await openLibrary(page, 'mock-scenario=plugin-update-available')
      expect(await smallTargets(page)).toEqual([])
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('x')
      await page.keyboard.press('Shift+ArrowRight')
      await selectionBarShown(page)
      expect(await smallTargets(page)).toEqual([])
      await openDetail(page)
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
      await selectionBarShown(page)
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
  // The sampler needs the morph's frames to have run either way.
  await animationsFinished(page)
  await page.keyboard.press('Escape')
  await expect(detail).toBeHidden()
  await animationsFinished(page)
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
    await openDetail(page)
    await expect(page.getByRole('grid', { name: 'Filmstrip' })).toBeVisible()
    await walkTabOrder(page)
  })

  test('selection and the check circles stay visible on tiles and the filmstrip', async ({
    page,
  }) => {
    await openLibrary(page)
    const tile = (index: number) => page.locator('[data-mm-tile]').nth(index)
    // The third tile selected, so every circle shows; focus on the first.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('x')
    await page.keyboard.press('Home')
    await expect(tile(0)).toBeFocused()
    const circle = tile(1).locator('[data-mm-check]')
    await expect(circle).toHaveCSS('opacity', '1')
    await expect(circle).not.toHaveCSS('border-top-style', 'none')
    const unselected = await tile(1).screenshot({ animations: 'disabled' })
    // Select the second, and give focus back to the first.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('x')
    await page.keyboard.press('ArrowLeft')
    await expect(tile(1)).toHaveAttribute('aria-selected', 'true')
    await expect(tile(0)).toBeFocused()
    const selected = await tile(1).screenshot({ animations: 'disabled' })
    expect(selected.equals(unselected), 'selected tile looks the same').toBe(
      false,
    )

    // The filmstrip: the cell on stage, before and after X selects it.
    await page.keyboard.press('Enter')
    const strip = page.getByRole('grid', { name: 'Filmstrip' })
    await expect(strip).toBeVisible({ timeout: 20_000 })
    const current = strip.locator('[aria-current="true"]')
    await expect(current).toHaveAttribute('aria-selected', 'false')
    const before = await current.screenshot({ animations: 'disabled' })
    await page.keyboard.press('x')
    await expect(current).toHaveAttribute('aria-selected', 'true')
    const after = await current.screenshot({ animations: 'disabled' })
    expect(after.equals(before), 'selected cell looks the same').toBe(false)
  })
})
