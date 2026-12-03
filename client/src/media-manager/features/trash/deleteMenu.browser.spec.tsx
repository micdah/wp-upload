import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../../test/renderLibrary'

// The mouse's Delete (system.md §2 "Mouse"): inside a folder, the selection
// bar's and the inspector's Delete open a menu with both choices and their
// keys; outside a folder they delete from the library at once.

failOnReactWarnings()
afterEach(() => {
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

const PRESS_KIT = '?view=library&folder=15'

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function idOf(tile: HTMLElement | undefined): number {
  return Number(tile?.dataset.mmTile)
}

function selectedIds(): number[] {
  return [...coreStore.getState().selection].sort()
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

/** Selects the first two tiles; returns their ids. */
async function selectTwo(): Promise<number[]> {
  const user = userEvent.setup()
  await waitFor(() => expect(tiles().length).toBeGreaterThan(2))
  const [first, second] = tiles()
  await user.click(first as HTMLElement)
  await user.keyboard('{Shift>}{ArrowRight}{/Shift}')
  const ids = [idOf(first), idOf(second)].sort()
  expect(selectedIds()).toEqual(ids)
  return ids
}

async function barDelete(): Promise<HTMLElement> {
  const bar = await screen.findByRole('group', { name: 'Selection' })
  return within(bar).findByRole('button', { name: 'Delete' })
}

async function openMenu(button: HTMLElement): Promise<HTMLElement> {
  expect(button.getAttribute('aria-haspopup')).toBe('menu')
  await userEvent.setup().click(button)
  // Mantine opens it on the click; no lazy chunk to wait for.
  const menu = await screen.findByRole('menu', {}, { timeout: 1500 })
  expect(button.getAttribute('aria-expanded')).toBe('true')
  return menu
}

function menuItems(menu: HTMLElement): HTMLElement[] {
  return within(menu).getAllByRole('menuitem')
}

async function inspectorDelete(): Promise<HTMLElement> {
  const actions = await screen.findByTestId('item-actions')
  return within(actions).findByRole('button', { name: 'Delete' })
}

async function focusFirst(library: RenderedLibrary): Promise<number> {
  await waitFor(() => expect(tiles().length).toBeGreaterThan(2))
  const first = tiles()[0] as HTMLElement
  await userEvent.setup().click(first)
  const id = idOf(first)
  expect(library.mock.library.item(id)).toBeDefined()
  return id
}

describe('the Delete menu inside a folder', () => {
  it('Trash off: Remove from “Press kit” (Del) and Delete permanently… (Shift+Del)', async () => {
    await renderLibrary({ search: PRESS_KIT })
    await selectTwo()
    const menu = await openMenu(await barDelete())
    const [remove, library] = menuItems(menu)
    expect(remove?.textContent).toBe('Remove from “Press kit”Del')
    expect(library?.textContent).toBe('Delete permanently…Shift+Del')
    // The keys are hints, not part of the names.
    expect(
      within(menu).getByRole('menuitem', { name: 'Remove from “Press kit”' }),
    ).toBe(remove)
    expect(
      within(menu).getByRole('menuitem', { name: 'Delete permanently…' }),
    ).toBe(library)
  })

  it('Trash on: the library choice is Move to Trash', async () => {
    await renderLibrary({ scenario: 'trash', search: PRESS_KIT })
    await selectTwo()
    const menu = await openMenu(await barDelete())
    expect(menuItems(menu).map((item) => item.textContent)).toEqual([
      'Remove from “Press kit”Del',
      'Move to TrashShift+Del',
    ])
  })

  it('Remove from the folder removes the selection from it, with Undo', async () => {
    const library = await renderLibrary({ search: PRESS_KIT })
    const ids = await selectTwo()
    const menu = await openMenu(await barDelete())
    await userEvent
      .setup()
      .click(within(menu).getByRole('menuitem', { name: /^Remove from/ }))
    await expectToast('Removed 2 items from “Press kit”')
    await waitFor(() => {
      for (const id of ids) {
        expect(library.mock.library.item(id)?.folder).toBe(0)
      }
    })
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
  })

  it('Delete permanently… asks first, then deletes the selection', async () => {
    const library = await renderLibrary({ search: PRESS_KIT })
    const user = userEvent.setup()
    const ids = await selectTwo()
    const menu = await openMenu(await barDelete())
    await user.click(
      within(menu).getByRole('menuitem', { name: 'Delete permanently…' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete 2 items permanently?',
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast('Deleted 2 items permanently')
    await waitFor(() => {
      for (const id of ids) {
        expect(library.mock.library.item(id)).toBeUndefined()
      }
    })
  })

  it('Move to Trash trashes the selection at once', async () => {
    const library = await renderLibrary({
      scenario: 'trash',
      search: PRESS_KIT,
    })
    const ids = await selectTwo()
    const menu = await openMenu(await barDelete())
    await userEvent
      .setup()
      .click(within(menu).getByRole('menuitem', { name: 'Move to Trash' }))
    await expectToast('Moved 2 items to Trash')
    await waitFor(() => {
      for (const id of ids) {
        expect(library.mock.library.item(id)?.status).toBe('trash')
      }
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    // The bar (and its Delete) went with the selection: the keyboard is on
    // the tile that took the first removed item's place.
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(coreStore.getState().focus),
      ),
    )
    expect(ids).not.toContain(coreStore.getState().focus)
  })

  it('Esc closes the menu and nothing more', async () => {
    const library = await renderLibrary({ search: PRESS_KIT })
    const ids = await selectTwo()
    const button = await barDelete()
    await openMenu(button)
    await userEvent.setup().keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    // The selection and the folder stay.
    expect(selectedIds()).toEqual(ids)
    expect(urlStore().get().folder).toBe(15)
    expect(screen.queryByRole('dialog')).toBeNull()
    for (const id of ids) {
      expect(library.mock.library.item(id)?.folder).toBe(15)
    }
    await waitFor(() => expect(document.activeElement).toBe(button))
  })

  it('the inspector’s Delete opens the same menu for the focused item', async () => {
    const library = await renderLibrary({ search: PRESS_KIT })
    const id = await focusFirst(library)
    const menu = await openMenu(await inspectorDelete())
    expect(menuItems(menu).map((item) => item.textContent)).toEqual([
      'Remove from “Press kit”Del',
      'Delete permanently…Shift+Del',
    ])
    await userEvent
      .setup()
      .click(within(menu).getByRole('menuitem', { name: /^Remove from/ }))
    await expectToast('Removed 1 item from “Press kit”')
    await waitFor(() => expect(library.mock.library.item(id)?.folder).toBe(0))
  })

  it('the inspector’s Delete permanently… deletes the focused item', async () => {
    const library = await renderLibrary({ search: PRESS_KIT })
    const user = userEvent.setup()
    const id = await focusFirst(library)
    const menu = await openMenu(await inspectorDelete())
    await user.click(
      within(menu).getByRole('menuitem', { name: 'Delete permanently…' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: /^Delete “.+” permanently\?$/,
    })
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() => expect(library.mock.library.item(id)).toBeUndefined())
  })
})

describe('Delete outside a folder', () => {
  it('the selection bar’s Delete asks at once with the Trash off (no menu)', async () => {
    await renderLibrary()
    await selectTwo()
    await userEvent.setup().click(await barDelete())
    expect(
      await screen.findByRole('dialog', {
        name: 'Delete 2 items permanently?',
      }),
    ).toBeTruthy()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('the selection bar’s Delete moves to the Trash at once with the Trash on', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const ids = await selectTwo()
    await userEvent.setup().click(await barDelete())
    await expectToast('Moved 2 items to Trash')
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => {
      for (const id of ids) {
        expect(library.mock.library.item(id)?.status).toBe('trash')
      }
    })
  })

  it('the inspector’s Delete acts at once too', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const id = await focusFirst(library)
    await userEvent.setup().click(await inspectorDelete())
    await expectToast(/^Moved “.+” to Trash$/)
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() =>
      expect(library.mock.library.item(id)?.status).toBe('trash'),
    )
  })

  it('in Uncategorized, Delete deletes from the library too', async () => {
    await renderLibrary({ search: '?view=library&folder=0' })
    await selectTwo()
    await userEvent.setup().click(await barDelete())
    expect(
      await screen.findByRole('dialog', {
        name: 'Delete 2 items permanently?',
      }),
    ).toBeTruthy()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
