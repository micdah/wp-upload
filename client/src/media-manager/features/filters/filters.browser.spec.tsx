import { act, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { CollectionQuery } from '../../../../../shared/library-api'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import type { MockContext } from '../../mocks/context'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { gate, settledBeforeTeardown } from '../../test/settle'
import { Count } from './Count'
import { SEARCH_DEBOUNCE_MS } from './SearchBox'

// The filter bar, search and sort in Chromium over the mock library (93
// items; 19 images without alt). Every filter is URL state written with
// replace, and keeps the selection. Counts are the faceted `controls`, or the
// folder's for an older plugin (`no-facets-controls`).

failOnReactWarnings()
afterEach(async () => {
  // A filter or sort changed last still has its refetch on the way.
  await settledBeforeTeardown()
  cleanupLibrary()
})

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

const ALL: CollectionQuery = {
  folder: 'all',
  q: null,
  type: null,
  alt: null,
  size: null,
  orient: null,
  month: null,
  sort: 'date-desc',
}

function bar(): HTMLElement {
  return screen.getByRole('group', { name: 'Filters' })
}

function chip(name: RegExp | string): HTMLElement {
  return within(bar()).getByRole('button', { name })
}

function types(): HTMLElement {
  return within(bar()).getByRole('radiogroup', { name: 'Type' })
}

function segment(name: RegExp): HTMLElement {
  return within(types()).getByRole('radio', { name })
}

/** The count shown in a control ("Images 81" → 81); NaN without one. */
function countOf(element: HTMLElement): number {
  const count = element.querySelector('[data-mm-count]')
  return count ? Number(count.textContent?.replace(/\D+/g, '')) : Number.NaN
}

function skeletons(): number {
  return bar().querySelectorAll('[data-mm-count-skeleton]').length
}

/** A folder holding one image only. */
function imagesOnlyFolder(mock: MockContext): number {
  const folder = mock.library.createFolder({ name: 'Only images', parent: 0 })
  const [image] = mock.library.collection({ ...ALL, type: 'image' }).rows
  mock.library.assign(folder.folder.id, [image as number])
  return folder.folder.id
}

async function openAddFilter(
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> {
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  await user.click(chip(/^Filter$/))
  return screen.findByRole('menu')
}

describe('the filter bar', () => {
  it('shows the type segments and Missing alt with faceted counts, and the summary', async () => {
    const { mock } = await renderLibrary()
    const { controls } = mock.library.facets(ALL)
    await waitFor(() => expect(segment(/^All/)).toBeTruthy())
    expect(controls).toBeDefined()
    expect(countOf(segment(/^All/))).toBe(93)
    expect(countOf(segment(/^Images/))).toBe(controls?.types.image)
    expect(countOf(segment(/^Video/))).toBe(controls?.types.video)
    expect(countOf(chip(/^Missing alt/))).toBe(19)
    expect(segment(/^All/).getAttribute('aria-checked')).toBe('true')
    expect(chip(/^Missing alt/).getAttribute('aria-pressed')).toBe('false')
    const summary = document.querySelector('[data-mm-summary]') as HTMLElement
    await waitFor(() =>
      expect(summary.textContent).toMatch(/^93 items · [\d.]+ (MB|GB)$/),
    )
  })

  it('hides a type with no items in the folder', async () => {
    const { mock } = await renderLibrary()
    const folder = imagesOnlyFolder(mock)
    act(() => urlStore().navigate({ folder }))
    await waitFor(() => expect(countOf(segment(/^All/))).toBe(1))
    expect(within(types()).queryByRole('radio', { name: /^Video/ })).toBeNull()
    expect(countOf(segment(/^Images/))).toBe(1)
  })

  it('filters by type (exclusive) and Missing alt in the URL, replacing the entry and keeping the selection', async () => {
    const user = userEvent.setup()
    const { history, search } = await renderLibrary()
    await user.click(screen.getAllByRole('gridcell')[0] as HTMLElement)
    const selected = [...coreStore.getState().selection]
    const entries = history.entries().searches.length

    await user.click(segment(/^Video/))
    expect(search()).toContain('type=video')
    expect(segment(/^Video/).getAttribute('aria-checked')).toBe('true')
    expect(segment(/^All/).getAttribute('aria-checked')).toBe('false')
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(2))
    // Exclusive: another type replaces it; All turns it off.
    await user.click(segment(/^Images/))
    expect(search()).toContain('type=image')
    expect(segment(/^Video/).getAttribute('aria-checked')).toBe('false')
    await user.click(segment(/^All/))
    expect(search()).not.toContain('type=')

    await user.click(chip(/^Missing alt/))
    expect(search()).toContain('alt=missing')
    await waitFor(() =>
      expect(screen.getAllByRole('gridcell')).toHaveLength(19),
    )
    expect(history.entries().searches).toHaveLength(entries)
    expect([...coreStore.getState().selection]).toEqual(selected)
  })

  it('moves and selects the type with the arrows, Home and End, without moving the grid', async () => {
    const user = userEvent.setup()
    const { search } = await renderLibrary()
    await waitFor(() => expect(segment(/^All/)).toBeTruthy())
    const radios = within(types()).getAllByRole('radio')
    // One tab stop: the checked segment.
    expect(radios.map((radio) => radio.tabIndex)).toEqual(
      radios.map((_, index) => (index === 0 ? 0 : -1)),
    )
    const gridFocus = coreStore.getState().focus
    segment(/^All/).focus()
    await user.keyboard('{ArrowRight}')
    expect(search()).toContain('type=image')
    expect(document.activeElement).toBe(segment(/^Images/))
    expect(segment(/^Images/).getAttribute('aria-checked')).toBe('true')
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(radios.at(-1))
    expect(search()).toContain('type=document')
    await user.keyboard('{ArrowRight}')
    // Wraps around to All.
    expect(search()).not.toContain('type=')
    expect(document.activeElement).toBe(segment(/^All/))
    await user.keyboard('{ArrowLeft}{Home}')
    expect(search()).not.toContain('type=')
    expect(coreStore.getState().focus).toBe(gridFocus)
  })

  it('adds size, orientation and month filters from the menu, as removable chips', async () => {
    const user = userEvent.setup()
    const { search } = await renderLibrary()
    let menu = await openAddFilter(user)
    await user.click(within(menu).getByRole('menuitem', { name: /^> 1 MB/ }))
    expect(search()).toContain('size=gt1')
    const sizeChip = chip('Remove filter: > 1 MB')

    menu = await openAddFilter(user)
    expect(
      within(menu)
        .getByRole('menuitem', { name: /^> 1 MB/ })
        .getAttribute('aria-current'),
    ).toBe('true')
    await user.click(within(menu).getByRole('menuitem', { name: /^Portrait/ }))
    expect(search()).toContain('orient=portrait')

    menu = await openAddFilter(user)
    const month = within(menu).getAllByRole('menuitem')[5] as HTMLElement
    await user.click(month)
    expect(search()).toMatch(/month=\d{4}-\d{2}/)
    expect(chip(/^Remove filter: \w+ \d{4}$/)).toBeTruthy()

    await user.click(sizeChip)
    expect(search()).not.toContain('size=')
    expect(
      within(bar()).queryByRole('button', { name: 'Remove filter: > 1 MB' }),
    ).toBeNull()
  })

  it('shows skeletons, not stale counts, while another folder’s counts load', async () => {
    const counts = gate()
    const { mock } = await renderLibrary({
      handlers: [
        http.get('*/api/library/facets', async ({ request }) => {
          if (new URL(request.url).searchParams.get('folder')) {
            await counts.held
          }
          return undefined
        }),
      ],
    })
    await waitFor(() => expect(segment(/^All/)).toBeTruthy())
    const folder = mock.library.folderTree().folders[0]?.id as number
    act(() => urlStore().navigate({ folder }))
    await waitFor(() =>
      expect(within(bar()).queryByRole('radiogroup')).toBeNull(),
    )
    counts.release()
    await waitFor(() => expect(segment(/^All/)).toBeTruthy())
  })
})

describe('faceted counts', () => {
  it('count each control with the other filters, and keep the folder’s types at 0', async () => {
    const user = userEvent.setup()
    const { mock } = await renderLibrary({
      search: '?alt=missing',
    })
    const { controls } = mock.library.facets({ ...ALL, alt: 'missing' })
    await waitFor(() => expect(countOf(segment(/^All/))).toBe(19))
    // Videos have no alt text to miss: 0, but still there.
    expect(countOf(segment(/^Video/))).toBe(0)
    expect(countOf(segment(/^Images/))).toBe(controls?.types.image)
    // Missing alt doesn't narrow its own count.
    expect(countOf(chip(/^Missing alt/))).toBe(19)

    const menu = await openAddFilter(user)
    const item = (name: RegExp) => within(menu).getByRole('menuitem', { name })
    expect(countOf(item(/^> 1 MB/))).toBe(controls?.sizes.gt1)
    expect(countOf(item(/^> 5 MB/))).toBe(controls?.sizes.gt5)
    expect(countOf(item(/^Landscape/))).toBe(controls?.orients.landscape)
    expect(countOf(item(/^Square/))).toBe(controls?.orients.square)
    // Only months with missing-alt images.
    const months = within(menu).getAllByRole('menuitem').slice(5)
    expect(months).toHaveLength(controls?.months.length ?? -1)
    expect(months.map(countOf)).toEqual(
      controls?.months.map((entry) => entry.count),
    )
  })

  it('keep the chips with count skeletons while this query’s counts load', async () => {
    const user = userEvent.setup()
    const counts = gate()
    const { mock } = await renderLibrary({
      handlers: [
        http.get('*/api/library/facets', async ({ request }) => {
          if (new URL(request.url).searchParams.get('type') === 'video') {
            await counts.held
          }
          return undefined
        }),
      ],
    })
    await waitFor(() => expect(countOf(segment(/^Images/))).toBeGreaterThan(0))
    expect(skeletons()).toBe(0)
    await user.click(segment(/^Video/))
    // The segments stay; their numbers don't.
    await waitFor(() => expect(skeletons()).toBeGreaterThan(0))
    expect(within(types()).getAllByRole('radio')).toHaveLength(5)
    expect(segment(/^Images/).textContent).toBe('Images')
    expect(chip(/^Missing alt/).textContent).toBe('Missing alt')
    counts.release()
    await waitFor(() => expect(skeletons()).toBe(0))
    const { controls } = mock.library.facets({ ...ALL, type: 'video' })
    expect(countOf(segment(/^Images/))).toBe(controls?.types.image)
    expect(countOf(chip(/^Missing alt/))).toBe(0)
  })

  it('keep a selected type, month and size visible at 0', async () => {
    const user = userEvent.setup()
    const { mock } = await renderLibrary()
    const folder = imagesOnlyFolder(mock)
    act(() =>
      urlStore().navigate({
        folder,
        type: 'video',
        month: '2001-01',
        size: 'gt5',
      }),
    )
    await waitFor(() =>
      expect(segment(/^Video/).getAttribute('aria-checked')).toBe('true'),
    )
    await waitFor(() => expect(skeletons()).toBe(0))
    expect(countOf(segment(/^Video/))).toBe(0)
    const menu = await openAddFilter(user)
    const month = within(menu).getByRole('menuitem', { name: /^January 2001/ })
    expect(month.getAttribute('aria-current')).toBe('true')
    expect(countOf(month)).toBe(0)
    const size = within(menu).getByRole('menuitem', { name: /^> 5 MB/ })
    expect(size.getAttribute('aria-current')).toBe('true')
  })

  it('fall back to the folder’s counts without controls (an older plugin)', async () => {
    const user = userEvent.setup()
    // The video query's counts stay loading for the whole test.
    const counts = gate()
    const { mock } = await renderLibrary({
      scenario: 'no-facets-controls',
      search: '?alt=missing',
      handlers: [
        http.get('*/api/library/facets', async ({ request }) => {
          if (new URL(request.url).searchParams.get('type') === 'video') {
            await counts.held
          }
          return undefined
        }),
      ],
    })
    const facets = mock.library.facets(ALL)
    expect(facets.controls).toBeUndefined()
    await waitFor(() => expect(countOf(segment(/^All/))).toBe(93))
    expect(countOf(segment(/^Video/))).toBe(facets.folder.types.video)
    expect(countOf(chip(/^Missing alt/))).toBe(19)

    // The previous query's folder counts still hold: no skeletons.
    await user.click(segment(/^Video/))
    expect(skeletons()).toBe(0)
    expect(countOf(segment(/^Images/))).toBe(facets.folder.types.image)

    const menu = await openAddFilter(user)
    // No size or orientation counts, and every month of the folder.
    expect(within(menu).getByRole('menuitem', { name: '> 1 MB' })).toBeTruthy()
    expect(
      within(menu).getByRole('menuitem', { name: 'Landscape' }),
    ).toBeTruthy()
    expect(within(menu).getAllByRole('menuitem').slice(5)).toHaveLength(
      facets.months.length,
    )
    counts.release()
  })
})

describe('Clear all', () => {
  it('shows with any filter or search, and clears them all, keeping the folder and sort', async () => {
    const user = userEvent.setup()
    const { history, search } = await renderLibrary({
      search: '?folder=all&sort=title-asc',
    })
    expect(
      within(bar()).queryByRole('button', { name: 'Clear all filters' }),
    ).toBeNull()
    act(() => urlStore().navigate({ q: 'a' }))
    const clear = chip('Clear all filters')
    act(() =>
      urlStore().navigate({
        type: 'image',
        alt: 'missing',
        size: 'gt1',
        orient: 'landscape',
        month: '2026-11',
      }),
    )
    const entries = history.entries().searches.length
    await user.click(clear)
    for (const param of ['q=', 'type=', 'alt=', 'size=', 'orient=', 'month=']) {
      expect(search()).not.toContain(param)
    }
    expect(search()).toContain('sort=title-asc')
    expect(history.entries().searches).toHaveLength(entries)
    expect(
      within(bar()).queryByRole('button', { name: 'Clear all filters' }),
    ).toBeNull()
    expect(
      screen.getByRole('searchbox', { name: 'Search media' }),
    ).toHaveProperty('value', '')
  })

  it('keeps keyboard focus in the bar, on All', async () => {
    const user = userEvent.setup()
    const { search } = await renderLibrary({
      search: '?type=video',
    })
    const clear = chip('Clear all filters')
    clear.focus()
    await user.keyboard('{Enter}')
    expect(search()).not.toContain('type=')
    await waitFor(() => expect(document.activeElement).toBe(segment(/^All/)))
  })
})

describe('search', () => {
  it('writes q 150 ms after the last keystroke, replacing the entry; Esc clears', async () => {
    const user = userEvent.setup()
    const { history, search } = await renderLibrary()
    const entries = history.entries().searches.length
    const box = screen.getByRole('searchbox', { name: 'Search media' })
    // When each keystroke and each write of q happened, measured: a busy
    // machine can only make a write later.
    const keystrokes: number[] = []
    const writes: number[] = []
    const onInput = () => keystrokes.push(performance.now())
    box.addEventListener('input', onInput)
    let q = urlStore().get().q
    const unsubscribe = urlStore().subscribe(() => {
      if (urlStore().get().q !== q) {
        q = urlStore().get().q
        writes.push(performance.now())
      }
    })
    try {
      await user.click(box)
      await user.type(box, 'drone')
      await waitFor(() => expect(search()).toContain('q=drone'))
    } finally {
      box.removeEventListener('input', onInput)
      unsubscribe()
    }
    expect(writes).not.toHaveLength(0)
    for (const at of writes) {
      const lastKeystroke = Math.max(...keystrokes.filter((key) => key <= at))
      expect(at - lastKeystroke).toBeGreaterThanOrEqual(SEARCH_DEBOUNCE_MS)
    }
    expect(history.entries().searches).toHaveLength(entries)

    await user.keyboard('{Escape}')
    expect(box).toHaveProperty('value', '')
    expect(search()).not.toContain('q=')
    // A second Esc leaves the field (the keymap blurs it).
    await user.keyboard('{Escape}')
    expect(document.activeElement).not.toBe(box)
  })

  it('writes at once on Enter, and follows q when it changes elsewhere', async () => {
    const user = userEvent.setup()
    const { search } = await renderLibrary()
    const box = screen.getByRole('searchbox', { name: 'Search media' })
    await user.type(box, '  beach   house {Enter}')
    expect(search()).toContain('q=beach+house')
    act(() => urlStore().navigate({ q: null }))
    expect(box).toHaveProperty('value', '')
    act(() => urlStore().navigate({ q: 'forest' }))
    expect(box).toHaveProperty('value', 'forest')
  })

  it('clears with the ✕ button, keeping focus in the box', async () => {
    const user = userEvent.setup()
    const { search } = await renderLibrary()
    const box = screen.getByRole('searchbox', { name: 'Search media' })
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    await user.type(box, 'drone{Enter}')
    expect(search()).toContain('q=drone')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(box).toHaveProperty('value', '')
    expect(search()).not.toContain('q=')
    expect(document.activeElement).toBe(box)
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
  })

  it('explains what matches: description, and a tooltip while focused and empty', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const box = screen.getByRole('searchbox', { name: 'Search media' })
    const hint = document.getElementById(
      box.getAttribute('aria-describedby') ?? '',
    )
    expect(hint?.textContent).toMatch(/^Every word must match/)
    expect(hint?.textContent).toMatch(/file name, path, or EXIF/)
    expect(box.getAttribute('placeholder')).toMatch(/every word/i)
    const tooltip = () =>
      screen
        .queryAllByText(/^Every word must match/)
        .filter((element) => element !== hint)
    expect(tooltip()).toEqual([])
    await user.click(box)
    await waitFor(() => expect(tooltip()).toHaveLength(1))
    await user.keyboard('d')
    await waitFor(() => expect(tooltip()).toEqual([]))
  })
})

