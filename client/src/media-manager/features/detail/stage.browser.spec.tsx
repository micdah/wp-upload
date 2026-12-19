import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import type { RequestHandler } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent as browserUserEvent } from 'vitest/browser'
import { pictureFor } from '../../core/collection/renditions'
import { commandAvailability } from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { recordAttribute } from '../../test/attributeLog'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { input } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { afterFrames, settled } from '../../test/settle'
import { zoomedSize } from './fit'
import { settleZoom } from './gestures'
import { pixelRatio } from './StageMedia'
import {
  detailRegion,
  findStageMedia,
  firstOfKind,
  liveRegion,
  playableAudio,
  pointer,
  probeLibrary,
  rowsOf,
  stageMedia,
  stageScroller,
} from './testing'

// The stage per media type, the player bar's keys, zoom and pan, and the
// touch gestures, in Chromium over the fake library.

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  // Zoom is core state that only an item change resets.
  coreStore.getState().setZoom('fit')
})

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

/**
 * Opens detail on the first item of a kind through a deep link, and waits
 * for the app to settle (stepping needs the collection) unless `settle` is
 * false.
 */
async function openKind(
  kind: Parameters<typeof firstOfKind>[1],
  options: {
    mime?: string
    handlersFor?: (id: number) => RequestHandler[]
    settle?: boolean
  } = {},
) {
  const { id, index } = firstOfKind(probeLibrary(), kind, options.mime)
  const rendered = await renderLibrary({
    search: `?item=${id}`,
    waitForGrid: false,
    handlers: options.handlersFor?.(id) ?? [],
  })
  const detail = await detailRegion()
  await findStageMedia()
  if (options.settle ?? true) {
    await settled()
  }
  return { ...rendered, id, index, detail }
}

function zoomButton(detail: HTMLElement): HTMLElement {
  return within(detail).getByRole('button', { name: /^Zoom/ })
}

describe('the stage per media type', () => {
  it('an image is fitted, with Zoom enabled', async () => {
    const { detail } = await openKind('image')
    const media = await findStageMedia()
    expect(media.tagName).toBe('IMG')
    expect(media.style.width).not.toBe('')
    expect(zoomButton(detail).getAttribute('aria-disabled')).toBeNull()
    expect(zoomButton(detail).textContent).toContain('Fit')
  })

  it('an SVG sits on a checkerboard', async () => {
    await openKind('svg')
    const media = await findStageMedia()
    expect(media.tagName).toBe('IMG')
    expect(media.hasAttribute('data-checker')).toBe(true)
    expect(getComputedStyle(media).backgroundImage).toContain('gradient')
  })

  it('a video shows its poster, the play button and the player bar', async () => {
    const { detail } = await openKind('video')
    const media = await findStageMedia()
    const video = media.querySelector('video')
    expect(video?.getAttribute('poster')).toBeTruthy()
    expect(video?.controls).toBe(false)
    const player = within(detail).getByRole('group', { name: /^Player/ })
    expect(within(player).getByRole('button', { name: 'Play' })).toBeTruthy()
    // Zoom is only for pictures.
    expect(zoomButton(detail).getAttribute('aria-disabled')).toBe('true')
    // The fake's video file is an SVG: it can't play, and says so.
    await waitFor(() =>
      expect(
        within(player).getByText('Can’t play this file here'),
      ).toBeTruthy(),
    )
  })

  it('an audio item is a card with its title, duration and player bar', async () => {
    const { detail, id, mock } = await openKind('audio', {
      handlersFor: (id) => [playableAudio(id, 3)],
    })
    const item = mock.library.item(id)
    const card = await findStageMedia()
    expect(card.textContent).toContain(item?.filename ?? '?')
    expect(card.textContent).toMatch(/Audio · \d+:\d\d/)
    // The file starts loading only once the item stays on stage a moment.
    const audio = detail.querySelector('audio') as HTMLAudioElement
    await waitFor(() => expect(audio.preload).toBe('metadata'))
    const seek = within(detail).getByRole('slider', { name: 'Seek' })
    // The element's own duration replaces the item's once it is known.
    await waitFor(() =>
      expect(Number(seek.getAttribute('max'))).toBeCloseTo(3, 0),
    )
  })

  it('a PDF is a paper sheet with "page 1 of N", Open PDF and Download', async () => {
    const { detail, id, mock } = await openKind('document', {
      mime: 'application/pdf',
    })
    const item = mock.library.item(id)
    const sheet = await findStageMedia()
    expect(sheet.querySelector('img')?.getAttribute('alt')).toMatch(
      /^First page of /,
    )
    expect(detail.textContent).toContain(`page 1 of ${item?.pages}`)
    const open = within(detail).getByRole('link', { name: 'Open PDF' })
    expect(open.getAttribute('target')).toBe('_blank')
    expect(open.getAttribute('href')).toContain(`/${id}/`)
    const download = within(detail).getAllByRole('link', { name: 'Download' })
    expect(
      download.some((link) =>
        link
          .getAttribute('href')
          ?.startsWith(`api/library/items/${id}/download`),
      ),
    ).toBe(true)
  })

  it('an archive is a card with Download', async () => {
    const { detail, id } = await openKind('archive')
    const card = await findStageMedia()
    expect(card.textContent).toMatch(/ZIP archive/)
    const link = within(card).getByRole('link', { name: 'Download' })
    expect(link.getAttribute('href')).toBe(`api/library/items/${id}/download`)
    expect(within(detail).getByRole('button', { name: /^Zoom/ })).toBeTruthy()
  })
})

