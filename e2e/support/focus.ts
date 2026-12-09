import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures.ts'

// Keyboard focus as a screen reader and a keyboard user meet it: what has
// focus (its role and accessible name, as Playwright's accessibility tree
// computes them), which landmark it is in, whether it shows a focus
// indicator and whether anything covers it. Used by the keyboard-only,
// focus-order and screen-reader specs.

/** The mock's own scenario switcher: not part of the app. */
export const MOCK_DEVTOOLS = '[data-mock-devtools]'

export type FocusStop = {
  /** `role "name"`, e.g. `button "Upload"`. */
  stop: string
  /** The landmark or region around it, `role "name"`, or `page`. */
  landmark: string
}

/** The focused element. */
export function focused(page: Page): Locator {
  return page.locator(':focus')
}

/**
 * The focused element as `role "name"`, from Playwright's accessibility
 * tree; `body` when nothing has focus.
 */
export async function focusedStop(page: Page): Promise<string> {
  const special = await page.evaluate(() => {
    const element = document.activeElement
    if (!element || element === document.body) {
      return 'body'
    }
    // Playwright has no role for <summary>; browsers expose a disclosure.
    if (element.tagName === 'SUMMARY') {
      return `summary "${element.textContent?.trim() ?? ''}"`
    }
    return null
  })
  if (special !== null) {
    return special
  }
  const snapshot = await focused(page).ariaSnapshot()
  return firstNode(snapshot)
}

/**
 * Starts Tab from the top of the page, as after a fresh load: focusing the
 * body moves the browser's sequential focus starting point there.
 */
export async function focusPageStart(page: Page): Promise<void> {
  await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null
    active?.blur()
    document.body.tabIndex = -1
    document.body.focus()
    document.body.removeAttribute('tabindex')
  })
}

