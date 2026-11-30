import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'

// Pinch to zoom on detail's stage in WebKit (M3 feel review: on the iPad a
// pinch zoomed the whole page instead of the picture). Against the mock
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
// - The two-finger pinch with touch pointers is dispatched too
//   (stage.browser.spec.tsx covers its math in Chromium).

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const IMAGES = './?view=library&type=image'

function detailOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Detail' })
}

function zoomButton(page: Page): Locator {
  return detailOf(page).getByRole('button', { name: /^Zoom/ })
}

/** Opens detail on the first image, by a tap or a click and Enter. */
async function openImage(page: Page, touch: boolean): Promise<Locator> {
  await page.goto(IMAGES)
  const tile = page.getByRole('gridcell').first()
  await expect(tile).toBeVisible({ timeout: 20_000 })
  if (touch) {
    await tile.tap()
  } else {
    await tile.click()
  }
  await page.keyboard.press('Enter')
  const media = detailOf(page).locator('[data-mm-stage-media]')
  await expect(media).toBeVisible()
  await expect(zoomButton(page)).toContainText('Fit')
  return media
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
): Promise<{ kind: string; prevented: boolean[] }> {
  return target.evaluate(
    (element, { at, steps }) => {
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
        element.dispatchEvent(event)
        return event.defaultPrevented
      })
      return { kind, prevented }
    },
    { at, steps },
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
  test('ctrl+wheel zooms the stage and is cancelled; a plain wheel is not', async ({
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

    // A plain wheel over the stage is the browser's.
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