describe('the player bar', () => {
  async function openAudio() {
    const opened = await openKind('audio', {
      handlersFor: (id) => [playableAudio(id, 4)],
    })
    const audio = opened.detail.querySelector('audio') as HTMLAudioElement
    const seek = within(opened.detail).getByRole('slider', { name: 'Seek' })
    await waitFor(() =>
      expect(Number(seek.getAttribute('max'))).toBeGreaterThan(0),
    )
    return { ...opened, audio, seek }
  }

  it('plays and pauses with the button and with Space', async () => {
    const { detail, audio } = await openAudio()
    await browserUserEvent.click(
      within(detail).getByRole('button', { name: 'Play' }),
    )
    await waitFor(() => expect(audio.paused).toBe(false))
    expect(within(detail).getByRole('button', { name: 'Pause' })).toBeTruthy()
    // Space anywhere in detail mode (here: the region) toggles.
    act(() => detail.focus())
    await browserUserEvent.keyboard(' ')
    await waitFor(() => expect(audio.paused).toBe(true))
    await browserUserEvent.keyboard(' ')
    await waitFor(() => expect(audio.paused).toBe(false))
    audio.pause()
  })

  it('the scrubber seeks with its own keys and doesn’t step; Esc leaves it', async () => {
    const { detail, audio, seek, search, id } = await openAudio()
    act(() => seek.focus())
    // Real key presses: a native range only moves on trusted keys.
    await browserUserEvent.keyboard('{ArrowRight}{ArrowRight}')
    // A native range: arrows seek, they aren't detail.step.
    expect(search()).toContain(`item=${id}`)
    await waitFor(() => expect(audio.currentTime).toBeGreaterThan(0))
    // Space plays and pauses there too (a range ignores it).
    await browserUserEvent.keyboard(' ')
    await waitFor(() => expect(audio.paused).toBe(false))
    await browserUserEvent.keyboard(' ')
    await waitFor(() => expect(audio.paused).toBe(true))
    expect(document.activeElement).toBe(seek)
    // The first Esc leaves the scrubber, the second leaves detail.
    await browserUserEvent.keyboard('{Escape}')
    expect(document.activeElement).toBe(detail)
    expect(search()).toContain(`item=${id}`)
    await browserUserEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Detail' })).toBeNull(),
    )
  })

  it('a video or audio file doesn’t load at once (stepping past loads nothing)', async () => {
    // Checked as soon as the video is on stage, before its delay can run out.
    const { detail } = await openKind('video', { settle: false })
    const video = detail.querySelector('video') as HTMLVideoElement
    expect(video.preload).toBe('none')
    expect(video.networkState).toBe(HTMLMediaElement.NETWORK_IDLE)
    await waitFor(() => expect(video.preload).toBe('metadata'))
  })

  it('Space does nothing on an image (nothing to play)', async () => {
    await openKind('image')
    expect(commandAvailability('detail.play-toggle')).toMatchObject({
      ok: false,
      code: 'nothing-to-play',
    })
    expect(document.querySelector('audio, video')).toBeNull()
  })

  it('Space is available while a player is on stage, and not once it is gone', async () => {
    const user = userEvent.setup()
    await openKind('audio', { handlersFor: (id) => [playableAudio(id, 4)] })
    expect(commandAvailability('detail.play-toggle').ok).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Detail' })).toBeNull(),
    )
    expect(commandAvailability('detail.play-toggle').ok).toBe(false)
  })
})

