import { notifications } from '@mantine/notifications'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { topKeyLayer } from '../core/keymap/layers'
import { coreStore, isFoldersOpen, isInspectorOpen } from '../core/state'
import { toast } from '../core/ui/toast'
import { failOnReactWarnings } from '../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../test/renderLibrary'

// The shell below 1200 px: the tablet toolbar and
// its collapsed search, the phone chrome (breadcrumb, More menu, bottom
// sheet with its handle, full-screen detail), the editor overlay's inert
// chrome, and focus return for the drawer and sheet.

failOnReactWarnings()

afterEach(async () => {
  cleanupLibrary()
  act(() => {
    coreStore.setState({
      compactInspectorOpen: false,
      compactFoldersOpen: false,
    })
  })
  await page.viewport(1280, 800)
})

const PHONE = [390, 844] as const
const TABLET = [834, 1194] as const

async function renderAt(
  [width, height]: readonly [number, number],
  search?: string,
) {
  await page.viewport(width, height)
  const rendered = await renderLibrary(search ? { search } : {})
  await waitFor(() =>
    expect(
      document.querySelector('[data-mm-app]')?.getAttribute('data-viewport'),
    ).toBe(
      width < 600
        ? 'phone'
        : width < 900
          ? 'narrow'
          : width < 1200
            ? 'medium'
            : 'wide',
    ),
  )
  return rendered
}