describe('sort', () => {
  it('works from the keyboard: open, arrow to an order, Enter, focus back on the button', async () => {
    const user = userEvent.setup()
    const { search } = await renderLibrary()
    const button = screen.getByRole('button', { name: 'Sort: Newest' })
    button.focus()
    await user.keyboard('{Enter}')
    const menu = await screen.findByRole('menu')
    // The first order has focus once it opens.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe('Newest'),
    )
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement?.textContent).toBe('Oldest')
    expect(menu.contains(document.activeElement)).toBe(true)
    await user.keyboard('{Enter}')
    expect(search()).toContain('sort=date-asc')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Sort: Oldest' }),
    )
  })

  it('shows the current sort and changes it from the menu, replacing the entry', async () => {
    const user = userEvent.setup()
    const { history, search } = await renderLibrary()
    const entries = history.entries().searches.length
    const button = screen.getByRole('button', { name: 'Sort: Newest' })
    await user.click(button)
    const menu = await screen.findByRole('menu')
    expect(
      within(menu)
        .getByRole('menuitem', { name: 'Newest' })
        .getAttribute('aria-current'),
    ).toBe('true')
    await user.click(within(menu).getByRole('menuitem', { name: 'Oldest' }))
    expect(search()).toContain('sort=date-asc')
    expect(history.entries().searches).toHaveLength(entries)
    expect(screen.getByRole('button', { name: 'Sort: Oldest' })).toBeTruthy()
  })
})

