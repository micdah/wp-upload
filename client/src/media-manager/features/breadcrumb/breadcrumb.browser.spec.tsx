import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { userEvent as browserUserEvent, page } from 'vitest/browser'
import { coreStore } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { urlStore } from '../../core/url/useUrlState'
import type { MockContext } from '../../mocks/context'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  pollRevNow,
  renderLibrary,
} from '../../test/renderLibrary'

// The toolbar's folder breadcrumb: the path from the tree cache, its
// segments opening folders with a URL replace, the "…" menu of a collapsed
// path, the special folders, and a toolbar that never wraps.

failOnReactWarnings()

afterEach(async () => {
  cleanupLibrary()
  await page.viewport(1280, 800)
})

const SPRING = '?folder=7' // Blog › 2026 › Spring campaign

function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Folder path' })
}

function toolbar(): HTMLElement {
  return document.querySelector('[data-mm-app] > header') as HTMLElement
}

/** The segments' text, "…" included, in order. */
function segments(): string[] {
  return within(nav())
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '')
}

function current(): HTMLElement {
  const element = nav().querySelector<HTMLElement>('[aria-current="page"]')
  if (!element) throw new Error('No current segment')
  return element
}

function historyLength(library: {
  history: { entries(): { searches: string[] } }
}) {
  return library.history.entries().searches.length
}

/** Five folders under Spring campaign; returns the deepest one's id. */
function deepFolders(mock: MockContext): number {
  let parent = 7
  for (const name of [
    'Week one highlights',
    'Hero images',
    'Selected for print',
    'Final approved versions',
    'Large',
  ]) {
    parent = mock.library.createFolder({ name, parent }).folder.id
  }
  return parent
}

async function openDeepFolder(mock: MockContext): Promise<void> {
  const id = deepFolders(mock)
  act(() => urlStore().navigate({ folder: id }))
  await waitFor(
    () => {
      pollRevNow()
      expect(current().textContent).toBe('Large')
    },
    { timeout: 5000 },
  )
}