describe('zoom and pan', () => {
  it('Z toggles Fit and 100 %, + and - step, and stepping resets to Fit', async () => {
    const user = userEvent.setup()
    const { detail } = await openKind('image')
    const media = await findStageMedia()
    const fitWidth = media.getBoundingClientRect().width
    await user.keyboard('z')
    expect(coreStore.getState().zoom).toBe(1)
    expect(zoomButton(detail).textContent).toContain('100 %')
    expect(zoomButton(detail).getAttribute('aria-pressed')).toBe('true')
    expect(stageScroller().hasAttribute('data-zoomed')).toBe(true)
    await user.keyboard('+')
    expect(coreStore.getState().zoom).toBe(2)
    await user.keyboard('--')
    expect(coreStore.getState().zoom).toBe(0.5)
    await user.keyboard('-')
    expect(coreStore.getState().zoom).toBe('fit')
    expect((await findStageMedia()).getBoundingClientRect().width).toBeCloseTo(
      fitWidth,
      0,
    )
    await user.keyboard('z')
    await user.keyboard('{ArrowRight}')
    expect(coreStore.getState().zoom).toBe('fit')
    expect(stageScroller().hasAttribute('data-zoomed')).toBe(false)
  })

  it('a zoomed picture starts centred and pans with a mouse drag', async () => {
    const user = userEvent.setup()
    await openKind('image')
    await user.keyboard('z')
    const scroller = stageScroller()
    await waitFor(() =>
      expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth),
    )
    const centred = (scroller.scrollWidth - scroller.clientWidth) / 2
    expect(Math.abs(scroller.scrollLeft - centred)).toBeLessThan(60)
    const media = await findStageMedia()
    const start = { left: scroller.scrollLeft, top: scroller.scrollTop }
    pointer(media, 'pointerdown', { x: 500, y: 400, pointerType: 'mouse' })
    pointer(media, 'pointermove', { x: 440, y: 380, pointerType: 'mouse' })
    await waitFor(() =>
      expect(scroller.hasAttribute('data-panning')).toBe(true),
    )
    expect(scroller.scrollLeft).toBeCloseTo(start.left + 60, 0)
    pointer(media, 'pointerup', { x: 440, y: 380, pointerType: 'mouse' })
    await waitFor(() =>
      expect(scroller.hasAttribute('data-panning')).toBe(false),
    )
    expect(getComputedStyle(scroller).cursor).toBe('grab')
  })

  it('a mouse released outside before the drag began leaves no hover-pan', async () => {
    const user = userEvent.setup()
    await openKind('image')
    await user.keyboard('z')
    const scroller = stageScroller()
    await waitFor(() =>
      expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth),
    )
    const media = await findStageMedia()
    const start = scroller.scrollLeft
    pointer(media, 'pointerdown', { x: 500, y: 400, pointerType: 'mouse' })
    // Released elsewhere (no pointerup here); then the mouse just hovers.
    pointer(media, 'pointermove', {
      x: 400,
      y: 400,
      pointerType: 'mouse',
      buttons: 0,
    })
    pointer(media, 'pointermove', {
      x: 300,
      y: 400,
      pointerType: 'mouse',
      buttons: 0,
    })
    expect(scroller.hasAttribute('data-panning')).toBe(false)
    expect(scroller.scrollLeft).toBe(start)
  })

  it('a touch pinch far out settles at the most zoom (D: continuous zoom)', async () => {
    await openKind('image')
    const media = await findStageMedia()
    const box = media.getBoundingClientRect()
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    pointer(media, 'pointerdown', { id: 1, x: centre.x - 20, y: centre.y })
    pointer(media, 'pointerdown', { id: 2, x: centre.x + 20, y: centre.y })
    // Spread the fingers far apart: well past 100 %.
    pointer(media, 'pointermove', { id: 1, x: centre.x - 400, y: centre.y })
    pointer(media, 'pointermove', { id: 2, x: centre.x + 400, y: centre.y })
    pointer(media, 'pointerup', { id: 2, x: centre.x + 400, y: centre.y })
    pointer(media, 'pointerup', { id: 1, x: centre.x - 400, y: centre.y })
    await waitFor(() => expect(coreStore.getState().zoom).toBe(2))
    // The live transform is gone; the level renders it now.
    const slot = (await findStageMedia()).parentElement as HTMLElement
    expect(slot.style.transform).toBe('')
  })

  it('a small touch pinch settles where it was let go, not back at Fit', async () => {
    const { id, mock } = await openKind('image')
    const media = await findStageMedia()
    const box = media.getBoundingClientRect()
    const fit = box.width / (mock.library.item(id)?.width ?? box.width)
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    pointer(media, 'pointerdown', { id: 1, x: centre.x - 100, y: centre.y })
    pointer(media, 'pointerdown', { id: 2, x: centre.x + 100, y: centre.y })
    pointer(media, 'pointermove', { id: 1, x: centre.x - 130, y: centre.y })
    pointer(media, 'pointermove', { id: 2, x: centre.x + 130, y: centre.y })
    pointer(media, 'pointerup', { id: 2, x: centre.x + 130, y: centre.y })
    pointer(media, 'pointerup', { id: 1, x: centre.x - 130, y: centre.y })
    const expected = settleZoom(fit * 1.3, fit)
    expect(expected).not.toBe('fit')
    await waitFor(() => expect(coreStore.getState().zoom).toBe(expected))
    await waitFor(() =>
      expect(stageMedia().getBoundingClientRect().width).toBeCloseTo(
        box.width * 1.3,
        -1,
      ),
    )
  })
})

