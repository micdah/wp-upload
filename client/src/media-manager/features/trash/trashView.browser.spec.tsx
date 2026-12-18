import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { mockNetwork } from '../../test/msw'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'

// The Trash view through the real app and the mock library's `trash`
// scenario, which starts with items 1017 and 1026 in the Trash: its tiles and
// bar, the grid's click model, the keys (Delete included), Esc, Restore,
// Delete permanently, Empty trash, and the read-only inspector.

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

const TRASHED = [1026, 1017]

function trashGrid(): HTMLElement {
  return screen.getByRole('grid', { name: 'Trash' })
}

/** The Trash view's own bar and grid (the inspector has a Restore too). */
function view(): HTMLElement {
  return screen.getByRole('region', { name: 'Trash' })
}

function trashTiles(): HTMLElement[] {
  return within(trashGrid()).getAllByRole('gridcell')
}

function idOf(tile: HTMLElement | undefined): number {
  return Number(tile?.dataset.mmTile)
}

function selectedIds(): number[] {
  return [...coreStore.getState().selection]
}

async function openTrash(search = '?folder=trash') {
  const library = await renderLibrary({
    scenario: 'trash',
    search,
    waitForGrid: false,
  })
  await screen.findByRole('grid', { name: 'Trash' }, { timeout: 5000 })
  await waitFor(() => expect(trashTiles()).toHaveLength(2))
  // Hydrated: tiles are named by their file.
  await waitFor(() =>
    expect(trashTiles()[0]?.getAttribute('aria-label')).not.toBe('Loading'),
  )
  await settled()
  return library
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

describe('the Trash view', () => {
  it('lists the trashed items, newest first, with days left and the purge notice', async () => {
    await openTrash()
    expect(trashTiles().map(idOf)).toEqual(TRASHED)
    expect(screen.getByText(/deleted permanently after 30 days/)).toBeTruthy()
    const about = trashTiles()[0]?.getAttribute('aria-describedby')
    expect(document.getElementById(about ?? '')?.textContent).toMatch(
      /days? left|Deleted today/,
    )
    // The grid's selection bar doesn't show here; the Trash bar does.
    expect(
      within(view()).getByRole('button', { name: 'Select all' }),
    ).toBeTruthy()
    expect(
      within(view()).getByRole('button', { name: 'Empty trash' }),
    ).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Selection' })).toBeNull()
  })

  it('a click focuses; Cmd/Ctrl-click, X and Shift-click select', async () => {
    await openTrash()
    const user = userEvent.setup()
    const [first, second] = trashTiles()
    await user.click(first as HTMLElement)
    expect(coreStore.getState().focus).toBe(idOf(first))
    expect(selectedIds()).toEqual([])
    await user.keyboard('x')
    expect(selectedIds()).toEqual([idOf(first)])
    await user.keyboard('{Control>}')
    await user.click(second as HTMLElement)
    await user.keyboard('{/Control}')
    expect(selectedIds().sort()).toEqual([...TRASHED].sort())
    expect(within(view()).getByText('2 selected')).toBeTruthy()
    // The grid's selection bar stays hidden in the Trash.
    expect(screen.queryByRole('group', { name: 'Selection' })).toBeNull()
    // Enter and a double-click open nothing in the Trash.
    await user.keyboard('{Enter}')
    await user.dblClick(first as HTMLElement)
    expect(urlStore().get().item).toBeNull()
    expect(coreStore.getState().overlay).toBeNull()
  })

  it('Space peeks at the focused item, read-only; Space and Esc close it, focus stays on the tile', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    const [first, second] = trashTiles()
    const name = (tile: HTMLElement | undefined) =>
      library.mock.library.item(idOf(tile))?.filename
    await user.click(first as HTMLElement)
    await user.keyboard(' ')
    const figure = await screen.findByRole('figure', {
      name: `Quick peek: ${name(first)}`,
    })
    expect(coreStore.getState().overlay).toBe('peek')
    expect(document.activeElement).toBe(first)
    // Nothing in it changes the item, and Enter isn't offered.
    expect(within(figure).queryAllByRole('button')).toEqual([])
    expect(figure.textContent).toContain('Space')
    expect(figure.textContent).not.toContain('Enter')
    await user.keyboard('{Enter}')
    expect(urlStore().get().item).toBeNull()
    expect(coreStore.getState().overlay).toBe('peek')
    // The arrows browse.
    await user.keyboard('{ArrowRight}')
    expect(
      await screen.findByRole('figure', {
        name: `Quick peek: ${name(second)}`,
      }),
    ).toBeTruthy()
    await user.keyboard(' ')
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull())
    expect(screen.queryByRole('figure', { name: /^Quick peek/ })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(second))

    // Esc closes it before it clears anything or leaves the Trash.
    await user.keyboard(' ')
    await screen.findByRole('figure', { name: `Quick peek: ${name(second)}` })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull())
    expect(urlStore().get().folder).toBe('trash')
    expect(coreStore.getState().focus).toBe(idOf(second))
    expect(document.activeElement).toBe(second)
  })

  it('arrows move the focus; Esc clears the selection, then leaves for the folder you came from', async () => {
    await renderLibrary({
      scenario: 'trash',
      search: '?folder=15',
    })
    act(() => urlStore().navigate({ folder: 'trash' }))
    await screen.findByRole('grid', { name: 'Trash' })
    await waitFor(() => expect(trashTiles()).toHaveLength(2))
    const user = userEvent.setup()
    const [first, second] = trashTiles()
    await user.click(first as HTMLElement)
    await user.keyboard('{ArrowRight}')
    expect(coreStore.getState().focus).toBe(idOf(second))
    await waitFor(() => expect(document.activeElement).toBe(second))
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    expect(selectedIds().sort()).toEqual([...TRASHED].sort())
    await user.keyboard('{Escape}')
    expect(selectedIds()).toEqual([])
    expect(urlStore().get().folder).toBe('trash')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(urlStore().get().folder).toBe(15))
  })

  it('Restore puts the selected items back in their folders', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await user.click(trashTiles()[0] as HTMLElement)
    await user.keyboard('x')
    await user.click(within(view()).getByRole('button', { name: 'Restore' }))
    await expectToast(/^Restored “.+”$/)
    await waitFor(() => expect(trashTiles()).toHaveLength(1))
    expect(library.mock.library.item(TRASHED[0] as number)?.status).not.toBe(
      'trash',
    )
    // Restore left with the selection: the keyboard goes to the tile that
    // took its place, not to <body>.
    await waitFor(() =>
      expect(document.activeElement).toBe(trashTiles()[0] as HTMLElement),
    )
    expect(coreStore.getState().focus).toBe(TRASHED[1])
  })

  it('the bar’s Delete permanently asks with "removed from the server" wording', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await user.click(trashTiles()[1] as HTMLElement)
    await user.keyboard('x')
    await user.click(
      within(view()).getByRole('button', { name: 'Delete permanently' }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/removed from the server/)).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() => expect(trashTiles()).toHaveLength(1))
    expect(library.mock.library.item(TRASHED[1] as number)).toBeUndefined()
  })

  it('Delete and Backspace say the items are there already; Shift+Delete and Shift+Backspace delete permanently', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await user.click(trashTiles()[0] as HTMLElement)
    for (const key of ['{Delete}', '{Backspace}']) {
      act(() => notifications.clean())
      await user.keyboard(key)
      await expectToast(
        'Already in the Trash — use Shift+Delete to delete permanently',
      )
      expect(screen.queryByRole('dialog')).toBeNull()
    }
    expect(library.mock.library.item(TRASHED[0] as number)?.status).toBe(
      'trash',
    )
    for (const [index, key] of [
      '{Shift>}{Delete}{/Shift}',
      '{Shift>}{Backspace}{/Shift}',
    ].entries()) {
      await user.keyboard(key)
      const dialog = await screen.findByRole('dialog', {
        name: /^Delete “.+” permanently\?$/,
      })
      expect(within(dialog).getByText(/removed from the server/)).toBeTruthy()
      await user.click(
        within(dialog).getByRole('button', { name: 'Delete permanently' }),
      )
      await waitFor(() =>
        expect(
          library.mock.library.item(TRASHED[index] as number),
        ).toBeUndefined(),
      )
    }
  })

  it('Empty trash deletes everything after the confirm', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await user.click(
      within(view()).getByRole('button', { name: 'Empty trash' }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('Delete all 2 items in the Trash permanently?'),
    ).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast('Deleted 2 items permanently')
    await screen.findByText('Trash is empty')
    for (const id of TRASHED) {
      expect(library.mock.library.item(id)).toBeUndefined()
    }
  })

  it('Empty trash right after a permanent delete counts only what is left', async () => {
    const library = await openTrash()
    // The Trash's count is refetched after the delete; hold that answer, so
    // Empty trash runs while the cached count is still the old one.
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    mockNetwork.use(
      http.get('*/api/library/trash', async () => {
        await held
      }),
    )
    const user = userEvent.setup()
    await user.click(trashTiles()[1] as HTMLElement)
    await user.keyboard('{Shift>}{Delete}{/Shift}')
    const first = await screen.findByRole('dialog')
    await user.click(
      within(first).getByRole('button', { name: 'Delete permanently' }),
    )
    await waitFor(() => expect(trashTiles()).toHaveLength(1))
    await user.click(
      within(view()).getByRole('button', { name: 'Empty trash' }),
    )
    release()
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete the 1 item in the Trash permanently?',
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await screen.findByText('Trash is empty')
    for (const id of TRASHED) {
      expect(library.mock.library.item(id)).toBeUndefined()
    }
  })

  it('a click on a folder leaves the Trash', async () => {
    await openTrash()
    const user = userEvent.setup()
    const tree = await screen.findByRole('tree', { name: 'Folders' })
    await user.click(within(tree).getByRole('treeitem', { name: /^Team/ }))
    await waitFor(() => expect(typeof urlStore().get().folder).toBe('number'))
    expect(screen.queryByRole('grid', { name: 'Trash' })).toBeNull()
  })
})
