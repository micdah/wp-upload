import { act, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent as browserUserEvent } from 'vitest/browser'
import { coreStore } from '../../core/state'
import { DOUBLE_TAP_MS } from '../../core/ui/taps'
import {
  setTileUploadState,
  type TileUploadState,
} from '../../core/uploads/tileState'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  pollRevNow,
  renderLibrary,
} from '../../test/renderLibrary'
import { flashTiles, resetFlashes } from './flash'

// Tiles in Chromium over the mock library (93 items: JPEGs, 7 PNGs, an SVG,
// 2 PDFs with page counts, 2 videos, an MP3 and a ZIP; 19 images without alt).

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  resetFlashes()
  for (const id of touchedUploads) setTileUploadState(id, null)
  touchedUploads.clear()
})

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

const touchedUploads = new Set<number>()

function setUpload(id: number, state: Partial<TileUploadState> | null): void {
  touchedUploads.add(id)
  act(() =>
    setTileUploadState(
      id,
      state === null
        ? null
        : {
            phase: 'uploading',
            progress: null,
            error: null,
            previewUrl: null,
            ...state,
          },
    ),
  )
}

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function idOf(tile: HTMLElement): number {
  return Number(tile.dataset.mmTile)
}

function tileOf(id: number): HTMLElement {
  const tile = document.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`)
  if (!tile) throw new Error(`tile ${id} isn't rendered`)
  return tile
}

function badgesOf(tile: HTMLElement): string[] {
  return [...tile.querySelectorAll<HTMLElement>('[data-badge]')].map(
    (badge) => badge.dataset.text ?? '',
  )
}

/** The tile's accessible description (aria-describedby). */
function descriptionOf(tile: HTMLElement): string {
  const id = tile.getAttribute('aria-describedby')
  return id ? (document.getElementById(id)?.textContent ?? '') : ''
}

/** Waits until every rendered tile has its item (badges need it). */
async function hydrated(): Promise<void> {
  await waitFor(() =>
    expect(
      tiles().every((tile) => tile.getAttribute('aria-label') !== 'Loading'),
    ).toBe(true),
  )
}

describe('tile badges', () => {
  it('marks every image without alt text, for eyes and screen readers', async () => {
    await renderLibrary({ search: '?alt=missing' })
    await hydrated()
    for (const tile of tiles()) {
      expect(badgesOf(tile)).toContain('Alt')
      expect(descriptionOf(tile)).toContain('Missing alt text')
    }
  })

  it('shows the duration of videos and audio, and the page count of PDFs', async () => {
    await renderLibrary({ search: '?type=video' })
    await hydrated()
    for (const tile of tiles()) {
      expect(badgesOf(tile).join()).toMatch(/^\d+:\d\d(:\d\d)?$/)
      expect(descriptionOf(tile)).toMatch(/^Duration /)
    }
    act(() => urlStore().navigate({ type: 'document' }))
    await waitFor(() =>
      expect(tiles().flatMap(badgesOf)).toEqual(
        expect.arrayContaining(['PDF · 3 p', 'PDF · 28 p']),
      ),
    )
  })

  it('shows non-images as cards with a type icon, and SVG and PNG on a checkerboard', async () => {
    await renderLibrary({ search: '?type=audio' })
    await hydrated()
    const audio = tiles()[0] as HTMLElement
    expect(audio.querySelector('svg.tabler-icon-music')).not.toBeNull()

    // File-name search: the PNGs, then the SVG.
    act(() => urlStore().navigate({ type: null, q: 'png' }))
    await waitFor(() =>
      expect(document.querySelector('[data-checker="cover"]')).not.toBeNull(),
    )
    act(() => urlStore().navigate({ q: 'svg' }))
    await waitFor(() =>
      expect(document.querySelector('[data-checker="contain"]')).not.toBeNull(),
    )
  })
})

describe('the click target', () => {
  // A tile's picture is swapped when it hydrates (placeholder → picture). A
  // press on the placeholder followed by a release on the picture was no
  // click for Chromium, so a click on a "Loading" tile selected nothing.
  // The tile itself must be what the pointer hits.
  it('is the tile itself, over its picture or card', async () => {
    await renderLibrary()
    await hydrated()
    const inView = tiles().filter((tile) => {
      const box = tile.getBoundingClientRect()
      return box.top >= 0 && box.bottom <= window.innerHeight
    })
    expect(inView.length).toBeGreaterThan(3)
    for (const tile of inView) {
      const box = tile.getBoundingClientRect()
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      )
      expect(hit, tile.getAttribute('aria-label') ?? '').toBe(tile)
    }
  })
})