/** `- 'button "Sort": Newest'` or `- button "Upload" [pressed]:` → `button "…"`. */
function firstNode(snapshot: string): string {
  const line = snapshot.split('\n')[0]?.trim() ?? ''
  const node = line.replace(/^- /, '').replace(/^'(.*?)'(:.*)?$/, '$1')
  const match = /^([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/.exec(node)
  const [, role, name] = match ?? []
  if (role === undefined) {
    return node
  }
  return name === undefined ? role : `${role} "${name}"`
}

/** The landmark, region or dialog the focused element is in. */
export function focusedLandmark(page: Page): Promise<string> {
  return page.evaluate(() => {
    const selector = [
      'header',
      'main',
      'aside',
      'nav',
      'section[aria-label]',
      'section[aria-labelledby]',
      '[role="banner"]',
      '[role="main"]',
      '[role="complementary"]',
      '[role="navigation"]',
      '[role="region"]',
      '[role="dialog"]',
      '[role="alertdialog"]',
      '[role="contentinfo"]',
    ].join(', ')
    const implicit: Record<string, string> = {
      HEADER: 'banner',
      MAIN: 'main',
      ASIDE: 'complementary',
      NAV: 'navigation',
      SECTION: 'region',
    }
    const describe = (element: Element, role: string) => {
      const labelledBy = element.getAttribute('aria-labelledby')
      const name =
        element.getAttribute('aria-label') ??
        (labelledBy
          ? (document.getElementById(labelledBy)?.textContent ?? '')
          : '')
      return name ? `${role} "${name.trim()}"` : role
    }
    // Innermost first. A navigation inside the banner counts as the banner.
    const sectioning =
      'main, section, article, aside, nav, [role="main"], [role="region"], [role="complementary"], [role="dialog"], [role="alertdialog"]'
    const roleOf = (element: Element) => {
      const explicit = element.getAttribute('role')
      if (explicit) return explicit
      // A header is a banner only outside sectioning content.
      if (element.tagName === 'HEADER') {
        return element.parentElement?.closest(sectioning) ? null : 'banner'
      }
      return implicit[element.tagName] ?? null
    }
    const chain: { element: Element; role: string }[] = []
    let element = document.activeElement?.closest(selector) ?? null
    while (element) {
      const role = roleOf(element)
      if (role && role !== 'navigation') {
        chain.push({ element, role })
      }
      element = element.parentElement?.closest(selector) ?? null
    }
    // A dialog is its own place; so is a region that takes over the centre
    // (detail, the Trash). Otherwise the outermost landmark.
    const dialog = chain.find(
      (entry) => entry.role === 'dialog' || entry.role === 'alertdialog',
    )
    if (dialog) {
      return describe(dialog.element, dialog.role)
    }
    const [inner, next] = chain
    if (inner?.role === 'region' && next?.role === 'main') {
      return describe(inner.element, inner.role)
    }
    const outermost = chain.at(-1)
    return outermost ? describe(outermost.element, outermost.role) : 'page'
  })
}

/** Presses Tab (or Shift+Tab) `count` times and lists where focus went. */
export async function tabThrough(
  page: Page,
  count: number,
  options: { reverse?: boolean } = {},
): Promise<FocusStop[]> {
  const stops: FocusStop[] = []
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.press(options.reverse ? 'Shift+Tab' : 'Tab')
    stops.push({
      stop: await focusedStop(page),
      landmark: await focusedLandmark(page),
    })
  }
  return stops
}

/**
 * Tabs until `until` matches the focused stop (at most `limit` presses) and
 * returns the stops on the way, the matching one last. Fails when focus
 * never gets there: a trap, or a stop that can't be reached.
 */
export async function tabUntil(
  page: Page,
  until: string | RegExp,
  options: { reverse?: boolean; limit?: number } = {},
): Promise<FocusStop[]> {
  const limit = options.limit ?? 80
  const stops: FocusStop[] = []
  for (let index = 0; index < limit; index += 1) {
    await page.keyboard.press(options.reverse ? 'Shift+Tab' : 'Tab')
    const stop = await focusedStop(page)
    stops.push({ stop, landmark: await focusedLandmark(page) })
    if (typeof until === 'string' ? stop === until : until.test(stop)) {
      return stops
    }
  }
  throw new Error(
    `Tab never reached ${String(until)} in ${limit} presses:\n${stops
      .map((entry) => `${entry.landmark} › ${entry.stop}`)
      .join('\n')}`,
  )
}

/** Waits until focus is on the stop `role "name"` (or matches the pattern). */
export async function expectFocusOn(
  page: Page,
  stop: string | RegExp,
  timeout = 5000,
): Promise<void> {
  if (typeof stop === 'string') {
    await expect.poll(() => focusedStop(page), { timeout }).toBe(stop)
  } else {
    await expect.poll(() => focusedStop(page), { timeout }).toMatch(stop)
  }
}

/** Waits until focus is inside `container` (a dialog, a menu, a panel). */
export async function expectFocusWithin(
  container: Locator,
  timeout = 5000,
): Promise<void> {
  await expect
    .poll(
      () =>
        container.evaluate((element) =>
          element.contains(document.activeElement),
        ),
      { timeout },
    )
    .toBe(true)
}

/** The landmarks in the order Tab first enters them. */
export function landmarkOrder(stops: FocusStop[]): string[] {
  const order: string[] = []
  for (const { landmark } of stops) {
    if (order.at(-1) !== landmark) {
      order.push(landmark)
    }
  }
  return order
}

/** The first `count` stops in each landmark, in Tab order. */
export function firstStopsByLandmark(
  stops: FocusStop[],
  count: number,
): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  for (const { stop, landmark } of stops) {
    const list = result[landmark] ?? []
    if (list.length < count) {
      list.push(stop)
    }
    result[landmark] = list
  }
  return result
}

// Pixels around the focused element that count as its indicator: rings
// drawn outside the box (outline-offset, box-shadow) land there.
const RING_MARGIN = 6

/** A screenshot of the focused element, to compare once focus has left. */
export type FocusLook = {
  stop: string
  clip: { x: number; y: number; width: number; height: number }
  image: Buffer
}

/** Takes the focused element's look (its box and a margin for rings). */
export async function focusLook(page: Page): Promise<FocusLook> {
  const stop = await focusedStop(page)
  const box = await focused(page).boundingBox()
  expect(box, `${stop}: focused element has a box`).not.toBeNull()
  const clip = clipAround(page, box ?? { x: 0, y: 0, width: 1, height: 1 })
  // No animation: the ring's transition would otherwise be half drawn.
  const image = await page.screenshot({ clip, animations: 'disabled' })
  return { stop, clip, image }
}

/**
 * WCAG 2.4.7: an element looked different while it had focus. Call once
 * Tab has moved focus on: the same spot must look different now. Moving
 * focus the way a user does avoids blur(), which some components answer
 * by taking focus back (the upload tray keeps the keyboard in itself).
 */
