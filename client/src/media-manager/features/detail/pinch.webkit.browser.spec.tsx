import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { input, type Point, pointIn, tap } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { finishAnimations, settled } from '../../test/settle'

// Pinch to zoom on detail's stage in WebKit (on an iPad a pinch must zoom
// the picture, not the whole page).
//
// What this proves, and what it can't:
//
// - Playwright has no multi-touch input for WebKit, so the pinch's events
//   are dispatched, not produced by fingers. Its WebKit has a GestureEvent
//   interface but can't build one with a `scale`, so the spec sends UIEvents
//   of Safari's shape unless a real one can be built (the test's annotation
//   says which). It checks that WebKit runs the stage's listeners as
//   non-passive (the events come back cancelled) and that their scale drives
//   the stage's zoom, not that iPadOS then leaves the page alone: only the
//   iPad shows that.
// - ctrl+wheel is real input (a trackpad pinch in Chrome and Firefox): it is
//   cancelled and zooms the stage.
// - A trackpad pinch in Safari (the iPad's Magic Keyboard, a Mac) sends
//   gesture events and no touches at all; the mouse block sends those, also
//   without their gesturestart and aimed at the document, and checks that
//   the zoom is continuous and keeps the point under the pointer.
// - The two-finger pinch with touch pointers is dispatched too
//   (stage.browser.spec.tsx covers its math in Chromium).

failOnReactWarnings()
afterEach(cleanupLibrary)

function detail(): HTMLElement {
  return screen.getByRole('region', { name: 'Detail' })
}

function zoomLabel(): string {
  return (
    within(detail()).getByRole('button', { name: /^Zoom/ }).textContent ?? ''
  )
}

function media(): HTMLElement {
  return detail().querySelector('[data-mm-stage-media]') as HTMLElement
}

/** Where `point` falls across the picture's width, 0 to 1. */
function shareAcross(point: Point): number {
  const box = media().getBoundingClientRect()
  return (point.x - box.left) / box.width
}

/**
 * Opens detail on the first image, by a tap or a click and Enter, at Fit
 * with its layout final (the stage's size).
 */
async function openImage(touch: boolean): Promise<HTMLElement> {
  await renderLibrary({ search: '?type=image' })
  const [tile] = screen.getAllByRole('gridcell') as [HTMLElement]
  if (touch) {
    await tap(tile)
  } else {
    await userEvent.click(tile)
  }
  await userEvent.keyboard('{Enter}')
  await screen.findByRole('region', { name: 'Detail' }, { timeout: 5000 })
  await expect.poll(() => media()?.checkVisibility() ?? false).toBe(true)
  await expect.poll(zoomLabel).toContain('Fit')
  await finishAnimations()
  await settled()
  return media()
}

/**
 * A finger's double tap at a point, as touch pointer events. A double tap is
 * two taps within 300 ms (core/ui/taps.ts) by the events' timestamps, which
 * two real taps can't promise on a busy machine: these events are all made
 * before the first is sent, so their timestamps are microseconds apart.
 */
function doubleTap(target: HTMLElement, at: Point): void {
  const events = [1, 2].flatMap(() =>
    ['pointerdown', 'pointerup'].map(
      (type) =>
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          clientX: at.x,
          clientY: at.y,
          button: 0,
          buttons: type === 'pointerdown' ? 1 : 0,
        }),
    ),
  )
  for (const event of events) target.dispatchEvent(event)
}

type GestureStep = [
  type: 'gesturestart' | 'gesturechange' | 'gestureend',
  scale: number,
]

type GestureConstructor = new (type: string, init: object) => Event

/**
 * Dispatches Safari's gesture events at a point of the target: real
 * GestureEvents where they can be built with `scale`, else UIEvents of the
 * same shape. Returns which, and whether each came back cancelled.
 */