describe('pinch claims the gesture from the page', () => {
  /** WebKit's GestureEvent, as Safari sends it (Chromium has none). */
  function gesture(
    target: EventTarget,
    type: 'gesturestart' | 'gesturechange' | 'gestureend',
    scale: number,
    at: { x: number; y: number },
  ): Event {
    const event = new UIEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperties(event, {
      scale: { value: scale },
      clientX: { value: at.x },
      clientY: { value: at.y },
    })
    target.dispatchEvent(event)
    return event
  }

  function ctrlWheel(target: Element, deltaY: number, at = { x: 0, y: 0 }) {
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY,
      clientX: at.x,
      clientY: at.y,
    })
    target.dispatchEvent(event)
    return event
  }

  /** An image on stage, its centre, and the scale Fit shows it at. */
  async function openImage() {
    const opened = await openKind('image')
    const media = await findStageMedia()
    const box = media.getBoundingClientRect()
    const width = opened.mock.library.item(opened.id)?.width ?? box.width
    return {
      ...opened,
      media,
      centre: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
      fit: box.width / width,
    }
  }

  function slotOf(media: HTMLElement): HTMLElement {
    return media.parentElement as HTMLElement
  }

  it('cancels Safari’s gesture events and zooms the stage with their scale', async () => {
    const { media, centre, fit } = await openImage()
    expect(gesture(media, 'gesturestart', 1, centre).defaultPrevented).toBe(
      true,
    )
    expect(gesture(media, 'gesturechange', 3, centre).defaultPrevented).toBe(
      true,
    )
    // Live while pinching.
    expect(slotOf(media).style.transform).toBe('scale(3)')
    expect(gesture(media, 'gestureend', 3, centre).defaultPrevented).toBe(true)
    await waitFor(() =>
      expect(coreStore.getState().zoom).toBe(settleZoom(fit * 3, fit)),
    )
    expect(coreStore.getState().zoom).not.toBe('fit')
    expect(slotOf(await findStageMedia()).style.transform).toBe('')
  })

  it('with touch pointers too, Safari’s scale drives the pinch', async () => {
    const { media, centre, fit } = await openImage()
    pointer(media, 'pointerdown', { id: 1, x: centre.x - 20, y: centre.y })
    pointer(media, 'pointerdown', { id: 2, x: centre.x + 20, y: centre.y })
    gesture(media, 'gesturestart', 1, centre)
    // The fingers' own distance (×20) no longer counts once Safari's
    // gesture events are there.
    pointer(media, 'pointermove', { id: 1, x: centre.x - 400, y: centre.y })
    pointer(media, 'pointermove', { id: 2, x: centre.x + 400, y: centre.y })
    gesture(media, 'gesturechange', 1.6, centre)
    expect(slotOf(media).style.transform).toBe('scale(1.6)')
    pointer(media, 'pointerup', { id: 2, x: centre.x + 400, y: centre.y })
    pointer(media, 'pointerup', { id: 1, x: centre.x - 400, y: centre.y })
    gesture(media, 'gestureend', 1.6, centre)
    await waitFor(() =>
      expect(coreStore.getState().zoom).toBe(settleZoom(fit * 1.6, fit)),
    )
  })

  it('two-finger touchmoves are cancelled over a picture, one finger’s aren’t', async () => {
    const { media, centre } = await openImage()
    const touch = (identifier: number, dx: number) =>
      new Touch({
        identifier,
        target: media,
        clientX: centre.x + dx,
        clientY: centre.y,
      })
    const two = new TouchEvent('touchmove', {
      bubbles: true,
      cancelable: true,
      touches: [touch(1, -30), touch(2, 30)],
    })
    media.dispatchEvent(two)
    expect(two.defaultPrevented).toBe(true)
    const one = new TouchEvent('touchmove', {
      bubbles: true,
      cancelable: true,
      touches: [touch(1, -30)],
    })
    media.dispatchEvent(one)
    expect(one.defaultPrevented).toBe(false)
  })

  it('ctrl+wheel (a trackpad pinch) zooms the stage, not the page', async () => {
    const { media, centre, fit } = await openImage()
    // A plain wheel at Fit is the stage's too: cancelled, nothing moves.
    const plain = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: -40,
    })
    media.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(true)
    expect(coreStore.getState().zoom).toBe('fit')
    expect(slotOf(media).style.transform).toBe('')
    // A pinch outwards: many small negative deltas.
    for (let step = 0; step < 10; step += 1) {
      expect(ctrlWheel(media, -10, centre).defaultPrevented).toBe(true)
    }
    const live = Number(
      /scale\(([\d.]+)\)/.exec(slotOf(media).style.transform)?.[1],
    )
    expect(live).toBeCloseTo(Math.E, 2)
    // It settles once the events stop.
    await waitFor(() =>
      expect(coreStore.getState().zoom).toBe(settleZoom(fit * Math.E, fit)),
    )
    expect(coreStore.getState().zoom).not.toBe('fit')
    expect(slotOf(await findStageMedia()).style.transform).toBe('')
  })

  it('real ctrl+wheel input zooms the stage and leaves the page at its scale; a real wheel then scrolls the zoomed picture', async () => {
    const { centre } = await openImage()
    await input([
      { type: 'move', ...centre },
      { type: 'keyDown', key: 'Control' },
      ...Array.from({ length: 6 }, () => ({
        type: 'wheel' as const,
        deltaX: 0,
        deltaY: -25,
      })),
      { type: 'keyUp', key: 'Control' },
    ])
    await waitFor(() => expect(coreStore.getState().zoom).not.toBe('fit'))
    expect(window.visualViewport?.scale ?? 1).toBe(1)
    const scroller = stageScroller()
    await waitFor(() =>
      expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight),
    )
    await settled()
    const before = scroller.scrollTop
    await input([{ type: 'wheel', deltaX: 0, deltaY: 120 }])
    await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(before))
  })

  it('a trackpad pinch in Safari (gesture events, no touches) zooms around the pointer', async () => {
    const { media, fit } = await openImage()
    const box = media.getBoundingClientRect()
    // Off-centre: a quarter in from the top left.
    const at = { x: box.left + box.width / 4, y: box.top + box.height / 4 }
    expect(gesture(media, 'gesturestart', 1, at).defaultPrevented).toBe(true)
    gesture(media, 'gesturechange', 1.2, at)
    gesture(media, 'gesturechange', 1.45, at)
    expect(slotOf(media).style.transform).toBe('scale(1.45)')
    gesture(media, 'gestureend', 1.45, at)
    const expected = settleZoom(fit * 1.45, fit)
    expect(expected).not.toBe('fit')
    await waitFor(() => expect(coreStore.getState().zoom).toBe(expected))
    // The point that was under the pointer still is (across: down, the
    // picture is still shorter than the stage, so it stays centred).
    await waitFor(() => {
      const after = stageMedia().getBoundingClientRect()
      expect(after.width).toBeGreaterThan(box.width * 1.3)
      expect((at.x - after.left) / after.width).toBeCloseTo(0.25, 1)
    })
    expect(slotOf(stageMedia()).style.transform).toBe('')
  })

  it('a gesturechange without its gesturestart, aimed at the document, still zooms', async () => {
    const { media, centre, fit } = await openImage()
    // Safari may aim a trackpad's gesture at the document: claimed by position.
    const change = gesture(document, 'gesturechange', 1.5, centre)
    expect(change.defaultPrevented).toBe(true)
    expect(slotOf(media).style.transform).toBe('scale(1.5)')
    expect(gesture(document, 'gestureend', 1.5, centre).defaultPrevented).toBe(
      true,
    )
    await waitFor(() =>
      expect(coreStore.getState().zoom).toBe(settleZoom(fit * 1.5, fit)),
    )
    // Away from the stage (the top left corner is the detail bar): the page's.
    const away = gesture(document, 'gesturestart', 1, { x: 1, y: 1 })
    expect(away.defaultPrevented).toBe(false)
  })

  it('skips a gesturechange with a broken scale instead of snapping back', async () => {
    const { media, centre } = await openImage()
    gesture(media, 'gesturestart', 1, centre)
    gesture(media, 'gesturechange', 1.6, centre)
    expect(slotOf(media).style.transform).toBe('scale(1.6)')
    for (const broken of [Number.NaN, 0, -1]) {
      expect(
        gesture(media, 'gesturechange', broken, centre).defaultPrevented,
      ).toBe(true)
      expect(slotOf(media).style.transform).toBe('scale(1.6)')
    }
    gesture(media, 'gestureend', 1.6, centre)
    await waitFor(() => expect(coreStore.getState().zoom).not.toBe('fit'))
  })

  it('a gesturechange taking over a running touch pinch continues from it, counting nothing twice', async () => {
    const { media, centre } = await openImage()
    pointer(media, 'pointerdown', { id: 1, x: centre.x - 100, y: centre.y })
    pointer(media, 'pointerdown', { id: 2, x: centre.x + 100, y: centre.y })
    pointer(media, 'pointermove', { id: 1, x: centre.x - 120, y: centre.y })
    pointer(media, 'pointermove', { id: 2, x: centre.x + 120, y: centre.y })
    expect(slotOf(media).style.transform).toBe('scale(1.2)')
    // Its gesturestart went elsewhere; the first event seen is at 1.3.
    gesture(media, 'gesturechange', 1.3, centre)
    expect(slotOf(media).style.transform).toBe('scale(1.2)')
    gesture(media, 'gesturechange', 1.56, centre)
    const live = Number(
      /scale\(([\d.]+)\)/.exec(slotOf(media).style.transform)?.[1],
    )
    expect(live).toBeCloseTo(1.44, 5)
    pointer(media, 'pointerup', { id: 2, x: centre.x + 120, y: centre.y })
    pointer(media, 'pointerup', { id: 1, x: centre.x - 120, y: centre.y })
    gesture(media, 'gestureend', 1.56, centre)
    await waitFor(() => expect(coreStore.getState().zoom).not.toBe('fit'))
  })

  it('drives one pinch from one source: a ctrl+wheel echo during a gesture is dropped', async () => {
    const { media, centre } = await openImage()
    gesture(media, 'gesturestart', 1, centre)
    expect(ctrlWheel(media, -100, centre).defaultPrevented).toBe(true)
    expect(slotOf(media).style.transform).toBe('')
    gesture(media, 'gesturechange', 2, centre)
    expect(slotOf(media).style.transform).toBe('scale(2)')
    gesture(media, 'gestureend', 2, centre)
    await waitFor(() => expect(slotOf(media).style.transform).toBe(''))
  })

  it('a gesture taking over a touch pinch continues from its scale', async () => {
    const { media, centre } = await openImage()
    pointer(media, 'pointerdown', { id: 1, x: centre.x - 100, y: centre.y })
    pointer(media, 'pointerdown', { id: 2, x: centre.x + 100, y: centre.y })
    pointer(media, 'pointermove', { id: 1, x: centre.x - 120, y: centre.y })
    pointer(media, 'pointermove', { id: 2, x: centre.x + 120, y: centre.y })
    expect(slotOf(media).style.transform).toBe('scale(1.2)')
    gesture(media, 'gesturestart', 1, centre)
    gesture(media, 'gesturechange', 1.5, centre)
    expect(slotOf(media).style.transform).toBe('scale(1.8)')
    pointer(media, 'pointerup', { id: 2, x: centre.x + 120, y: centre.y })
    pointer(media, 'pointerup', { id: 1, x: centre.x - 120, y: centre.y })
    gesture(media, 'gestureend', 1.5, centre)
    await waitFor(() => expect(coreStore.getState().zoom).not.toBe('fit'))
  })

  it('a double-click on the picture toggles Fit and 100 % around the pointer (iPadOS trackpad)', async () => {
    const { media } = await openImage()
    const box = media.getBoundingClientRect()
    const at = { x: box.left + box.width * 0.3, y: box.top + box.height / 2 }
    const dblclick = (target: Element, point: { x: number; y: number }) =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            clientX: point.x,
            clientY: point.y,
            detail: 2,
          }),
        )
      })
    dblclick(media, at)
    await waitFor(() => expect(coreStore.getState().zoom).toBe(1))
    await waitFor(() => {
      const after = stageMedia().getBoundingClientRect()
      expect(after.width).toBeGreaterThan(box.width * 1.5)
      expect((at.x - after.left) / after.width).toBeCloseTo(0.3, 1)
    })
    dblclick(stageMedia(), at)
    await waitFor(() => expect(coreStore.getState().zoom).toBe('fit'))
    // Outside the picture (the stage's padding) it does nothing.
    dblclick(stageScroller(), { x: box.left - 10, y: box.top + 5 })
    expect(coreStore.getState().zoom).toBe('fit')
  })

  it('a double tap (a primary finger, twice) toggles Fit and 100 % around the finger, and the browser’s dblclick after it is ignored', async () => {
    const { media } = await openImage()
    const box = media.getBoundingClientRect()
    const at = { x: box.left + box.width * 0.7, y: box.top + box.height / 2 }
    const tapAt = (point: { x: number; y: number }) => {
      pointer(media, 'pointerdown', point)
      pointer(media, 'pointerup', point)
    }
    tapAt(at)
    expect(coreStore.getState().zoom).toBe('fit')
    tapAt({ x: at.x + 4, y: at.y - 3 })
    await waitFor(() => expect(coreStore.getState().zoom).toBe(1))
    await waitFor(() => {
      const after = stageMedia().getBoundingClientRect()
      expect((at.x - after.left) / after.width).toBeCloseTo(0.7, 1)
    })
    // Safari may follow two taps with a dblclick: the taps did the toggle.
    act(() => {
      stageMedia().dispatchEvent(
        new MouseEvent('dblclick', {
          bubbles: true,
          clientX: at.x,
          clientY: at.y,
          detail: 2,
        }),
      )
    })
    expect(coreStore.getState().zoom).toBe(1)
  })

  it('Cmd+wheel (Cmd and a two-finger scroll) zooms the stage like ctrl+wheel', async () => {
    const { media, centre, fit } = await openImage()
    const metaWheel = (deltaY: number) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        metaKey: true,
        deltaY,
        clientX: centre.x,
        clientY: centre.y,
      })
      media.dispatchEvent(event)
      return event
    }
    for (let step = 0; step < 4; step += 1) {
      expect(metaWheel(-10).defaultPrevented).toBe(true)
    }
    const live = Number(
      /scale\(([\d.]+)\)/.exec(slotOf(media).style.transform)?.[1],
    )
    expect(live).toBeCloseTo(Math.exp(0.4), 2)
    await waitFor(() =>
      expect(coreStore.getState().zoom).toBe(
        settleZoom(fit * Math.exp(0.4), fit),
      ),
    )
  })

  it('controls in the stage keep their wheel: the player bar, the Missing card’s button', async () => {
    const plainWheel = (target: Element) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaY: 40,
      })
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    await openKind('video')
    const player = await waitFor(() => {
      const found = document.querySelector('[data-mm-stage] [data-mm-player]')
      if (!found) throw new Error('no player bar yet')
      return found
    })
    expect(plainWheel(player)).toBe(false)
    cleanupLibrary()
    await renderLibrary({
      search: '?item=999999',
      waitForGrid: false,
    })
    const back = await waitFor(() => {
      const found = document.querySelector('[data-mm-stage] button')
      if (!found) throw new Error('no Missing card yet')
      return found
    })
    expect(back.textContent).toContain('Back to grid')
    expect(plainWheel(back)).toBe(false)
  })

  it('leaves the page’s zoom alone where nothing zooms (a PDF)', async () => {
    const { detail } = await openKind('document', { mime: 'application/pdf' })
    const stage = stageScroller()
    const box = stage.getBoundingClientRect()
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    expect(gesture(stage, 'gesturestart', 1, centre).defaultPrevented).toBe(
      false,
    )
    expect(ctrlWheel(stage, -50, centre).defaultPrevented).toBe(false)
    const metaWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      metaKey: true,
      deltaY: -50,
      clientX: centre.x,
      clientY: centre.y,
    })
    stage.dispatchEvent(metaWheel)
    expect(metaWheel.defaultPrevented).toBe(false)
    expect(zoomButton(detail).getAttribute('aria-disabled')).toBe('true')
  })

  it('when zoomed, a plain wheel is left to the browser’s own scroll: no script work per event', async () => {
    const user = userEvent.setup()
    const { id, mock } = await openImage()
    await user.keyboard('z')
    const scroller = stageScroller()
    await waitFor(() =>
      expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth),
    )
    // The sharper picture for 100 % swaps in once it has loaded, on its own
    // time: wait for it, so only the wheel could touch the stage below.
    const item = mock.library.items([id], 'full').items[0]
    if (!item) throw new Error(`no item ${id}`)
    const size = zoomedSize(item, 1)
    const sharp = pictureFor(item, size.width, size.height, pixelRatio())
    await waitFor(() => expect(stageMedia().getAttribute('src')).toBe(sharp))
    // The stage scrolls natively and its scroll stops at its edges.
    expect(getComputedStyle(scroller).overscrollBehaviorY).toBe('contain')
    expect(getComputedStyle(scroller).overflowY).toBe('auto')
    const start = { left: scroller.scrollLeft, top: scroller.scrollTop }
    let mutations = 0
    const observer = new MutationObserver((records) => {
      mutations += records.length
    })
    observer.observe(scroller, {
      attributes: true,
      childList: true,
      subtree: true,
    })
    const cancelled: boolean[] = []
    for (let step = 0; step < 120; step += 1) {
      for (const deltaMode of [0, 1, 2]) {
        const event = new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          deltaX: 3,
          deltaY: 10,
          deltaMode,
        })
        stageMedia().dispatchEvent(event)
        cancelled.push(event.defaultPrevented)
      }
    }
    await new Promise((resolve) => requestAnimationFrame(resolve))
    observer.disconnect()
    // Pixels, lines and pages alike: nothing cancelled, so the browser
    // scrolls; no script scrolls (a synthetic wheel scrolls nothing) and no
    // render touches the stage.
    expect(cancelled.every((prevented) => !prevented)).toBe(true)
    expect({ left: scroller.scrollLeft, top: scroller.scrollTop }).toEqual(
      start,
    )
    expect(mutations).toBe(0)
  })

  it('at Fit a vertical wheel is cancelled; a horizontal one passes (the browser’s swipe back)', async () => {
    const { media } = await openImage()
    const wheel = (deltaX: number, deltaY: number) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaX,
        deltaY,
      })
      media.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(wheel(0, 40)).toBe(true)
    expect(wheel(5, -30)).toBe(true)
    expect(wheel(60, 10)).toBe(false)
    expect(wheel(-60, 0)).toBe(false)
  })

  it('a tap and then a pinch, or a pinch and then a tap, is never a double tap', async () => {
    const { media, centre } = await openImage()
    const tap = () => {
      pointer(media, 'pointerdown', centre)
      pointer(media, 'pointerup', centre)
    }
    const pinch = () => {
      pointer(media, 'pointerdown', { id: 1, x: centre.x - 20, y: centre.y })
      pointer(media, 'pointerdown', { id: 2, x: centre.x + 20, y: centre.y })
      pointer(media, 'pointerup', { id: 2, x: centre.x + 20, y: centre.y })
      pointer(media, 'pointerup', { id: 1, x: centre.x - 20, y: centre.y })
    }
    tap()
    pinch()
    tap()
    pinch()
    await afterFrames()
    expect(coreStore.getState().zoom).toBe('fit')
  })
})

