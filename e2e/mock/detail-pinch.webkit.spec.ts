import { devices, type Locator, type Page } from '@playwright/test'
import { animationsFinished } from '../support/animations.ts'
import { expect, test } from '../support/fixtures.ts'
import { appSettled, openLibrary } from '../support/settled.ts'

// Pinch to zoom on detail's stage in WebKit (on an iPad a pinch must zoom
// the picture, not the whole page). Against the mock
// build, like keyboard.webkit.spec.ts (and for the same reasons it accepts
// the proxy's certificate).
//
// What this proves, and what it can't:
//
// - Playwright has no multi-touch input for WebKit (no CDP), so the pinch's
//   events are dispatched, not produced by fingers. Its WebKit has a
//   GestureEvent interface but can't build one with a `scale` (checked: the
//   constructor and initGestureEvent), so the spec sends UIEvents of Safari's
//   shape unless a real one can be built (the test's annotation says which). It checks that WebKit runs the stage's listeners as non-passive
//   (the events come back cancelled) and that their scale drives the stage's
//   zoom, not that iPadOS then leaves the page alone: only the iPad shows that.
// - ctrl+wheel is real input (a trackpad pinch in Chrome and Firefox): it is
//   cancelled and zooms the stage.
// - A trackpad pinch in Safari (the iPad's Magic Keyboard, a Mac) sends
//   gesture events and no touches at all; the desktop block sends those,
//   also without their gesturestart and aimed at the document, and checks
//   that the zoom is continuous and keeps the point under the pointer.
// - The two-finger pinch with touch pointers is dispatched too
//   (stage.browser.spec.tsx covers its math in Chromium).

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

function detailOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Detail' })
}

function zoomButton(page: Page): Locator {
  return detailOf(page).getByRole('button', { name: /^Zoom/ })
}

/**
 * Opens detail on the first image, by a tap or a click and Enter, at Fit
 * with its layout final (the stage's size).
 */
async function openImage(page: Page, touch: boolean): Promise<Locator> {
  await openLibrary(page, 'type=image')
  const tile = page.getByRole('gridcell').first()
  if (touch) {
    await tile.tap()
  } else {
    await tile.click()
  }
  await page.keyboard.press('Enter')
  const media = detailOf(page).locator('[data-mm-stage-media]')
  await expect(media).toBeVisible()
  await expect(zoomButton(page)).toContainText('Fit')
  await animationsFinished(page)
  await appSettled(page)
  return media
}

/**
 * A finger's double tap at a point, as touch pointer events. A double tap is
 * two taps within 300 ms (core/ui/taps.ts) by the events' timestamps, which
 * two Playwright taps can't promise on a busy machine: these events are all
 * made before the first is sent, so their timestamps are microseconds apart.
 */
function doubleTap(target: Locator, at: { x: number; y: number }) {
  return target.evaluate((element, at) => {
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
    for (const event of events) element.dispatchEvent(event)
  }, at)
}

type GestureStep = [
  type: 'gesturestart' | 'gesturechange' | 'gestureend',
  scale: number,
]

/**
 * Dispatches Safari's gesture events at a point of the target: real
 * GestureEvents where they can be built with `scale`, else UIEvents of the
 * same shape. Returns which, and whether each came back cancelled.
 */
function sendGestures(
  target: Locator,
  at: { x: number; y: number },
  steps: GestureStep[],
  options: { atDocument?: boolean } = {},
): Promise<{ kind: string; prevented: boolean[] }> {
  return target.evaluate(
    (element, { at, steps, atDocument }) => {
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
          | (new (
              type: string,
              init: object,
            ) => Event)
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
        ;(atDocument ? document : element).dispatchEvent(event)
        return event.defaultPrevented
      })
      return { kind, prevented }
    },
    { at, steps, atDocument: options.atDocument ?? false },
  )
}

async function centreOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox()
  expect(box, 'element on screen').not.toBeNull()
  return {
    x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
    y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
  }
}