export async function expectLookChanged(
  page: Page,
  before: FocusLook,
): Promise<void> {
  const after = await page.screenshot({
    clip: before.clip,
    animations: 'disabled',
  })
  expect(
    before.image.equals(after),
    `${before.stop}: no visible focus indicator`,
  ).toBe(false)
}

function clipAround(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
) {
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 }
  const x = Math.max(0, Math.floor(box.x - RING_MARGIN))
  const y = Math.max(0, Math.floor(box.y - RING_MARGIN))
  const clip = {
    x,
    y,
    width: Math.max(
      1,
      Math.min(viewport.width, Math.ceil(box.x + box.width + RING_MARGIN)) - x,
    ),
    height: Math.max(
      1,
      Math.min(viewport.height, Math.ceil(box.y + box.height + RING_MARGIN)) -
        y,
    ),
  }
  return clip
}

/**
 * WCAG 2.4.11: the focused element is in the viewport and not entirely
 * covered by something else (a toast, the tray, a banner, a sticky bar).
 * Samples a grid of points inside its box and wants at least one where the
 * element (or something inside it) is on top.
 */
export async function expectFocusNotObscured(page: Page): Promise<void> {
  const stop = await focusedStop(page)
  const verdict = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    if (!element || element === document.body) {
      return { visible: false, coveredBy: 'nothing focused' }
    }
    const rect = element.getBoundingClientRect()
    const left = Math.max(rect.left, 0)
    const top = Math.max(rect.top, 0)
    const right = Math.min(rect.right, window.innerWidth)
    const bottom = Math.min(rect.bottom, window.innerHeight)
    if (right <= left || bottom <= top) {
      return { visible: false, coveredBy: 'outside the viewport' }
    }
    let coveredBy = ''
    const steps = 5
    for (let row = 0; row < steps; row += 1) {
      for (let column = 0; column < steps; column += 1) {
        const px = left + ((right - left) * (column + 0.5)) / steps
        const py = top + ((bottom - top) * (row + 0.5)) / steps
        const hit = document.elementFromPoint(px, py)
        if (hit && (hit === element || element.contains(hit))) {
          return { visible: true, coveredBy: '' }
        }
        if (hit && !coveredBy) {
          const label =
            hit.closest('[aria-label]')?.getAttribute('aria-label') ?? ''
          coveredBy = `${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 60)} ${label}`
        }
      }
    }
    return { visible: false, coveredBy }
  })
  expect(verdict.visible, `${stop}: hidden (${verdict.coveredBy})`).toBe(true)
}

/**
 * Fails the test if a pointer touches the page: the keyboard-only flows
 * must not lean on a click by accident. Call before the first navigation.
 */
export async function forbidPointerInput(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const used: string[] = []
    ;(window as unknown as { __pointerUsed?: string[] }).__pointerUsed = used
    const record = (event: Event) => {
      if (event.isTrusted) {
        used.push(event.type)
      }
    }
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) {
      window.addEventListener(type, record, { capture: true })
    }
  })
}

export async function expectNoPointerInput(page: Page): Promise<void> {
  const used = await page.evaluate(
    () => (window as unknown as { __pointerUsed?: string[] }).__pointerUsed,
  )
  expect(used ?? [], 'pointer input in a keyboard-only flow').toEqual([])
}

/**
 * Tabs from the top of the page until focus has gone once round (back to
 * the browser's own UI, which Playwright reports as the body), or until
 * `until` matches a stop, checking the indicator and visibility of every
 * stop on the way. `fromHere` carries on from the focused element. The
 * mock's own scenario switcher isn't part of the app and is left out.
 */
export async function walkTabOrder(
  page: Page,
  options: { fromHere?: boolean; until?: RegExp } = {},
): Promise<FocusStop[]> {
  if (!options.fromHere) {
    await focusPageStart(page)
  }
  const stops: FocusStop[] = []
  let previous: FocusLook | null = null
  for (let index = 0; index < 120; index += 1) {
    await page.keyboard.press('Tab')
    if (previous) {
      await expectLookChanged(page, previous)
      previous = null
    }
    const stop = await focusedStop(page)
    if (stop === 'body') {
      return stops
    }
    if (stop === 'combobox "Mock scenario"') {
      continue
    }
    await expectFocusNotObscured(page)
    previous = await focusLook(page)
    stops.push({ stop, landmark: await focusedLandmark(page) })
    if (options.until?.test(stop)) {
      return stops
    }
  }
  throw new Error(
    `Tab never left the page:\n${stops.map((s) => s.stop).join('\n')}`,
  )
}