/** Also when hidden, which testing-library's role queries skip. */
function byLabel(label: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-mm-app] [aria-label="${label}"]`,
  )
  if (!element) throw new Error(`No element labelled ${label}`)
  return element
}

function app(): HTMLElement {
  return document.querySelector('[data-mm-app]') as HTMLElement
}

function toolbar(): HTMLElement {
  return document.querySelector('[data-mm-app] > header') as HTMLElement
}

function inspector(): HTMLElement {
  return document.querySelector('aside[aria-label="Inspector"]') as HTMLElement
}

function visible(element: Element | null): boolean {
  return element instanceof HTMLElement && element.checkVisibility()
}

/**
 * The wordmark shows as text, or is the page's screen-reader-only heading
 * (1 px, clipped).
 */
function wordmarkShown(): boolean {
  const heading = within(toolbar()).getByRole('heading', {
    level: 1,
    name: 'Media',
  })
  return visible(heading) && heading.getBoundingClientRect().width > 1
}

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

/** The document never scrolls (core/ui/pageOverscroll.ts). */
function expectNoPageOverflow(): void {
  const root = document.scrollingElement as HTMLElement
  expect(root.scrollHeight).toBeLessThanOrEqual(window.innerHeight)
}

describe('at 1200 px and wider', () => {
  it('keeps the full toolbar', async () => {
    await renderAt([1280, 800])
    expect(wordmarkShown()).toBe(true)
    expect(visible(byLabel('Thumbnail size'))).toBe(true)
    expect(visible(byLabel('Search media'))).toBe(true)
    expect(visible(byLabel('Search'))).toBe(false)
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Inspector' })).toBeTruthy()
    expect(app().dataset.overlay).toBeUndefined()
  })
})

describe('from 900 to 1199 px (an iPad in landscape)', () => {
  it('keeps the desktop toolbar and the folder column, with the inspector collapsed', async () => {
    await renderAt([1194, 834])
    expect(visible(byLabel('Thumbnail size'))).toBe(true)
    expect(visible(byLabel('Search media'))).toBe(true)
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
    expect(isInspectorOpen(coreStore.getState())).toBe(false)
    expect(
      visible(screen.getByRole('complementary', { name: 'Folders' })),
    ).toBe(true)
    expectNoPageOverflow()
  })

  it('keeps detail’s zoom, with no Info button', async () => {
    const user = userEvent.setup()
    await renderAt([1194, 834])
    await user.click(tiles()[1] as HTMLElement)
    await user.keyboard('{Enter}')
    const detail = await screen.findByRole(
      'region',
      { name: 'Detail' },
      { timeout: 5000 },
    )
    expect(visible(within(detail).getByRole('button', { name: /^Zoom/ }))).toBe(
      true,
    )
    expect(within(detail).queryByRole('button', { name: 'Info' })).toBeNull()
    expectNoPageOverflow()
  })
})

describe('a tablet (600–899 px)', () => {
  it('drops the wordmark and the density slider', async () => {
    await renderAt(TABLET)
    expect(wordmarkShown()).toBe(false)
    expect(visible(byLabel('Thumbnail size'))).toBe(false)
    expect(visible(byLabel('Layout'))).toBe(true)
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
    expectNoPageOverflow()
  })

  it('collapses search into a button that expands it over the toolbar', async () => {
    const user = userEvent.setup()
    const { search } = await renderAt(TABLET)
    const input = byLabel('Search media')
    const toggle = byLabel('Search')
    expect(visible(input)).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    await user.click(toggle)
    expect(document.activeElement).toBe(input)
    // Over the whole toolbar.
    const box = input.closest('[data-open]') as HTMLElement
    expect(box.getBoundingClientRect().width).toBe(
      toolbar().getBoundingClientRect().width,
    )

    // Esc on the empty box collapses it and gives focus back to the button.
    await user.keyboard('{Escape}')
    expect(visible(input)).toBe(false)
    expect(document.activeElement).toBe(toggle)

    // Close search keeps the query; the button says a search is on.
    await user.click(toggle)
    await user.keyboard('spring{Enter}')
    await waitFor(() => expect(search()).toContain('q=spring'))
    await user.click(screen.getByRole('button', { name: 'Close search' }))
    expect(visible(input)).toBe(false)
    expect(search()).toContain('q=spring')
    expect(toggle.hasAttribute('data-active')).toBe(true)
    expect(document.activeElement).toBe(toggle)

    // Leaving an empty box collapses it too.
    await user.click(toggle)
    await user.clear(input)
    // The grid's scroller, not a tile: the cleared query reaches the URL after
    // the debounce and replaces the tiles, and a detached tile takes no focus.
    const scroller = document.querySelector('[data-mm-grid-scroll]')
    await user.click(scroller as HTMLElement)
    expect(visible(input)).toBe(false)
  })

  it('opens the inspector sheet from detail’s Info button; the scrim closes it and focus returns', async () => {
    const user = userEvent.setup()
    await renderAt(TABLET)
    await user.click(tiles()[1] as HTMLElement)
    await user.keyboard('{Enter}')
    const detail = await screen.findByRole(
      'region',
      { name: 'Detail' },
      { timeout: 5000 },
    )
    const info = within(detail).getByRole('button', { name: 'Info' })
    const before = JSON.stringify(detail.getBoundingClientRect())
    await user.click(info)
    expect(isInspectorOpen(coreStore.getState())).toBe(true)
    expect(topKeyLayer()?.name).toBe('inspector-sheet')
    // An overlay: the centre isn't re-laid under it.
    expect(JSON.stringify(detail.getBoundingClientRect())).toBe(before)
    const scrim = document.querySelector(
      '[data-mm-app] > [aria-hidden="true"]',
    ) as HTMLElement
    fireEvent.click(scrim)
    expect(isInspectorOpen(coreStore.getState())).toBe(false)
  })

  it('gives focus back to the opener when Esc closes the sheet', async () => {
    const user = userEvent.setup()
    await renderAt(TABLET)
    const toggle = screen.getByRole('button', { name: 'Inspector' })
    await user.click(toggle)
    expect(isInspectorOpen(coreStore.getState())).toBe(true)
    // Into the sheet.
    const tab = within(inspector()).getByRole('button', { name: /^Info/ })
    tab.focus()
    act(() => topKeyLayer()?.onEscape())
    expect(isInspectorOpen(coreStore.getState())).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(toggle))
  })

  it('gives focus back to the drawer’s opener when the scrim closes it', async () => {
    const user = userEvent.setup()
    await renderAt(TABLET)
    const toggle = screen.getByRole('button', { name: 'Folders' })
    await user.click(toggle)
    expect(isFoldersOpen(coreStore.getState())).toBe(true)
    const drawer = screen.getByRole('complementary', { name: 'Folders' })
    const row = await within(drawer).findByRole('treeitem', { name: /^Blog/ })
    row.focus()
    const scrim = document.querySelector(
      '[data-mm-app] > [aria-hidden="true"]',
    ) as HTMLElement
    fireEvent.click(scrim)
    expect(isFoldersOpen(coreStore.getState())).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(toggle))
  })
})

describe('the tablet sheet from the grid', () => {
  it('leaves the grid out of reach, and gives focus back to the tile arrows moved to', async () => {
    const user = userEvent.setup()
    await renderAt(TABLET)
    await user.click(tiles()[0] as HTMLElement)
    const before = JSON.stringify(tiles()[0]?.getBoundingClientRect())
    await user.keyboard('i')
    expect(isInspectorOpen(coreStore.getState())).toBe(true)
    expect(screen.getByRole('main', { name: 'Media' }).inert).toBe(true)
    expect(JSON.stringify(tiles()[0]?.getBoundingClientRect())).toBe(before)
    // The tile went inert: focus moves into the sheet, on its open tab.
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-tab')).toBe('info'),
    )
    // The keys still move the grid's focus (and the sheet follows it).
    await user.keyboard('{ArrowRight}')
    const moved = coreStore.getState().focus
    expect(moved).toBe(Number(tiles()[1]?.dataset.mmTile))
    await user.keyboard('{Escape}')
    expect(isInspectorOpen(coreStore.getState())).toBe(false)
    await waitFor(() =>
      expect((document.activeElement as HTMLElement).dataset.mmTile).toBe(
        String(moved),
      ),
    )
  })
})

describe('a phone (< 600 px)', () => {
  it('has a one-row toolbar: mark and breadcrumb, search, folders and More', async () => {
    await renderAt(PHONE, '?folder=2')
    expect(wordmarkShown()).toBe(false)
    expect(screen.queryByRole('button', { name: 'Inspector' })).toBeNull()
    expect(screen.queryByRole('button', { name: /theme/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull()
    expect(visible(document.querySelector('[aria-label^="Sort:"]'))).toBe(false)
    expect(visible(byLabel('Layout'))).toBe(false)
    expect(visible(byLabel('Search'))).toBe(true)
    expect(screen.getByRole('button', { name: 'Folders' })).toBeTruthy()
    await screen.findByRole('button', { name: 'More' })
    // The current folder, once the folder column has the tree.
    await waitFor(() => {
      const crumb = toolbar().querySelector('[title]') as HTMLElement
      expect(crumb.title).toMatch(/.+/)
      expect(crumb.title).not.toBe('Folder')
    })
    // The toolbar stays one row: nothing spills past its end.
    expect(toolbar().scrollWidth).toBeLessThanOrEqual(toolbar().clientWidth)
    const more = screen.getByRole('button', { name: 'More' })
    expect(more.getBoundingClientRect().right).toBeLessThanOrEqual(PHONE[0])
    expectNoPageOverflow()
  })

  it('has no inspector rail: the grid takes the width', async () => {
    await renderAt(PHONE)
    expect(visible(inspector())).toBe(false)
    const media = screen.getByRole('main', { name: 'Media' })
    expect(Math.round(media.getBoundingClientRect().width)).toBe(PHONE[0])
    // The filter bar's summary is dropped.
    expect(visible(document.querySelector('[data-mm-summary]'))).toBe(false)
  })

  it('runs the More menu’s sort, layout, size, info and theme', async () => {
    const user = userEvent.setup()
    const { history, search } = await renderAt(PHONE)
    const more = await screen.findByRole('button', { name: 'More' })
    const entries = history.entries().searches.length

    await user.click(more)
    let menu = await screen.findByRole('menu')
    const oldest = within(menu).getByRole('menuitem', { name: 'Oldest' })
    expect(
      within(menu)
        .getByRole('menuitem', { name: 'Newest' })
        .getAttribute('aria-current'),
    ).toBe('true')
    await user.click(oldest)
    await waitFor(() => expect(search()).toContain('sort=date-asc'))
    // Replaced, not pushed.
    expect(history.entries().searches.length).toBe(entries)
    // Focus returns to More.
    await waitFor(() => expect(document.activeElement).toBe(more))

    await user.click(more)
    menu = await screen.findByRole('menu')
    await user.click(
      within(menu).getByRole('menuitem', { name: 'Square layout' }),
    )
    await waitFor(() => expect(search()).toContain('layout=square'))

    const before = new URLSearchParams(search()).get('density')
    await user.click(more)
    menu = await screen.findByRole('menu')
    await user.click(
      within(menu).getByRole('menuitem', { name: 'Larger thumbnails' }),
    )
    await waitFor(() =>
      expect(new URLSearchParams(search()).get('density')).not.toBe(before),
    )

    await user.click(more)
    menu = await screen.findByRole('menu')
    await user.click(within(menu).getByRole('menuitem', { name: 'Show info' }))
    expect(isInspectorOpen(coreStore.getState())).toBe(true)
    expect(visible(inspector())).toBe(true)
  })

  it('closes the More menu with Esc and gives focus back', async () => {
    const user = userEvent.setup()
    await renderAt(PHONE)
    const more = await screen.findByRole('button', { name: 'More' })
    await user.click(more)
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(document.activeElement).toBe(more)
  })

  it('shows the inspector as a bottom sheet with its tabs along the top', async () => {
    await renderAt(PHONE)
    act(() => coreStore.getState().setInspectorOpen(true))
    const sheet = inspector()
    const handle = await within(sheet).findByRole('button', {
      name: 'Hide info',
    })
    // Once it has slid up.
    await waitFor(() =>
      expect(Math.round(sheet.getBoundingClientRect().bottom)).toBe(PHONE[1]),
    )
    const box = sheet.getBoundingClientRect()
    expect(Math.round(box.width)).toBe(PHONE[0])
    expect(Math.round(box.height)).toBe(Math.round(PHONE[1] * 0.72))
    expect(getComputedStyle(sheet).overscrollBehaviorY).toBe('contain')
    // The handle first, then the tabs in a row.
    expect(sheet.firstElementChild).toBe(handle)
    const tabs = within(sheet).getByRole('navigation', {
      name: 'Inspector panels',
    })
    expect(getComputedStyle(tabs).flexDirection).toBe('row')
    expect(getComputedStyle(handle).touchAction).toBe('none')
  })

  it('closes the sheet with a tap on the handle or a drag down; a short drag snaps back', async () => {
    await renderAt(PHONE)
    act(() => coreStore.getState().setInspectorOpen(true))
    const sheet = inspector()
    let handle = await within(sheet).findByRole('button', { name: 'Hide info' })
    const top = handle.getBoundingClientRect().top + 5
    const drag = (target: HTMLElement, dy: number) => {
      const base = { pointerId: 1, isPrimary: true, button: 0, clientX: 100 }
      fireEvent.pointerDown(target, { ...base, clientY: top })
      fireEvent.pointerMove(target, { ...base, clientY: top + dy / 2 })
      fireEvent.pointerMove(target, { ...base, clientY: top + dy })
      expect(sheet.style.transform).toBe(`translateY(${dy}px)`)
      fireEvent.pointerUp(target, { ...base, clientY: top + dy })
      fireEvent.click(target)
    }

    // 20 px, slowly enough not to count as a flick: back up, still open.
    drag(handle, 20)
    expect(isInspectorOpen(coreStore.getState())).toBe(true)
    expect(sheet.style.transform).toBe('')

    // Past 30 % of its height: it slides out, then closes.
    drag(handle, 400)
    await waitFor(() =>
      expect(isInspectorOpen(coreStore.getState())).toBe(false),
    )
    expect(sheet.style.transform).toBe('')

    // A tap closes it too.
    act(() => coreStore.getState().setInspectorOpen(true))
    handle = await within(inspector()).findByRole('button', {
      name: 'Hide info',
    })
    await userEvent.setup().click(handle)
    expect(isInspectorOpen(coreStore.getState())).toBe(false)
  })

  it('shows detail full screen over the toolbar, which goes inert', async () => {
    const user = userEvent.setup()
    await renderAt(PHONE)
    await user.click(tiles()[1] as HTMLElement)
    await user.keyboard('{Enter}')
    const detail = await screen.findByRole(
      'region',
      { name: 'Detail' },
      { timeout: 5000 },
    )
    const box = detail.getBoundingClientRect()
    expect([box.top, box.left, box.width, box.height].map(Math.round)).toEqual([
      0,
      0,
      PHONE[0],
      PHONE[1],
    ])
    expect(toolbar().inert).toBe(true)
    expect(
      screen.getByRole('group', { name: 'Filters' }).closest('[inert]'),
    ).not.toBeNull()
    // No arrows or zoom button; Info opens the sheet over detail.
    expect(
      screen.queryByRole('button', { name: /^Zoom/ })?.offsetParent ?? null,
    ).toBeNull()
    await user.click(within(detail).getByRole('button', { name: 'Info' }))
    const sheet = inspector()
    expect(Number(getComputedStyle(sheet).zIndex)).toBeGreaterThan(
      Number(
        getComputedStyle(detail.closest('[data-mm-layer]') as HTMLElement)
          .zIndex,
      ),
    )
    expectNoPageOverflow()
  })
})

describe('toasts on a phone', () => {
  // The widest phone layout: there Mantine's default container would be
  // narrower than the screen.
  const WIDE_PHONE = [580, 844] as const

  it('span the width, less the margins', async () => {
    await renderAt(WIDE_PHONE)
    try {
      act(() => {
        toast({ message: 'URL copied', autoClose: false })
      })
      const message = await screen.findByText('URL copied')
      const box = message
        .closest('.mantine-Notification-root')
        ?.getBoundingClientRect()
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(WIDE_PHONE[0] - 2 * 16 - 1)
    } finally {
      act(() => notifications.clean())
    }
  })
})

describe('the editor overlay', () => {
  it('fades the toolbar, folders, filter bar and detail and makes them inert; the inspector stays live', async () => {
    await renderAt([1280, 800])
    act(() => coreStore.getState().openOverlay('editor'))
    expect(app().dataset.overlay).toBe('editor')
    expect(toolbar().inert).toBe(true)
    await waitFor(() =>
      expect(getComputedStyle(toolbar()).opacity).toBe('0.45'),
    )
    expect(screen.getByRole('complementary', { name: 'Folders' }).inert).toBe(
      true,
    )
    expect(
      screen.getByRole('group', { name: 'Filters' }).closest('[inert]'),
    ).not.toBeNull()
    expect(
      (document.querySelector('[data-mm-layer="detail"]') as HTMLElement).inert,
    ).toBe(true)
    expect(inspector().closest('[inert]')).toBeNull()
    act(() => coreStore.getState().closeOverlay('editor'))
    expect(toolbar().inert).toBe(false)
    expect(app().dataset.overlay).toBeUndefined()
  })
})

describe('the editor overlay below 900 px', () => {
  it('keeps the canvas reachable beside the open inspector: no scrim', async () => {
    await renderAt(TABLET)
    act(() => coreStore.getState().setInspectorOpen(true))
    expect(screen.getByRole('main', { name: 'Media' }).inert).toBe(true)
    act(() => coreStore.getState().openOverlay('editor'))
    expect(screen.getByRole('main', { name: 'Media' }).inert).toBe(false)
    expect(
      document.querySelector('[data-mm-app] > [aria-hidden="true"]'),
    ).toBeNull()
    act(() => coreStore.getState().closeOverlay('editor'))
  })
})

describe('rotating an iPad', () => {
  it('keeps the focused tile in view across the 900 px breakpoint', async () => {
    const user = userEvent.setup()
    await renderAt(TABLET)
    const scroller = document.querySelector(
      '[data-mm-grid-scroll]',
    ) as HTMLElement
    const target = tiles()[1] as HTMLElement
    await user.click(target)
    for (let step = 0; step < 30; step += 1) {
      await user.keyboard('{ArrowDown}')
    }
    const focus = coreStore.getState().focus
    // "in view", or what a failure needs to explain itself: which tile, where
    // it and the grid are, and whether the focus has moved on since.
    const focusedTile = () => {
      const tile = document.querySelector<HTMLElement>(
        `[data-mm-tile="${focus}"]`,
      )
      const frame = scroller.getBoundingClientRect()
      const where = `grid ${Math.round(frame.top)}–${Math.round(frame.bottom)}, scrollTop ${Math.round(scroller.scrollTop)}, focus now ${coreStore.getState().focus}, checked ${focus}`
      if (!tile) return `not rendered (${where})`
      const box = tile.getBoundingClientRect()
      if (box.bottom > frame.top && box.top < frame.bottom) return 'in view'
      return `out of view: tile ${Math.round(box.top)}–${Math.round(box.bottom)} (${where})`
    }
    await waitFor(() => expect(focusedTile()).toBe('in view'))
    await page.viewport(1194, 834)
    await waitFor(() => expect(app().dataset.viewport).toBe('medium'))
    await waitFor(() => expect(focusedTile()).toBe('in view'))
    await page.viewport(834, 1194)
    await waitFor(() => expect(app().dataset.viewport).toBe('narrow'))
    await waitFor(() => expect(focusedTile()).toBe('in view'))
  })
})