test.describe('iPad (touch)', () => {
  const { defaultBrowserType: _ignored, ...iPad } =
    devices['iPad Pro 11 landscape']
  test.use(iPad)

  test('the stage takes the pinch: touch-action none, gesture events cancelled and driving the zoom', async ({
    page,
  }, testInfo) => {
    const media = await openImage(page, true)
    const stage = page.locator('[data-mm-stage]')
    expect(
      await stage.evaluate((element) => getComputedStyle(element).touchAction),
    ).toBe('none')
    const centre = await centreOf(media)
    const out = await sendGestures(media, centre, [
      ['gesturestart', 1],
      ['gesturechange', 2],
      ['gesturechange', 6],
      ['gestureend', 6],
    ])
    testInfo.annotations.push({
      type: 'gesture events dispatched as',
      description: out.kind,
    })
    expect(out.prevented).toEqual([true, true, true, true])
    await expect(zoomButton(page)).not.toContainText('Fit')
    await expect(stage).toHaveAttribute('data-zoomed', '')
    // And pinching back in returns to Fit.
    const back = await sendGestures(media, centre, [
      ['gesturestart', 1],
      ['gesturechange', 0.2],
      ['gestureend', 0.1],
    ])
    expect(back.prevented).toEqual([true, true, true])
    await expect(zoomButton(page)).toContainText('Fit')
  })

  test('a double tap toggles Fit and 100 % (iPadOS keeps a trackpad pinch as page zoom)', async ({
    page,
  }) => {
    const media = await openImage(page, true)
    const box = await media.boundingBox()
    const at = {
      x: (box?.x ?? 0) + (box?.width ?? 0) * 0.3,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    }
    await doubleTap(media, at)
    await expect(zoomButton(page)).toContainText('100 %')
    const after = await media.boundingBox()
    expect((at.x - (after?.x ?? 0)) / (after?.width ?? 1)).toBeCloseTo(0.3, 1)
    await doubleTap(media, at)
    await expect(zoomButton(page)).toContainText('Fit')
  })

  test('a two-finger touch pinch (touch pointers) zooms the stage', async ({
    page,
  }) => {
    const media = await openImage(page, true)
    const { x, y } = await centreOf(media)
    await media.evaluate(
      (element, at) => {
        const send = (type: string, id: number, dx: number) =>
          element.dispatchEvent(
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
      },
      { x, y },
    )
    await expect(zoomButton(page)).not.toContainText('Fit')
  })
})

test.describe('desktop (trackpad)', () => {
  test('a Safari trackpad pinch (gesture events, no touches) zooms continuously around the pointer', async ({
    page,
  }, testInfo) => {
    const media = await openImage(page, false)
    const box = await media.boundingBox()
    expect(box).not.toBeNull()
    const fitWidth = box?.width ?? 0
    // Left of centre, where a pointer might be.
    const at = {
      x: (box?.x ?? 0) + fitWidth * 0.3,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    }
    await page.mouse.move(at.x, at.y)
    const out = await sendGestures(media, at, [
      ['gesturestart', 1],
      ['gesturechange', 1.15],
      ['gesturechange', 1.4],
      ['gestureend', 1.4],
    ])
    testInfo.annotations.push({
      type: 'gesture events dispatched as',
      description: out.kind,
    })
    expect(out.prevented).toEqual([true, true, true, true])
    // A small pinch doesn't settle back on Fit: the zoom is where it was let go.
    await expect(zoomButton(page)).not.toContainText('Fit')
    // Within 5 % (a pinch that ends near 50, 100 or 200 % snaps to it).
    await expect
      .poll(async () => ((await media.boundingBox())?.width ?? 0) / fitWidth)
      .toBeGreaterThan(1.4 / 1.06)
    expect(((await media.boundingBox())?.width ?? 0) / fitWidth).toBeLessThan(
      1.4 * 1.06,
    )
    // The point under the pointer stayed there.
    const after = await media.boundingBox()
    expect((at.x - (after?.x ?? 0)) / (after?.width ?? 1)).toBeCloseTo(0.3, 1)
    // The page itself never zoomed.
    expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)
  })

  test('a gesturechange without its gesturestart, aimed at the document, zooms too', async ({
    page,
  }) => {
    const media = await openImage(page, false)
    const at = await centreOf(media)
    const out = await sendGestures(
      media,
      at,
      [
        ['gesturechange', 1.6],
        ['gestureend', 1.6],
      ],
      { atDocument: true },
    )
    expect(out.prevented).toEqual([true, true])
    await expect(zoomButton(page)).not.toContainText('Fit')
    // Pinching in again goes back to Fit.
    const back = await sendGestures(media, at, [
      ['gesturestart', 1],
      ['gesturechange', 0.3],
      ['gestureend', 0.3],
    ])
    expect(back.prevented).toEqual([true, true, true])
    await expect(zoomButton(page)).toContainText('Fit')
  })

  test('a double-click toggles Fit and 100 % around the pointer; Cmd+scroll zooms', async ({
    page,
  }) => {
    const media = await openImage(page, false)
    const box = await media.boundingBox()
    const fitWidth = box?.width ?? 0
    const at = {
      x: (box?.x ?? 0) + fitWidth * 0.7,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    }
    await page.mouse.dblclick(at.x, at.y)
    await expect(zoomButton(page)).toContainText('100 %')
    const after = await media.boundingBox()
    expect((at.x - (after?.x ?? 0)) / (after?.width ?? 1)).toBeCloseTo(0.7, 1)
    await page.mouse.dblclick(at.x, at.y)
    await expect(zoomButton(page)).toContainText('Fit')

    // Cmd and a two-finger scroll, as on the iPad's trackpad.
    await page.mouse.move(at.x, at.y)
    await page.keyboard.down('Meta')
    for (let step = 0; step < 3; step += 1) {
      await page.mouse.wheel(0, -10)
    }
    await page.keyboard.up('Meta')
    await expect(zoomButton(page)).not.toContainText('Fit')
    await expect
      .poll(async () => ((await media.boundingBox())?.width ?? 0) / fitWidth)
      .toBeGreaterThan(Math.exp(0.3) / 1.06)
  })

  test('ctrl+wheel zooms the stage and is cancelled; then a plain wheel pans natively', async ({
    page,
  }) => {
    const media = await openImage(page, false)
    // Listens after the stage (bubbling to the window).
    await page.evaluate(() => {
      const seen: { ctrl: boolean; prevented: boolean }[] = []
      Reflect.set(window, '__wheels', seen)
      window.addEventListener('wheel', (event) => {
        seen.push({ ctrl: event.ctrlKey, prevented: event.defaultPrevented })
      })
    })
    const { x, y } = await centreOf(media)
    await page.mouse.move(x, y)
    await page.keyboard.down('Control')
    for (let step = 0; step < 6; step += 1) {
      await page.mouse.wheel(0, -25)
    }
    await page.keyboard.up('Control')
    await expect(zoomButton(page)).not.toContainText('Fit')
    const wheels = (await page.evaluate(() =>
      Reflect.get(window, '__wheels'),
    )) as { ctrl: boolean; prevented: boolean }[]
    expect(wheels.length).toBeGreaterThan(0)
    expect(wheels.every((wheel) => wheel.ctrl && wheel.prevented)).toBe(true)

    // Zoomed: a plain wheel is left to the browser, which pans the stage.
    await page.evaluate(() => {
      ;(Reflect.get(window, '__wheels') as unknown[]).length = 0
    })
    await page.mouse.wheel(0, 40)
    await expect
      .poll(
        async () =>
          (
            (await page.evaluate(() => Reflect.get(window, '__wheels'))) as {
              prevented: boolean
            }[]
          ).length,
      )
      .toBeGreaterThan(0)
    const plain = (await page.evaluate(() =>
      Reflect.get(window, '__wheels'),
    )) as { ctrl: boolean; prevented: boolean }[]
    expect(plain.some((wheel) => wheel.prevented)).toBe(false)
  })
})
