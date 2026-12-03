import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { runCommand } from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'

// Delete from the library (system.md §2) through the real app and the mock
// library: with the Trash on (Undo), off (the confirm), the Backspace
// aliases (D81), and Delete with nothing targeted (system.md §7).

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function idOf(tile: HTMLElement | undefined): number {
  return Number(tile?.dataset.mmTile)
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

describe('Delete with the Trash on (scenario trash)', () => {
  it('moves the focused item to the Trash at once, focus moves on, and Undo restores it', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first, second] = tiles()
    const firstId = idOf(first)
    const secondId = idOf(second)
    await user.click(first as HTMLElement)
    await user.keyboard('{Delete}')
    await expectToast(/^Moved “.+” to Trash$/)
    await waitFor(() =>
      expect(library.mock.library.item(firstId)?.status).toBe('trash'),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('gridcell', {
          name: first?.getAttribute('aria-label') ?? '',
        }),
      ).toBeNull(),
    )
    expect(coreStore.getState().focus).toBe(secondId)
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(secondId),
      ),
    )
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() =>
      expect(library.mock.library.item(firstId)?.status).not.toBe('trash'),
    )
    await waitFor(() => expect(idOf(tiles()[0])).toBe(firstId))
    expect([...coreStore.getState().selection]).toEqual([firstId])
  })

  it('Backspace and Shift+Backspace do what Delete and Shift+Delete do (D81)', async () => {
    const library = await renderLibrary({
      scenario: 'trash',
      search: '?view=library&folder=15',
    })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles()).toHaveLength(6))
    const [first, second] = tiles()
    await user.click(first as HTMLElement)
    // In a folder: remove from the folder (A3's command).
    await user.keyboard('{Backspace}')
    await expectToast('Removed 1 item from “Press kit”')
    await waitFor(() =>
      expect(library.mock.library.item(idOf(first))?.folder).toBe(0),
    )
    await user.click(second as HTMLElement)
    await user.keyboard('{Shift>}{Backspace}{/Shift}')
    await expectToast(/^Moved “.+” to Trash$/)
    await waitFor(() =>
      expect(library.mock.library.item(idOf(second))?.status).toBe('trash'),
    )
  })

  it('with nothing targeted, announces what to do', async () => {
    await renderLibrary({ scenario: 'trash' })
    const heard: string[] = []
    const unsubscribe = subscribeAnnouncements((text) => heard.push(text))
    act(() => {
      runCommand('items.delete')
    })
    await waitFor(() => expect(heard).toContain('Select media to delete first'))
    unsubscribe()
  })
})

describe('Delete in detail mode (D73)', () => {
  it('trashes the item on stage, and detail steps on by itself', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first, second] = tiles()
    const firstId = idOf(first)
    const secondId = idOf(second)
    act(() => urlStore().openItem(firstId))
    await screen.findByRole('region', { name: 'Detail' })
    await user.keyboard('{Backspace}')
    await expectToast(/^Moved “.+” to Trash$/)
    await waitFor(() =>
      expect(library.mock.library.item(firstId)?.status).toBe('trash'),
    )
    await waitFor(() => expect(urlStore().get().item).toBe(secondId))
  })

  it('with the Trash off, deletes the item on stage after the confirm and steps on', async () => {
    const library = await renderLibrary()
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first, second] = tiles()
    const firstId = idOf(first)
    const secondId = idOf(second)
    act(() => urlStore().openItem(firstId))
    await screen.findByRole('region', { name: 'Detail' })
    await user.keyboard('{Delete}')
    const dialog = await screen.findByRole('dialog')
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() =>
      expect(library.mock.library.item(firstId)).toBeUndefined(),
    )
    await waitFor(() => expect(urlStore().get().item).toBe(secondId))
  })
})

describe('Delete with the Trash off', () => {
  it('asks first, with where-used, and deletes for good', async () => {
    const library = await renderLibrary()
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first] = tiles()
    const firstId = idOf(first)
    await user.click(first as HTMLElement)
    await user.keyboard('{Delete}')
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/permanently\?$/)).toBeTruthy()
    await within(dialog).findByTestId('usage-notice')
    await waitFor(() =>
      expect(
        within(dialog).getByTestId('usage-notice').textContent,
      ).not.toMatch(/Checking/),
    )
    // Focus starts on Cancel.
    expect(document.activeElement?.textContent).toBe('Cancel')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(library.mock.library.item(firstId)).toBeDefined()

    await user.click(tiles()[0] as HTMLElement)
    await user.keyboard('{Delete}')
    const again = await screen.findByRole('dialog')
    await user.click(
      within(again).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() =>
      expect(library.mock.library.item(firstId)).toBeUndefined(),
    )
  })
})