function sendGestures(
  target: HTMLElement,
  at: Point,
  steps: GestureStep[],
  { atDocument = false } = {},
): { kind: string; prevented: boolean[] } {
  let kind = 'UIEvent'
  const make = (type: string, scale: number): Event => {
    const init = {
      bubbles: true,
      cancelable: true,
      scale,
      clientX: at.x,
      clientY: at.y,
    }
    const Gesture = Reflect.get(window, 'GestureEvent') as
      | GestureConstructor
      | undefined
    try {
      if (Gesture) {
        const real = new Gesture(type, init)
        if (Reflect.get(real, 'scale') === scale) {
          kind = 'GestureEvent'
          return real
        }
      }
    } catch {
      // Not constructible here.
    }
    const event = new UIEvent(type, init)
    Object.defineProperties(event, {
      scale: { value: scale },
      clientX: { value: at.x },
      clientY: { value: at.y },
    })
    return event
  }
  const prevented = steps.map(([type, scale]) => {
    const event = make(type, scale)
    ;(atDocument ? document : target).dispatchEvent(event)
    return event.defaultPrevented
  })
  return { kind, prevented }
}

describe('a touch tablet', () => {
  it('the stage takes the pinch: touch-action none, gesture events cancelled and driving the zoom', async ({
    annotate,
  }) => {
    const picture = await openImage(true)
    const stage = document.querySelector('[data-mm-stage]') as HTMLElement
    expect(getComputedStyle(stage).touchAction).toBe('none')
    const centre = pointIn(picture)
    const out = sendGestures(picture, centre, [
      ['gesturestart', 1],
      ['gesturechange', 2],
      ['gesturechange', 6],
      ['gestureend', 6],
    ])
    await annotate(out.kind, 'gesture events dispatched as')
    expect(out.prevented).toEqual([true, true, true, true])
    await expect.poll(zoomLabel).not.toContain('Fit')
    expect(stage.hasAttribute('data-zoomed')).toBe(true)
    // And pinching back in returns to Fit.
    const back = sendGestures(picture, centre, [
      ['gesturestart', 1],
      ['gesturechange', 0.2],
      ['gestureend', 0.1],
    ])
    expect(back.prevented).toEqual([true, true, true])
    await expect.poll(zoomLabel).toContain('Fit')
    await settled()
  })

  it('a double tap toggles Fit and 100 % (iPadOS keeps a trackpad pinch as page zoom)', async () => {
    const picture = await openImage(true)
    const box = picture.getBoundingClientRect()
    const at = { x: box.left + box.width * 0.3, y: box.top + box.height / 2 }
    doubleTap(picture, at)
    await expect.poll(zoomLabel).toContain('100 %')
    await finishAnimations()
    expect(shareAcross(at)).toBeCloseTo(0.3, 1)
    doubleTap(picture, at)
    await expect.poll(zoomLabel).toContain('Fit')
    await settled()
  })

  it('a two-finger touch pinch (touch pointers) zooms the stage', async () => {
    const picture = await openImage(true)
    const at = pointIn(picture)
    const send = (type: string, id: number, dx: number) =>
      picture.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: id,
          pointerType: 'touch',
          isPrimary: id === 1,
          clientX: at.x + dx,
          clientY: at.y,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
        }),
      )
    send('pointerdown', 1, -20)
    send('pointerdown', 2, 20)
    send('pointermove', 1, -300)
    send('pointermove', 2, 300)
    send('pointerup', 2, 300)
    send('pointerup', 1, -300)
    await expect.poll(zoomLabel).not.toContain('Fit')
    await settled()
  })
})