describe('swipe to step on touch', () => {
  async function openSecond() {
    const rows = rowsOf(probeLibrary())
    const second = rows[1] as { id: number }
    const rendered = await renderLibrary({
      search: `?item=${second.id}`,
      waitForGrid: false,
    })
    await detailRegion()
    await findStageMedia()
    // Stepping needs the collection.
    await settled()
    return { ...rendered, rows }
  }

  it('commits past 64 px, leftwards to the next item, replacing the entry', async () => {
    const { search, rows, history } = await openSecond()
    const media = await findStageMedia()
    const entries = history.entries().searches.length
    pointer(media, 'pointerdown', { x: 600, y: 400 })
    pointer(media, 'pointermove', { x: 560, y: 402 })
    pointer(media, 'pointermove', { x: 500, y: 404 })
    // The picture follows the finger.
    expect(media.parentElement?.style.transform).toBe('translateX(-100px)')
    pointer(media, 'pointerup', { x: 500, y: 404 })
    await waitFor(() => expect(search()).toContain(`item=${rows[2]?.id}`))
    expect(history.entries().searches).toHaveLength(entries)
  })

  it('a short swipe snaps back; a vertical one does nothing', async () => {
    const { search, rows } = await openSecond()
    const media = await findStageMedia()
    // Slowly, so it isn't a flick.
    const t = performance.now()
    pointer(media, 'pointerdown', { x: 600, y: 400, t })
    pointer(media, 'pointermove', { x: 570, y: 400, t: t + 150 })
    pointer(media, 'pointerup', { x: 570, y: 400, t: t + 300 })
    expect(search()).toContain(`item=${rows[1]?.id}`)
    expect(media.parentElement?.style.transform).toBe('')
    pointer(media, 'pointerdown', { x: 600, y: 300 })
    pointer(media, 'pointermove', { x: 590, y: 500 })
    pointer(media, 'pointerup', { x: 590, y: 500 })
    expect(search()).toContain(`item=${rows[1]?.id}`)
  })

  it('resists at the first item, and a full swipe there nudges and announces', async () => {
    const first = rowsOf(probeLibrary())[0] as { id: number }
    const { search } = await renderLibrary({
      search: `?item=${first.id}`,
      waitForGrid: false,
    })
    const detail = await detailRegion()
    await findStageMedia()
    // Only the collection says this is the first item.
    await settled()
    const media = stageMedia()
    const nudges = recordAttribute(detail, 'data-nudge')
    pointer(media, 'pointerdown', { x: 400, y: 400 })
    pointer(media, 'pointermove', { x: 500, y: 400 })
    // A third of the way only: there is nothing before the first item.
    expect(media.parentElement?.style.transform).toBe('translateX(35px)')
    pointer(media, 'pointerup', { x: 500, y: 400 })
    expect(search()).toContain(`item=${first.id}`)
    await waitFor(() => expect(nudges.values).toEqual(['-1']))
    nudges.stop()
    await waitFor(() => expect(liveRegion()).toBe('First item in this view'))
  })

  /** A video the browser can play (a WAV works in a <video> too). */
  async function openPlayableVideo() {
    const opened = await openKind('video', {
      handlersFor: (id) => [playableAudio(id, 4)],
    })
    const video = opened.detail.querySelector('video') as HTMLVideoElement
    await waitFor(() => expect(video.readyState).toBeGreaterThan(0))
    expect(
      within(opened.detail).queryByText('Can’t play this file here'),
    ).toBeNull()
    return { ...opened, video }
  }

  it('a swipe over a video doesn’t also play it', async () => {
    const { search, index, mock, video } = await openPlayableVideo()
    const rows = rowsOf(mock)
    const play = vi.spyOn(video, 'play')
    pointer(video, 'pointerdown', { x: 600, y: 300 })
    pointer(video, 'pointermove', { x: 480, y: 300 })
    pointer(video, 'pointerup', { x: 480, y: 300 })
    // The click a real touch would send right after the drag is cancelled.
    const delivered = video.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
    )
    expect(delivered).toBe(false)
    expect(play).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(search()).toContain(`item=${rows[index + 1]?.id}`),
    )
  })

  it('after a swipe that snapped back, a tap plays and Enter on Play works', async () => {
    const { detail, video } = await openPlayableVideo()
    const play = vi.spyOn(video, 'play')
    // The drag's click suppression ends on a timer: a fake one, advanced
    // below instead of waited for (vi.waitFor keeps real timers).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // Slowly and short: it snaps back and stays on this video.
      const t = performance.now()
      pointer(video, 'pointerdown', { x: 600, y: 300, t })
      pointer(video, 'pointermove', { x: 570, y: 300, t: t + 150 })
      pointer(video, 'pointerup', { x: 570, y: 300, t: t + 300 })
      // A keyboard activation right away is not the drag's click.
      const button = within(detail).getByRole('button', { name: 'Play' })
      act(() => button.focus())
      await browserUserEvent.keyboard('{Enter}')
      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
      video.pause()
      // And the suppression doesn't outlive the drag: a later tap plays.
      act(() => vi.advanceTimersByTime(1000))
      video.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }),
      )
      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2))
      video.pause()
    } finally {
      vi.useRealTimers()
    }
  })
})
