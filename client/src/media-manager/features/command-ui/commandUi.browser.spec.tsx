import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { canUndo } from '../../core/ui/toast'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  pollRevNow,
  renderLibrary,
} from '../../test/renderLibrary'
import { settled } from '../../test/settle'

// The `?` sheet and the Mod+K palette in Chromium, through the
// whole app over the fake library (93 items and 16 folders):
// keys go through the real keymap, choices through the real commands.

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  act(() => notifications.clean())
})

// As in detail.browser.spec.tsx: Vitest's iframe crashes on a keyboard-
// opened view transition; the update runs the same way without the API.
const startViewTransition: unknown = Reflect.get(
  document,
  'startViewTransition',
)
beforeAll(() => {
  Reflect.set(document, 'startViewTransition', undefined)
})
afterAll(() => {
  Reflect.set(document, 'startViewTransition', startViewTransition)
})

type User = ReturnType<typeof userEvent.setup>

function tileOf(id: number): HTMLElement {
  const tile = document.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`)
  if (!tile) throw new Error(`tile ${id} isn't rendered`)
  return tile
}

function firstTile(): HTMLElement {
  const [tile] = screen.getAllByRole('gridcell')
  if (!tile) throw new Error('no tiles')
  return tile
}

async function closed(): Promise<void> {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

// ---- Sheet --------------------------------------------------------------------------

async function openSheet(user: User): Promise<HTMLElement> {
  await user.keyboard('?')
  return screen.findByRole(
    'dialog',
    { name: 'Keyboard shortcuts' },
    { timeout: 5000 },
  )
}

/** The row of the sheet whose label is `label`, as "label: keys". */
function sheetRow(sheet: HTMLElement, label: string | RegExp): HTMLElement {
  const term = within(sheet).getByText(label, { selector: 'dt' })
  const row = term.parentElement
  if (!row) throw new Error('no row')
  return row
}

function kbds(element: HTMLElement): string[] {
  return [...element.querySelectorAll('kbd')].map(
    (kbd) => kbd.textContent ?? '',
  )
}

describe('the ? sheet', () => {
  it('opens with ?, lists the keymap in groups, closes with Esc and returns focus', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const tile = firstTile()
    await user.click(tile)
    expect(document.activeElement).toBe(tile)

    const sheet = await openSheet(user)
    expect(sheet.getAttribute('aria-modal')).toBe('true')

    const groups = within(sheet)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent)
    expect(groups).toEqual([
      'Navigate',
      'View',
      'Select',
      'Panels',
      'Files',
      'Edit',
      'Folders',
      'General',
      'Mouse',
    ])
    // One row per action with all its chords, the hidden ones included.
    expect(kbds(sheetRow(sheet, 'Move focus'))).toEqual(['←', '→', '↑', '↓'])
    expect(sheetRow(sheet, 'Move focus').textContent).toContain('or')
    expect(kbds(sheetRow(sheet, 'Page up / down'))).toEqual(['PgUp', 'PgDn'])
    // Detail-only keys say so.
    const back = sheetRow(sheet, /^Back to grid/)
    expect(back.textContent).toContain('(detail)')
    expect(kbds(back)).toEqual(['Esc', 'G'])
    // Ctrl off a Mac (the browser here is on Linux).
    expect(kbds(sheetRow(sheet, 'Command palette'))).toEqual(['Ctrl', 'K'])
    // The trash feature's Backspace aliases join the Delete rows.
    expect(kbds(sheetRow(sheet, 'Move to Trash'))).toEqual(['Del', 'Backspace'])
    expect(kbds(sheetRow(sheet, 'Delete permanently…'))).toEqual([
      'Shift',
      'Del',
      'Shift',
      'Backspace',
    ])
    // FileBird is active: the folder keys and the drag row show.
    expect(kbds(sheetRow(sheet, 'New folder'))).toEqual(['N'])
    expect(within(sheet).getByText('Drag tiles onto a folder')).toBeTruthy()
    expect(
      within(sheet).getByText(/work on US and Danish keyboards/),
    ).toBeTruthy()

    // Keys inside never reach the keymap: F doesn't hide the folders.
    const foldersOpen = coreStore.getState().panels
    await user.keyboard('f')
    expect(coreStore.getState().panels).toEqual(foldersOpen)

    await user.keyboard('{Escape}')
    await closed()
    await waitFor(() => expect(document.activeElement).toBe(tile))
  })

  it('closes with ? as well', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.click(firstTile())
    await openSheet(user)
    await user.keyboard('?')
    await closed()
  })

  it('leaves the folder keys out without FileBird', async () => {
    const user = userEvent.setup()
    await renderLibrary({ scenario: 'no-filebird' })
    await user.click(firstTile())
    const sheet = await openSheet(user)
    expect(within(sheet).queryByText('Folders', { selector: 'h3' })).toBeNull()
    expect(within(sheet).queryByText('Drag tiles onto a folder')).toBeNull()
  })

  it('switches to the palette with Mod+K', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.click(firstTile())
    await openSheet(user)
    await user.keyboard('{Control>}k{/Control}')
    await screen.findByRole('combobox', {
      name: 'Search actions, folders and media',
    })
    expect(
      screen.queryByRole('dialog', { name: 'Keyboard shortcuts' }),
    ).toBeNull()
  })
})