describe('a trackpad and mouse', () => {
  it('a Safari trackpad pinch (gesture events, no touches) zooms continuously around the pointer', async ({
    annotate,
  }) => {
    const picture = await openImage(false)
    const box = picture.getBoundingClientRect()
    const fitWidth = box.width
    // Left of centre, where a pointer might be.
    const at = { x: box.left + fitWidth * 0.3, y: box.top + box.height / 2 }
    await input([{ type: 'move', ...at }])
    const out = sendGestures(picture, at, [
      ['gesturestart', 1],
      ['gesturechange', 1.15],
      ['gesturechange', 1.4],
      ['gestureend', 1.4],
    ])
    await annotate(out.kind, 'gesture events dispatched as')
    expect(out.prevented).toEqual([true, true, true, true])
    // A small pinch doesn't settle back on Fit: the zoom is where it was let go.
    await expect.poll(zoomLabel).not.toContain('Fit')
    // Within 5 % (a pinch that ends near 50, 100 or 200 % snaps to it).
    await expect
      .poll(() => media().getBoundingClientRect().width / fitWidth)
      .toBeGreaterThan(1.4 / 1.06)
    await finishAnimations()
    expect(media().getBoundingClientRect().width / fitWidth).toBeLessThan(
      1.4 * 1.06,
    )
    // The point under the pointer stayed there.
    expect(shareAcross(at)).toBeCloseTo(0.3, 1)
    // The page itself never zoomed.
    expect(window.visualViewport?.scale ?? 1).toBe(1)
    await settled()
  })

  it('a gesturechange without its gesturestart, aimed at the document, zooms too', async () => {
    const picture = await openImage(false)
    const at = pointIn(picture)
    const out = sendGestures(
      picture,
      at,
      [
        ['gesturechange', 1.6],
        ['gestureend', 1.6],
      ],
      { atDocument: true },
    )
    expect(out.prevented).toEqual([true, true])
    await expect.poll(zoomLabel).not.toContain('Fit')
    // Pinching in again goes back to Fit.
    const back = sendGestures(picture, at, [
      ['gesturestart', 1],
      ['gesturechange', 0.3],
      ['gestureend', 0.3],
    ])
    expect(back.prevented).toEqual([true, true, true])
    await expect.poll(zoomLabel).toContain('Fit')
    await settled()
  })

  it('a double-click toggles Fit and 100 % around the pointer; Cmd+scroll zooms', async () => {
    const picture = await openImage(false)
    const box = picture.getBoundingClientRect()
    const fitWidth = box.width
    const at = { x: box.left + fitWidth * 0.7, y: box.top + box.height / 2 }
    await input([{ type: 'dblclick', ...at }])
    await expect.poll(zoomLabel).toContain('100 %')
    await finishAnimations()
    expect(shareAcross(at)).toBeCloseTo(0.7, 1)
    await input([{ type: 'dblclick', ...at }])
    await expect.poll(zoomLabel).toContain('Fit')
    await finishAnimations()

    // Cmd and a two-finger scroll, as on the iPad's trackpad.
    await input([
      { type: 'move', ...at },
      { type: 'keyDown', key: 'Meta' },
      { type: 'wheel', deltaX: 0, deltaY: -10 },
      { type: 'wheel', deltaX: 0, deltaY: -10 },
      { type: 'wheel', deltaX: 0, deltaY: -10 },
      { type: 'keyUp', key: 'Meta' },
    ])
    await expect.poll(zoomLabel).not.toContain('Fit')
    await expect
      .poll(() => media().getBoundingClientRect().width / fitWidth)
      .toBeGreaterThan(Math.exp(0.3) / 1.06)
    await settled()
  })

  it('ctrl+wheel zooms the stage and is cancelled; then a plain wheel pans natively', async () => {
    const picture = await openImage(false)
    // Listens after the stage (bubbling to the window).
    const wheels: { ctrl: boolean; prevented: boolean }[] = []
    const record = (event: WheelEvent) => {
      wheels.push({ ctrl: event.ctrlKey, prevented: event.defaultPrevented })
    }
    window.addEventListener('wheel', record)
    try {
      const at = pointIn(picture)
      await input([
        { type: 'move', ...at },
        { type: 'keyDown', key: 'Control' },
        ...Array.from({ length: 6 }, () => ({
          type: 'wheel' as const,
          deltaX: 0,
          deltaY: -25,
        })),
        { type: 'keyUp', key: 'Control' },
      ])
      await expect.poll(zoomLabel).not.toContain('Fit')
      expect(wheels.length).toBeGreaterThan(0)
      expect(wheels.every((wheel) => wheel.ctrl && wheel.prevented)).toBe(true)

      // Zoomed: a plain wheel is left to the browser, which pans the stage.
      wheels.length = 0
      await input([{ type: 'wheel', deltaX: 0, deltaY: 40 }])
      await expect.poll(() => wheels.length).toBeGreaterThan(0)
      expect(wheels.some((wheel) => wheel.prevented)).toBe(false)
    } finally {
      window.removeEventListener('wheel', record)
    }
    await settled()
  })
})