describe('the check circle', () => {
  it('toggles its tile without touching the rest of the selection', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const [first, second] = tiles() as [HTMLElement, HTMLElement]
    await user.click(first.querySelector('[data-mm-check]') as HTMLElement)
    const check = second.querySelector('[data-mm-check]') as HTMLElement
    await user.click(check)
    expect([...coreStore.getState().selection].sort()).toEqual(
      [idOf(first), idOf(second)].sort(),
    )
    // A quick second click toggles back; it doesn't open detail.
    await user.dblClick(check)
    expect(urlStore().get().item).toBeNull()
    expect(coreStore.getState().selection.has(idOf(second))).toBe(true)
    await user.click(check)
    expect([...coreStore.getState().selection]).toEqual([idOf(first)])
  })
})

describe('the check circle on a touch screen', () => {
  // The taps' time, as their events' timeStamp: two taps are a double tap
  // by that (core/ui/taps.ts), so later() moves it on instead of waiting.
  let clock = 0
  beforeEach(() => {
    clock = performance.now()
  })

  function at<E extends Event>(event: E): E {
    Object.defineProperty(event, 'timeStamp', { value: clock })
    return event
  }

  /**
   * A finger tap as WebKit sends it: a touch pointerdown where the finger
   * is, the press focusing the tile (before the click, as a real press
   * does), then a click that says "mouse" (pressTarget.ts reads the press).
   */
  function tap(
    target: Element,
    clickOn: Element = target,
    pointerType: 'touch' | 'pen' = 'touch',
  ): void {
    act(() => {
      target.dispatchEvent(
        at(
          new PointerEvent('pointerdown', {
            bubbles: true,
            pointerType,
            isPrimary: true,
          }),
        ),
      )
      target
        .closest<HTMLElement>('[data-mm-tile]')
        ?.focus({ preventScroll: true })
      target.dispatchEvent(
        at(new PointerEvent('pointerup', { bubbles: true, pointerType })),
      )
      clickOn.dispatchEvent(
        at(
          new PointerEvent('click', {
            bubbles: true,
            cancelable: true,
            pointerType: 'mouse',
            detail: 1,
          }),
        ),
      )
    })
  }

  /** Longer than a double tap, which opens detail. */
  function later(): void {
    clock += DOUBLE_TAP_MS + 100
  }

  function checkOf(tile: HTMLElement): HTMLElement {
    return tile.querySelector('[data-mm-check]') as HTMLElement
  }

  function opacityOf(tile: HTMLElement): string {
    return getComputedStyle(checkOf(tile)).opacity
  }

  it('shows on the focused tile only; a first tap focuses, a tap on the focused tile’s circle selects', async () => {
    await renderLibrary()
    const [first, second] = tiles() as [HTMLElement, HTMLElement]
    await waitFor(() => expect(opacityOf(second)).toBe('0'))
    // The first tap on the circle's corner of an unfocused tile only focuses.
    tap(checkOf(second))
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBe(idOf(second))
    await waitFor(() => expect(opacityOf(second)).toBe('1'))
    expect(opacityOf(first)).toBe('0')
    // Now it shows: a later tap on it selects only that tile (two quick
    // taps would open detail).
    later()
    tap(checkOf(second))
    expect([...coreStore.getState().selection]).toEqual([idOf(second)])
    expect(urlStore().get().item).toBeNull()
  })

  it('shows on every tile while anything is selected, and on the focused one again once cleared', async () => {
    await renderLibrary()
    const [first, second, third, fourth] = tiles() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ]
    tap(first)
    later()
    tap(checkOf(first))
    expect([...coreStore.getState().selection]).toEqual([idOf(first)])
    await waitFor(() => expect(opacityOf(third)).toBe('1'))
    // Any circle adds its tile, without a focusing tap first.
    tap(checkOf(third))
    expect([...coreStore.getState().selection].sort()).toEqual(
      [idOf(first), idOf(third)].sort(),
    )
    // A tap on a tile's picture still only moves the focus.
    tap(second)
    expect(coreStore.getState().selection.size).toBe(2)
    expect(coreStore.getState().focus).toBe(idOf(second))
    // Cleared: back to the focused tile only.
    act(() => coreStore.getState().clearSelection())
    await waitFor(() => expect(opacityOf(fourth)).toBe('0'))
    expect(opacityOf(second)).toBe('1')
    tap(checkOf(fourth))
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBe(idOf(fourth))
  })

  it('after a tap, the focused tile’s circle has its hairline and the scrim, also under a sticky hover (light photos)', async () => {
    await renderLibrary()
    const [, second] = tiles() as [HTMLElement, HTMLElement]
    // iOS keeps :hover on a tapped tile: a real hover first, then the tap.
    // (Hydrated first: the hover finds the tile by its accessible name.)
    await hydrated()
    await browserUserEvent.hover(second)
    expect(second.matches(':hover')).toBe(true)
    tap(second)
    expect(second.matches(':hover')).toBe(true)
    await waitFor(() => expect(opacityOf(second)).toBe('1'))
    expect(getComputedStyle(checkOf(second)).boxShadow).not.toBe('none')
    await waitFor(() =>
      expect(getComputedStyle(second, '::before').opacity).toBe('1'),
    )
    // The real mouse stays where it is for the next tests: move it away.
    await browserUserEvent.unhover(second)
  })

  it('two quick taps on a showing circle toggle twice and don’t open', async () => {
    await renderLibrary()
    const [first] = tiles() as [HTMLElement]
    act(() => coreStore.getState().focusItem(idOf(first)))
    tap(checkOf(first))
    expect([...coreStore.getState().selection]).toEqual([idOf(first)])
    tap(checkOf(first))
    expect(coreStore.getState().selection.size).toBe(0)
    expect(urlStore().get().item).toBeNull()
  })

  it('an Apple Pencil taps like a finger: a first tap on the corner only focuses', async () => {
    await renderLibrary()
    const [, second] = tiles() as [HTMLElement, HTMLElement]
    tap(checkOf(second), checkOf(second), 'pen')
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBe(idOf(second))
  })

  it('hover reveals the circle for a mouse only, so a finger’s sticky hover shows none', async () => {
    await renderLibrary()
    const [first, second] = tiles() as [HTMLElement, HTMLElement]
    const scroller = first.closest('[data-mm-grid-scroll]') as HTMLElement
    act(() => {
      second.dispatchEvent(
        new PointerEvent('pointerover', {
          bubbles: true,
          pointerType: 'mouse',
        }),
      )
    })
    expect(scroller.getAttribute('data-mm-pointer')).toBe('mouse')
    tap(first)
    expect(scroller.getAttribute('data-mm-pointer')).toBe('touch')
    tap(second, second, 'pen')
    expect(scroller.getAttribute('data-mm-pointer')).toBe('touch')
    // The stylesheet scopes the hover rule to a non-touch last pointer.
    const checkClass = [...checkOf(first).classList][0] as string
    const hoverRules = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter(
        (rule): rule is CSSStyleRule =>
          rule instanceof CSSStyleRule &&
          rule.selectorText.includes(`:hover .${checkClass}`),
      )
    expect(hoverRules.length).toBeGreaterThan(0)
    for (const rule of hoverRules) {
      expect(rule.selectorText).toContain('data-mm-pointer="touch"')
    }
  })

  it('a click WebKit aims at the circle from a tap on the picture only focuses', async () => {
    await renderLibrary()
    const [first] = tiles() as [HTMLElement]
    const picture = first.firstElementChild as HTMLElement
    expect(picture.contains(checkOf(first))).toBe(false)
    // Focused already, so its circle shows: the press decides.
    act(() => coreStore.getState().focusItem(idOf(first)))
    tap(picture, checkOf(first))
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBe(idOf(first))
  })

  it('keeps a 44 px target on a coarse pointer, tappable and selectable-safe', async () => {
    await renderLibrary()
    const tile = tiles()[0] as HTMLElement
    const check = checkOf(tile)
    const checkClass = [...check.classList][0] as string
    const coarse = [...document.styleSheets].flatMap((sheet) =>
      [...sheet.cssRules].filter(
        (rule): rule is CSSMediaRule =>
          rule instanceof CSSMediaRule &&
          rule.media.mediaText.includes('any-pointer: coarse'),
      ),
    )
    const rules = coarse.flatMap((media) =>
      [...media.cssRules].filter(
        (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
      ),
    )
    expect(
      rules.some(
        (rule) =>
          rule.selectorText === `.${checkClass}` &&
          rule.style.touchAction === 'manipulation',
      ),
    ).toBe(true)
    expect(
      rules.some(
        (rule) =>
          rule.selectorText === `.${checkClass}::before` &&
          rule.style.inset === '-11px',
      ),
    ).toBe(true)
    // iPad lessons: no user-select: none, inside a data-mm-no-select region.
    expect(getComputedStyle(check).userSelect).not.toBe('none')
    expect(getComputedStyle(tile).touchAction).toBe('manipulation')
    expect(check.closest('[data-mm-no-select]')).not.toBeNull()
  })

  it('with a mouse, the focused tile’s circle shows at rest too', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const [first, second] = tiles() as [HTMLElement, HTMLElement]
    await user.click(first)
    await user.unhover(first)
    await waitFor(() => expect(opacityOf(first)).toBe('1'))
    expect(opacityOf(second)).toBe('0')
  })
})