// ---- Palette ------------------------------------------------------------------------

async function openPalette(user: User): Promise<HTMLInputElement> {
  await user.keyboard('{Control>}k{/Control}')
  const input = (await screen.findByRole(
    'combobox',
    { name: 'Search actions, folders and media' },
    { timeout: 5000 },
  )) as HTMLInputElement
  await waitFor(() => expect(document.activeElement).toBe(input))
  return input
}

function palette(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Command palette' })
}

function activeOption(input: HTMLInputElement): HTMLElement | null {
  const id = input.getAttribute('aria-activedescendant')
  return id ? document.getElementById(id) : null
}

function options(): string[] {
  return within(palette())
    .queryAllByRole('option')
    .map((option) => option.textContent ?? '')
}

describe('the Mod+K palette', () => {
  it('opens on the field with suggestions, moves with ↑/↓ and Tab, closes with Mod+K', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const tile = firstTile()
    await user.click(tile)
    const input = await openPalette(user)

    expect(palette().getAttribute('aria-modal')).toBe('true')
    expect(input.getAttribute('aria-autocomplete')).toBe('list')
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(input.getAttribute('aria-controls')).toBe(
      within(palette()).getByRole('listbox').id,
    )
    // Suggestions: common actions, then the top folders.
    expect(within(palette()).getByText('Actions')).toBeTruthy()
    expect(within(palette()).getByText('Go to folder')).toBeTruthy()
    expect(options()).toContain('Keyboard shortcuts?')
    expect(
      options().filter((text) => text.startsWith('All files')),
    ).toHaveLength(1)

    const first = activeOption(input)
    expect(first?.getAttribute('aria-selected')).toBe('true')
    await user.keyboard('{ArrowDown}')
    const second = activeOption(input)
    expect(second).not.toBe(first)
    await user.keyboard('{ArrowUp}')
    expect(activeOption(input)).toBe(first)
    await user.keyboard('{Tab}')
    expect(activeOption(input)).toBe(second)
    expect(document.activeElement).toBe(input)
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(activeOption(input)).toBe(first)
    // ↑ from the first wraps to the last.
    await user.keyboard('{ArrowUp}')
    expect(activeOption(input)?.textContent).toBe(options().at(-1))

    await user.keyboard('{Control>}k{/Control}')
    await closed()
    await waitFor(() => expect(document.activeElement).toBe(tile))
  })

  it('runs an action after closing: “larg” → Larger thumbnails', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary()
    await user.click(firstTile())
    const input = await openPalette(user)
    await user.type(input, 'larg')
    const active = activeOption(input)
    expect(active?.textContent).toMatch(/^Larger thumbnails/)
    expect(active?.querySelector('mark')?.textContent).toBe('Larg')
    await user.keyboard('{Enter}')
    await closed()
    await waitFor(() => expect(library.search()).toContain('density=3'))
  })

  it('writes URL state for palette-only actions (replace)', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary()
    await user.click(firstTile())
    const before = library.history.entries().searches.length
    const input = await openPalette(user)
    await user.type(input, 'filter: video')
    expect(activeOption(input)?.textContent).toBe('Filter: Video')
    await user.keyboard('{Enter}')
    await closed()
    await waitFor(() => expect(library.search()).toContain('type=video'))
    expect(library.history.entries().searches.length).toBe(before)

    // Clear filters is offered now.
    const again = await openPalette(user)
    await user.type(again, 'clear')
    expect(activeOption(again)?.textContent).toBe('Clear filters')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(library.search()).not.toContain('type='))
  })

  it('goes to a folder: its parent path is the hint, ?folder= is replaced', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary()
    await user.click(firstTile())
    const input = await openPalette(user)
    await user.type(input, 'spring')
    const option = within(palette()).getByRole('option', {
      name: /^Spring campaign/,
    })
    expect(option.textContent).toContain('Blog / 2026')
    expect(activeOption(input)).toBe(option)
    await user.keyboard('{Enter}')
    await closed()
    await waitFor(() => expect(library.search()).toContain('folder=7'))
  })

  it('opens a media item the filters hide: clears them, then detail mode', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary({ search: '?type=video' })
    await user.click(firstTile())
    const input = await openPalette(user)
    await user.type(input, 'annual report')
    // Media results come after the debounce, with a thumbnail or icon.
    const option = await within(palette()).findByRole(
      'option',
      { name: /^annual-report-2025/ },
      { timeout: 5000 },
    )
    expect(option.textContent).toContain('annual-report-2025.pdf · Archive')
    await user.click(option)
    await closed()
    await waitFor(() => expect(library.search()).toContain('item=1089'))
    expect(library.search()).not.toContain('type=')
    await waitFor(() => expect(tileOf(1089)).toBeTruthy())
  })

  it('says when nothing matches', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.click(firstTile())
    const input = await openPalette(user)
    await user.type(input, 'zzqqxx')
    expect(
      await within(palette()).findByText(
        'No matches for “zzqqxx”',
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy()
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.hasAttribute('aria-activedescendant')).toBe(false)
  })

  it('offers Move to Trash and Delete permanently… only with a target; Remove from folder stays', async () => {
    const user = userEvent.setup()
    await renderLibrary({ scenario: 'trash', search: '?folder=7' })
    const isDelete = (text: string) =>
      text.startsWith('Delete') || text.startsWith('Move to Trash')
    const input = await openPalette(user)
    await user.type(input, 'delete')
    expect(options().some(isDelete)).toBe(false)
    await user.keyboard('{Escape}')
    await closed()

    await user.click(firstTile())
    const again = await openPalette(user)
    await user.type(again, 'delete')
    const offered = (label: string) =>
      options().some((text) => text.startsWith(label))
    expect(offered('Move to Trash')).toBe(true)
    expect(offered('Delete permanently…')).toBe(true)
    await user.clear(again)
    await user.type(again, 'remove from')
    expect(offered('Remove from folder')).toBe(true)
  })

  it('with the Trash off, offers Delete permanently… but not Move to Trash', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.click(firstTile())
    const input = await openPalette(user)
    await user.type(input, 'trash')
    expect(options().some((text) => text.startsWith('Move to Trash'))).toBe(
      false,
    )
    await user.clear(input)
    await user.type(input, 'delete perm')
    expect(
      options().some((text) => text.startsWith('Delete permanently…')),
    ).toBe(true)
  })
})

