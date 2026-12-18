import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { commandAvailability, runCommand } from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'
import { offeredDeleteAvailability } from '.'

// The Delete keys through the real app and the mock library: Delete / Backspace
// move to the Trash after a small confirm (Undo after), Shift+Delete /
// Shift+Backspace delete permanently after the rich one, in a folder too;
// with the Trash off, or on trashed items, plain Delete only says why. In
// grid mode and detail mode (the item on stage; the Trash view's keys
// are in trashView.browser.spec.tsx); with nothing targeted it says what to
// do.

failOnReactWarnings()
afterEach(() => {
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

const TRASH_OFF = 'Trash is off — use Shift+Delete to delete permanently'

type User = ReturnType<typeof userEvent.setup>

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function idOf(tile: HTMLElement | undefined): number {
  return Number(tile?.dataset.mmTile)
}

function tileOf(id: number): HTMLElement {
  const tile = document.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`)
  if (!tile) throw new Error(`tile ${id} isn't rendered`)
  return tile
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

/** Presses `keys`, then confirms Move to Trash with Enter (focus starts there). */
async function trashWith(user: User, keys: string): Promise<void> {
  await user.keyboard(keys)
  await screen.findByRole('dialog', { name: /to Trash\?$/ })
  await waitFor(() =>
    expect(document.activeElement?.textContent).toBe('Move to Trash'),
  )
  await user.keyboard('{Enter}')
}

/** Presses `keys`, then confirms the permanent delete. */
async function deleteWith(user: User, keys: string): Promise<void> {
  await user.keyboard(keys)
  const dialog = await screen.findByRole('dialog', {
    name: /permanently\?$/,
  })
  await user.click(
    within(dialog).getByRole('button', { name: 'Delete permanently' }),
  )
}

describe('Delete with the Trash on (scenario trash)', () => {
  it('Delete moves the focused item to the Trash after the confirm, focus moves on, and Undo restores it', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first, second] = tiles()
    const firstId = idOf(first)
    const secondId = idOf(second)
    await user.click(first as HTMLElement)
    await trashWith(user, '{Delete}')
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

  it('in a folder: Backspace moves to the Trash, Shift+Delete and Shift+Backspace delete permanently', async () => {
    const library = await renderLibrary({
      scenario: 'trash',
      search: '?folder=15',
    })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles()).toHaveLength(6))
    // By id: a tile that changes rows as the others leave is a new element.
    const [first, second, third] = tiles().map(idOf) as [number, number, number]
    await user.click(tileOf(first))
    await trashWith(user, '{Backspace}')
    await expectToast(/^Moved “.+” to Trash$/)
    await waitFor(() =>
      expect(library.mock.library.item(first)?.status).toBe('trash'),
    )
    // Not out of the folder: it is in the Trash from there.
    expect(library.mock.library.item(first)?.folder).toBe(15)

    // Shift+Backspace deletes permanently, even with the Trash on. The grid
    // re-lays out as items leave; click once it has.
    await settled()
    await user.click(tileOf(second))
    await deleteWith(user, '{Shift>}{Backspace}{/Shift}')
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() =>
      expect(library.mock.library.item(second)).toBeUndefined(),
    )
    await settled()
    await user.click(tileOf(third))
    await deleteWith(user, '{Shift>}{Delete}{/Shift}')
    await waitFor(() =>
      expect(library.mock.library.item(third)).toBeUndefined(),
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

describe('Delete in detail mode', () => {
  it('Trash on: Delete and Backspace trash the item on stage, Shift+Delete and Shift+Backspace delete it; detail steps on', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(5))
    const ids = tiles()
      .slice(0, 5)
      .map((tile) => idOf(tile))
    // Something else selected: the keys still act on the stage only.
    act(() => coreStore.getState().setSelection([ids[4] as number]))
    act(() => urlStore().openItem(ids[0] as number))
    await screen.findByRole('region', { name: 'Detail' })
    const steps: [string, 'trash' | 'delete'][] = [
      ['{Delete}', 'trash'],
      ['{Backspace}', 'trash'],
      ['{Shift>}{Delete}{/Shift}', 'delete'],
      ['{Shift>}{Backspace}{/Shift}', 'delete'],
    ]
    for (const [index, [keys, outcome]] of steps.entries()) {
      const id = ids[index] as number
      await waitFor(() => expect(urlStore().get().item).toBe(id))
      if (outcome === 'trash') {
        await trashWith(user, keys)
        await waitFor(() =>
          expect(library.mock.library.item(id)?.status).toBe('trash'),
        )
      } else {
        await deleteWith(user, keys)
        await waitFor(() =>
          expect(library.mock.library.item(id)).toBeUndefined(),
        )
      }
    }
    await waitFor(() => expect(urlStore().get().item).toBe(ids[4]))
    expect(library.mock.library.item(ids[4] as number)?.status).not.toBe(
      'trash',
    )
  })

  it('Trash off: Delete says why and deletes nothing; Shift+Delete deletes the item on stage after the confirm and steps on', async () => {
    const library = await renderLibrary()
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first, second] = tiles()
    const firstId = idOf(first)
    const secondId = idOf(second)
    act(() => urlStore().openItem(firstId))
    await screen.findByRole('region', { name: 'Detail' })
    await user.keyboard('{Delete}')
    await expectToast(TRASH_OFF)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(library.mock.library.item(firstId)).toBeDefined()
    await deleteWith(user, '{Shift>}{Delete}{/Shift}')
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() =>
      expect(library.mock.library.item(firstId)).toBeUndefined(),
    )
    await waitFor(() => expect(urlStore().get().item).toBe(secondId))
  })
})

describe('Delete with the Trash off', () => {
  it('Delete and Backspace say why; Shift+Delete asks first, with where-used, and deletes for good', async () => {
    const library = await renderLibrary()
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const [first] = tiles()
    const firstId = idOf(first)
    await user.click(first as HTMLElement)
    for (const key of ['{Delete}', '{Backspace}']) {
      act(() => notifications.clean())
      await user.keyboard(key)
      await expectToast(TRASH_OFF)
      expect(screen.queryByRole('dialog')).toBeNull()
    }
    expect(library.mock.library.item(firstId)).toBeDefined()

    await user.keyboard('{Shift>}{Delete}{/Shift}')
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
    await deleteWith(user, '{Shift>}{Backspace}{/Shift}')
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() =>
      expect(library.mock.library.item(firstId)).toBeUndefined(),
    )
  })

  it('offline or before bootstrap, the real reason wins over “use Shift+Delete”', async () => {
    await renderLibrary()
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    await user.click(tiles()[0] as HTMLElement)
    expect(offeredDeleteAvailability(undefined)).toMatchObject({
      ok: false,
      reason: TRASH_OFF,
    })

    act(() => coreStore.getState().setConnectivity('offline'))
    // Shift+Delete can't run either, so neither key offers it.
    expect(commandAvailability('items.delete', { permanent: true }).ok).toBe(
      false,
    )
    expect(commandAvailability('items.delete').ok).toBe(false)
    expect(offeredDeleteAvailability(undefined)).toMatchObject({
      ok: false,
      reason: 'WordPress is unreachable right now',
    })
    await user.keyboard('{Delete}')
    expect(screen.queryByText(TRASH_OFF)).toBeNull()

    act(() => {
      coreStore.getState().setConnectivity('online')
      coreStore.getState().setBootstrap(null)
    })
    expect(commandAvailability('items.delete')).toMatchObject({
      ok: false,
      reason: 'Still loading',
    })
    expect(offeredDeleteAvailability(undefined)).toMatchObject({
      ok: false,
      reason: 'Still loading',
    })
  })
})