describe('the check circle on an uploading tile', () => {
  it('still toggles while the tile is processing or failed', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await hydrated()
    const [first, second, third] = tiles() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ]
    await user.click(first.querySelector('[data-mm-check]') as HTMLElement)
    setUpload(idOf(second), { phase: 'processing' })
    setUpload(idOf(third), { phase: 'error', error: 'Timed out' })
    await user.click(second.querySelector('[data-mm-check]') as HTMLElement)
    await user.click(third.querySelector('[data-mm-check]') as HTMLElement)
    expect([...coreStore.getState().selection].sort()).toEqual(
      [idOf(first), idOf(second), idOf(third)].sort(),
    )
  })

  it('Shift+click on the circle selects the range', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const [first, , third] = tiles() as [HTMLElement, HTMLElement, HTMLElement]
    await user.click(first)
    await user.keyboard('{Shift>}')
    await user.click(third.querySelector('[data-mm-check]') as HTMLElement)
    await user.keyboard('{/Shift}')
    expect(coreStore.getState().selection.size).toBe(3)
  })
})

describe('the upload state on tiles', () => {
  it('renders each phase from the tile upload store, then flashes once done', async () => {
    await renderLibrary()
    await hydrated()
    const tile = tiles()[1] as HTMLElement
    const id = idOf(tile)

    setUpload(id, { phase: 'queued' })
    expect(tile.dataset.upload).toBe('queued')
    expect(descriptionOf(tile)).toContain('Waiting to upload')

    setUpload(id, { phase: 'uploading', progress: 0.42 })
    expect(tile.dataset.upload).toBe('uploading')
    expect(tile.querySelector('[data-text="42 %"]')).not.toBeNull()
    expect(descriptionOf(tile)).toContain('Uploading, 42 %')

    setUpload(id, { phase: 'processing' })
    expect(badgesOf(tile)[0]).toBe('Processing')
    expect(tile.querySelector('[data-spinning]')).not.toBeNull()

    setUpload(id, { phase: 'error', error: 'Timed out' })
    expect(badgesOf(tile)[0]).toBe('Failed')
    const retry = screen.getByRole('button', { name: 'Retry upload' })
    // upload.retry only retries an upload its queue holds.
    expect(retry.getAttribute('aria-disabled')).toBe('true')
    expect(retry.title).toContain('Nothing to retry')
    // Retry doesn't select the tile.
    const before = [...coreStore.getState().selection]
    await userEvent.setup().click(retry)
    expect([...coreStore.getState().selection]).toEqual(before)

    setUpload(id, { phase: 'processing' })
    setUpload(id, null)
    expect(tile.dataset.upload).toBeUndefined()
    expect(tileOf(id).querySelector('[data-mm-flash]')).not.toBeNull()
  })

  it('shows the local preview until the upload is done', async () => {
    await renderLibrary()
    await hydrated()
    const tile = tiles()[0] as HTMLElement
    const preview = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='
    setUpload(idOf(tile), { phase: 'uploading', previewUrl: preview })
    await waitFor(() =>
      expect(tile.querySelector('img')?.getAttribute('src')).toBe(preview),
    )
    setUpload(idOf(tile), null)
    await waitFor(() =>
      expect(tile.querySelector('img')?.getAttribute('src')).not.toBe(preview),
    )
  })

  it('a failed upload going away does not flash', async () => {
    await renderLibrary()
    await hydrated()
    const id = idOf(tiles()[0] as HTMLElement)
    setUpload(id, { phase: 'error', error: 'Rejected' })
    setUpload(id, null)
    expect(tileOf(id).querySelector('[data-mm-flash]')).toBeNull()
  })
})

describe('the "just changed" flash', () => {
  it('flashes a tile whose item changed elsewhere, once the rev poll brings it', async () => {
    const { mock } = await renderLibrary()
    await hydrated()
    const id = idOf(tiles()[2] as HTMLElement)
    expect(tileOf(id).querySelector('[data-mm-flash]')).toBeNull()
    mock.library.externalEdit(id, { alt: 'Changed elsewhere' })
    pollRevNow()
    await waitFor(() =>
      expect(tileOf(id).querySelector('[data-mm-flash]')).not.toBeNull(),
    )
    // Only that tile.
    expect(document.querySelectorAll('[data-mm-flash]')).toHaveLength(1)
  })

  it('flashes on request, and again when asked again', async () => {
    await renderLibrary()
    const id = idOf(tiles()[0] as HTMLElement)
    act(() => flashTiles([id]))
    const first = tileOf(id).querySelector('[data-mm-flash]')
    expect(first).not.toBeNull()
    act(() => flashTiles([id]))
    const second = tileOf(id).querySelector('[data-mm-flash]')
    // A new element restarts the animation.
    expect(second).not.toBe(first)
  })
})
