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

// The mouse's Delete: inside a folder, the selection bar's and the
// inspector's Delete open a menu, Move to Trash (Del) or Delete
// permanently… (Shift+Del) and Remove from the folder (no key); outside a
// folder they do the first at once, after its confirm.

failOnReactWarnings()
afterEach(() => {
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

const PRESS_KIT = '?folder=15'

/**
 * Opens Press kit and waits for its row in the folder tree. The menu names
 * the folder from the same folder query, which the lazily loaded column
 * starts, so it can begin after renderLibrary() has settled; until it
 * answers the menu can only say "Remove from this folder".
 */
async function renderPressKit(
  options: { scenario?: string } = {},
): Promise<RenderedLibrary> {
  const library = await renderLibrary({ ...options, search: PRESS_KIT })
  await screen.findByRole('treeitem', { name: /^Press kit/ }, { timeout: 5000 })
  return library
}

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
  // The bar's actions are a lazy chunk; Vitest transforms it on first use,
  // which takes more than findBy's default second in a loaded full run.
  const bar = await screen.findByRole(
    'group',
    { name: 'Selection' },
    { timeout: 5000 },
  )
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
  // The inspector is a lazy chunk too.
  const actions = await screen.findByTestId(
    'item-actions',
    {},
    { timeout: 5000 },
  )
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

/** Confirms Move to Trash. */
async function confirmTrash(name: string | RegExp): Promise<void> {
  const dialog = await screen.findByRole('dialog', { name })
  await userEvent
    .setup()
    .click(within(dialog).getByRole('button', { name: 'Move to Trash' }))
}

describe('the Delete menu inside a folder', () => {
  it('Trash off: Delete permanently… (Shift+Del) and Remove from “Press kit” (no key)', async () => {
    await renderPressKit()
    await selectTwo()
    const menu = await openMenu(await barDelete())
    const [library, remove] = menuItems(menu)
    expect(library?.textContent).toBe('Delete permanently…Shift+Del')
    expect(remove?.textContent).toBe('Remove from “Press kit”')
    // The keys are hints, not part of the names.
    expect(
      within(menu).getByRole('menuitem', { name: 'Delete permanently…' }),
    ).toBe(library)
    expect(
      within(menu).getByRole('menuitem', { name: 'Remove from “Press kit”' }),
    ).toBe(remove)
  })

  it('Trash on: Move to Trash (Del) first', async () => {
    await renderPressKit({ scenario: 'trash' })
    await selectTwo()
    const menu = await openMenu(await barDelete())
    expect(menuItems(menu).map((item) => item.textContent)).toEqual([
      'Move to TrashDel',
      'Remove from “Press kit”',
    ])
  })

  it('Remove from the folder removes the selection from it, with Undo', async () => {
    const library = await renderPressKit()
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
    const library = await renderPressKit()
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

  it('Move to Trash trashes the selection after its confirm', async () => {
    const library = await renderPressKit({ scenario: 'trash' })
    const ids = await selectTwo()
    const menu = await openMenu(await barDelete())
    await userEvent
      .setup()
      .click(within(menu).getByRole('menuitem', { name: 'Move to Trash' }))
    await confirmTrash('Move 2 items to Trash?')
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
    const library = await renderPressKit()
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
    const library = await renderPressKit()
    const id = await focusFirst(library)
    const menu = await openMenu(await inspectorDelete())
    expect(menuItems(menu).map((item) => item.textContent)).toEqual([
      'Delete permanently…Shift+Del',
      'Remove from “Press kit”',
    ])
    await userEvent
      .setup()
      .click(within(menu).getByRole('menuitem', { name: /^Remove from/ }))
    await expectToast('Removed 1 item from “Press kit”')
    await waitFor(() => expect(library.mock.library.item(id)?.folder).toBe(0))
  })

  it('the inspector’s Delete permanently… deletes the focused item', async () => {
    const library = await renderPressKit()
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
  it('the selection bar’s Delete asks to delete permanently with the Trash off (no menu)', async () => {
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

  it('the selection bar’s Delete moves to the Trash after its confirm with the Trash on', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const ids = await selectTwo()
    await userEvent.setup().click(await barDelete())
    expect(screen.queryByRole('menu')).toBeNull()
    await confirmTrash('Move 2 items to Trash?')
    await expectToast('Moved 2 items to Trash')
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
    expect(screen.queryByRole('menu')).toBeNull()
    await confirmTrash(/^Move “.+” to Trash\?$/)
    await expectToast(/^Moved “.+” to Trash$/)
    await waitFor(() =>
      expect(library.mock.library.item(id)?.status).toBe('trash'),
    )
  })

  it('in Uncategorized, Delete deletes from the library too', async () => {
    await renderLibrary({ search: '?folder=0' })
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