describe('a crowded bar', () => {
  afterEach(async () => {
    await page.viewport(1280, 800)
  })

  it('lets the summary give way, and fades the side where chips are scrolled out of view', async () => {
    await page.viewport(720, 800)
    await renderLibrary({
      search: '?size=gt1&orient=landscape&month=2026-11',
    })
    const chips = types().parentElement as HTMLElement
    const summary = document.querySelector('[data-mm-summary]') as HTMLElement
    await waitFor(() => expect(summary.textContent).toMatch(/item/))
    // The chips' box is clipped only once the summary can't shrink further.
    await waitFor(() =>
      expect(chips.scrollWidth).toBeGreaterThan(chips.clientWidth),
    )
    expect(summary.scrollWidth).toBeGreaterThan(summary.clientWidth)
    expect(getComputedStyle(summary).textOverflow).toBe('ellipsis')
    await waitFor(() => expect(chips.dataset.clipped).toBe('end'))
    expect(getComputedStyle(chips).maskImage).toContain('linear-gradient')

    act(() => {
      chips.scrollLeft = chips.scrollWidth
    })
    await waitFor(() => expect(chips.dataset.clipped).toBe('start'))

    // Focus brings a clipped chip into view, and the fade follows.
    act(() => segment(/^All/).focus())
    await waitFor(() => expect(chips.dataset.clipped).toBe('end'))

    // Room for every chip: no fade.
    act(() => urlStore().navigate({ size: null, orient: null, month: null }))
    await page.viewport(1600, 800)
    await waitFor(() => expect(chips.dataset.clipped).toBeUndefined())
    expect(chips.scrollWidth).toBe(chips.clientWidth)
    expect(getComputedStyle(chips).maskImage).toBe('none')
  })
})

describe('chip counts', () => {
  it('shortens counts from 10,000 up, keeping the exact count in the name and tooltip', () => {
    render(
      <button type='button'>
        Missing alt <Count value={48_213} compact />
      </button>,
    )
    const button = screen.getByRole('button', { name: 'Missing alt 48,213' })
    const count = button.querySelector('[data-mm-count]') as HTMLElement
    expect(count.title).toBe('48,213')
    expect(button.querySelector('[aria-hidden]')?.textContent).toBe('48.2k')
  })

  it('keeps counts below 10,000 as they are', () => {
    render(
      <button type='button'>
        Images <Count value={9_999} compact />
      </button>,
    )
    expect(screen.getByRole('button', { name: 'Images 9,999' })).toBeTruthy()
    expect(document.querySelector('[data-mm-count]')?.textContent).toBe('9,999')
  })
})