describe('the folder breadcrumb', () => {
  it('shows All files, the ancestors as buttons and the current folder', async () => {
    await renderLibrary({ search: SPRING })
    await waitFor(() =>
      expect(segments()).toEqual([
        'All files',
        'Blog',
        '2026',
        'Spring campaign',
      ]),
    )
    expect(nav().querySelector('ol')).not.toBeNull()
    const buttons = within(nav()).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual([
      'All files',
      'Blog',
      '2026',
    ])
    expect(current().textContent).toBe('Spring campaign')
    expect(current().tagName).not.toBe('BUTTON')
    // iPad rules: chrome without a text selection, tap-friendly buttons.
    expect(nav().closest('[data-mm-no-select]')).not.toBeNull()
    for (const button of buttons) {
      expect(getComputedStyle(button).touchAction).toBe('manipulation')
      expect(getComputedStyle(button).userSelect).not.toBe('none')
    }
  })

  it('opens an ancestor with a URL replace, announces it and keeps focus in the path', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary({ search: SPRING })
    const blog = await within(nav()).findByRole('button', { name: 'Blog' })
    const heard: string[] = []
    const unsubscribe = subscribeAnnouncements((message) => heard.push(message))
    const length = historyLength(library)

    await user.click(blog)
    expect(library.search()).toContain('folder=4')
    expect(historyLength(library)).toBe(length)
    await waitFor(() => expect(segments()).toEqual(['All files', 'Blog']))
    expect(current().textContent).toBe('Blog')
    await waitFor(() => expect(document.activeElement).toBe(current()))
    expect(heard).toContain('Showing “Blog”')

    // The keyboard reaches it in the toolbar's order.
    const allFiles = within(nav()).getByRole('button', { name: 'All files' })
    allFiles.focus()
    await user.keyboard('{Enter}')
    expect(library.search()).not.toContain('folder=')
    expect(historyLength(library)).toBe(length)
    await waitFor(() => expect(segments()).toEqual(['All files']))
    expect(heard).toContain('Showing All files')
    unsubscribe()
  })

  it('collapses a long path into a "…" menu of the hidden ancestors', async () => {
    const user = userEvent.setup()
    await page.viewport(1024, 768)
    const library = await renderLibrary({ search: SPRING })
    await openDeepFolder(library.mock)

    const more = within(nav()).getByRole('button', {
      name: 'Show hidden folders',
    })
    const shown = segments()
    expect(shown[0]).toBe('All files')
    expect(shown.at(-1)).toBe('Large')
    expect(shown).toContain('…')
    // The list fits: nothing spills, and the toolbar is one row.
    const list = nav().querySelector('ol') as HTMLElement
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
    expect(toolbar().scrollWidth).toBeLessThanOrEqual(toolbar().clientWidth)

    await user.click(more)
    const menu = await screen.findByRole('menu')
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent)
    // Exactly the ancestors the path doesn't show, top down.
    const all = [
      'Blog',
      '2026',
      'Spring campaign',
      'Week one highlights',
      'Hero images',
      'Selected for print',
      'Final approved versions',
    ]
    expect(items.length).toBeGreaterThan(0)
    expect(items).toEqual(all.slice(0, items.length))
    expect(shown.slice(2, -1)).toEqual(all.slice(items.length))

    // Esc closes the menu and gives focus back to "…".
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(more))

    const length = historyLength(library)
    await user.click(more)
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: 'Blog',
      }),
    )
    expect(library.search()).toContain('folder=4')
    expect(historyLength(library)).toBe(length)
    await waitFor(() => expect(segments()).toEqual(['All files', 'Blog']))
    await waitFor(() => expect(document.activeElement).toBe(current()))
  })

  it('shows All files, Uncategorized and Trash as a single segment', async () => {
    for (const [search, name] of [
      ['', 'All files'],
      ['?folder=0', 'Uncategorized'],
      ['?folder=trash', 'Trash'],
    ] as const) {
      await renderLibrary({ search, waitForGrid: false })
      await waitFor(() => expect(segments()).toEqual([name]))
      expect(current().textContent).toBe(name)
      expect(within(nav()).queryAllByRole('button')).toEqual([])
      cleanupLibrary()
    }
  })

  it('falls back to "Folder" under All files for a folder the tree lacks', async () => {
    await renderLibrary({
      search: '?folder=999',
      waitForGrid: false,
    })
    await screen.findByRole('tree', {}, { timeout: 5000 })
    await waitFor(() => expect(segments()).toEqual(['All files', 'Folder']))
    expect(
      within(nav()).getByRole('button', { name: 'All files' }),
    ).toBeTruthy()
  })

  it('shows All files only without FileBird', async () => {
    await renderLibrary({
      search: SPRING,
      scenario: 'no-filebird',
      waitForGrid: false,
    })
    await waitFor(() => expect(segments()).toEqual(['All files']))
    expect(screen.queryByRole('button', { name: 'Folders' })).toBeNull()
  })

  it('shows the browsed folder in detail mode; an ancestor leaves detail', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary({ search: SPRING })
    await within(nav()).findByRole('button', { name: 'Blog' })
    await user.click(screen.getAllByRole('gridcell')[0] as HTMLElement)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(library.search()).toContain('item='))
    expect(segments()).toEqual(['All files', 'Blog', '2026', 'Spring campaign'])

    await user.click(within(nav()).getByRole('button', { name: '2026' }))
    // Leaving the pushed detail entry goes back, then replaces.
    act(() => library.history.flush())
    await waitFor(() => {
      expect(library.search()).not.toContain('item=')
      expect(library.search()).toContain('folder=6')
    })
    expect(segments()).toEqual(['All files', 'Blog', '2026'])
  })

  it('never wraps the toolbar, with the folder column open, from 900 to 1199 px', async () => {
    const library = await renderLibrary({ search: SPRING })
    await openDeepFolder(library.mock)
    for (const width of [900, 960, 1024, 1100, 1199, 1280]) {
      await page.viewport(width, 800)
      await waitFor(() =>
        expect(document.querySelector('[data-mm-app]')).toHaveProperty(
          'dataset.folders',
          'open',
        ),
      )
      await waitFor(() => {
        const list = nav().querySelector('ol') as HTMLElement
        expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
        expect(toolbar().scrollWidth).toBeLessThanOrEqual(toolbar().clientWidth)
      })
      // One row: every control sits in the toolbar's height.
      const bar = toolbar().getBoundingClientRect()
      for (const child of toolbar().children) {
        const box = child.getBoundingClientRect()
        if (box.width === 0) continue
        expect(box.top).toBeGreaterThanOrEqual(bar.top)
        expect(box.bottom).toBeLessThanOrEqual(bar.bottom)
      }
      // The first and the last segment stay.
      expect(segments()[0]).toBe('All files')
      expect(segments().at(-1)).toBe('Large')
    }
    // Wide again: the whole path comes back.
    await page.viewport(1920, 1000)
    await waitFor(() => expect(segments()).not.toContain('…'))
  })

  it('expands again when another toolbar control gives room back', async () => {
    const library = await renderLibrary({ search: SPRING })
    await openDeepFolder(library.mock)
    await page.viewport(1920, 1000)
    await waitFor(() => expect(segments()).not.toContain('…'))
    const whole = segments()

    // Something in the centre takes most of the room (as the search field
    // opening does below 900 px), then gives it back.
    const slot = toolbar().querySelector('[data-slot="center"]') as HTMLElement
    const centre = slot.parentElement as HTMLElement
    const room =
      nav().getBoundingClientRect().width +
      centre.getBoundingClientRect().width -
      slot.getBoundingClientRect().width
    const spacer = document.createElement('div')
    // Leaves the path 300 px.
    spacer.style.cssText = `flex: none; width: ${room - 300}px; height: 1px`
    slot.append(spacer)
    await waitFor(() => expect(segments()).toContain('…'))
    const list = nav().querySelector('ol') as HTMLElement
    expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)

    spacer.remove()
    await waitFor(() => expect(segments()).toEqual(whole))
  })

  it('keeps the toolbar breadcrumb on a tablet, in one row', async () => {
    await page.viewport(834, 1194)
    const library = await renderLibrary({ search: SPRING })
    await waitFor(() => expect(coreStore.getState().viewport).toBe('narrow'))
    await openDeepFolder(library.mock)
    await waitFor(() => {
      const list = nav().querySelector('ol') as HTMLElement
      expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
      expect(toolbar().scrollWidth).toBeLessThanOrEqual(toolbar().clientWidth)
    })
    const bar = toolbar().getBoundingClientRect()
    for (const child of toolbar().children) {
      const box = child.getBoundingClientRect()
      if (box.width === 0) continue
      expect(box.bottom).toBeLessThanOrEqual(bar.bottom)
    }
    expect(segments()[0]).toBe('All files')
    expect(segments().at(-1)).toBe('Large')
  })

  it('is reached with Shift+Tab from search, at the nearest ancestor', async () => {
    await renderLibrary({ search: SPRING })
    await within(nav()).findByRole('button', { name: '2026' })
    screen.getByRole('searchbox', { name: 'Search media' }).focus()
    await browserUserEvent.keyboard('{Shift>}{Tab}{/Shift}')
    expect(document.activeElement).toBe(
      within(nav()).getByRole('button', { name: '2026' }),
    )
  })

  it('leaves the phone its own breadcrumb', async () => {
    await page.viewport(390, 844)
    await renderLibrary({ search: SPRING })
    await waitFor(() => expect(coreStore.getState().viewport).toBe('phone'))
    expect(screen.queryByRole('navigation', { name: 'Folder path' })).toBeNull()
  })
})