describe('Undo after its toast has closed', () => {
  type Library = Awaited<ReturnType<typeof renderLibrary>>

  /** Moves a tile that isn't in Press kit there, and dismisses the toast. */
  async function moveToPressKit(user: User, library: Library) {
    const tile = [
      ...document.querySelectorAll<HTMLElement>('[data-mm-tile]'),
    ].find(
      (candidate) =>
        library.mock.library.item(Number(candidate.dataset.mmTile))?.folder !==
        15,
    ) as HTMLElement
    const id = Number(tile.dataset.mmTile)
    const before = library.mock.library.item(id)?.folder
    await user.click(tile)
    await user.keyboard('m')
    const dialog = await screen.findByRole('dialog', {}, { timeout: 5000 })
    await user.keyboard('press')
    await waitFor(() =>
      expect(
        within(dialog).getByRole('option', { selected: true }).textContent,
      ).toMatch(/^Press kit/),
    )
    await user.keyboard('{Enter}')
    const message = await screen.findByText('Moved 1 item to “Press kit”')
    expect(library.mock.library.item(id)?.folder).toBe(15)
    const toast = message.closest('.mantine-Notification-root') as HTMLElement
    await user.click(within(toast).getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(toast.isConnected).toBe(false))
    return { id, before }
  }

  it('Ctrl+Z still reverts the last change', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary()
    const { id, before } = await moveToPressKit(user, library)
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() =>
      expect(library.mock.library.item(id)?.folder).toBe(before),
    )
  })

  it('is retired when someone else moves that item, once the app sees it', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary()
    const { id } = await moveToPressKit(user, library)
    expect(canUndo()).toBe(true)
    // pollRevNow() joins a rev poll still in flight, which may have left
    // before the change.
    await settled()
    library.mock.library.assign(16, [id])
    pollRevNow()
    await waitFor(() => expect(canUndo()).toBe(false))
    await user.keyboard('{Control>}z{/Control}')
    expect(library.mock.library.item(id)?.folder).toBe(16)
  })

  it('the palette names it and reverts it', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary()
    const { id, before } = await moveToPressKit(user, library)
    const input = await openPalette(user)
    await user.type(input, 'undo')
    expect(activeOption(input)?.textContent).toMatch(
      /^Undo: Moved 1 item to “Press kit”/,
    )
    await user.keyboard('{Enter}')
    await closed()
    await waitFor(() =>
      expect(library.mock.library.item(id)?.folder).toBe(before),
    )
  })
})
