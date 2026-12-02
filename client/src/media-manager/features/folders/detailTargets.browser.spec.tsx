import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { type RenderedLibrary, renderLibrary } from '../../test/renderLibrary'
import { cleanupFolders } from './test/cleanup'

// D73 through the whole app: in detail mode the keyboard's "current item"
// commands (M, Delete, A) act on the item on stage, never on a selected item
// you can't see. Entering and leaving detail never change the selection
// (D75); the focused tile is the last item viewed. Press kit (15) holds six
// items.

failOnReactWarnings()
afterEach(cleanupFolders)

const startViewTransition: unknown = Reflect.get(
  document,
  'startViewTransition',
)
beforeAll(() => {
  // As in detail.browser.spec.tsx: Vitest's iframe crashes on a keyboard-
  // opened view transition; the update runs the same way without the API.
  Reflect.set(document, 'startViewTransition', undefined)
})
afterAll(() => {
  Reflect.set(document, 'startViewTransition', startViewTransition)
})

function tileIds(): number[] {
  return screen
    .getAllByRole('gridcell')
    .map((tile) => Number(tile.dataset.mmTile))
}

function tileOf(id: number): HTMLElement {
  const tile = document.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`)
  if (!tile) throw new Error(`tile ${id} isn't rendered`)
  return tile
}

function selectedIds(): number[] {
  return [...coreStore.getState().selection].sort((a, b) => a - b)
}

/** Opens Press kit, selects its third tile, opens detail and steps twice. */
async function stageTwoOn(): Promise<{
  library: RenderedLibrary
  user: ReturnType<typeof userEvent.setup>
  ids: number[]
}> {
  const user = userEvent.setup()
  const library = await renderLibrary({
    search: '?view=library&folder=15',
  })
  await waitFor(() => expect(tileIds()).toHaveLength(6))
  const ids = tileIds()
  await user.click(tileOf(ids[2] as number))
  await user.keyboard('x')
  await user.keyboard('{Enter}')
  await screen.findByRole('region', { name: 'Detail' }, { timeout: 5000 })
  await user.keyboard('{ArrowRight}{ArrowRight}')
  await waitFor(() => expect(library.search()).toContain(`item=${ids[4]}`))
  expect(selectedIds()).toEqual([ids[2] as number])
  return { library, user, ids }
}

async function leaveDetail(
  library: RenderedLibrary,
  user: ReturnType<typeof userEvent.setup>,
): Promise<void> {
  await user.keyboard('{Escape}')
  act(() => library.history.flush())
  await waitFor(
    () => expect(screen.queryByRole('region', { name: 'Detail' })).toBeNull(),
    { timeout: 5000 },
  )
}

describe('detail mode targets the item on stage (D73)', () => {
  it('M opens Move to… for the stage item, not the selected one', async () => {
    const { library, user, ids } = await stageTwoOn()
    await user.keyboard('m')
    const title = library.mock.library.item(ids[4] as number)?.title
    expect(
      await screen.findByRole('dialog', { name: `Move “${title}”` }),
    ).toBeTruthy()
  })

  it('Delete in a folder removes the stage item, not the selected one', async () => {
    const { library, user, ids } = await stageTwoOn()
    await user.keyboard('{Delete}')
    await waitFor(() =>
      expect(library.mock.library.item(ids[4] as number)?.folder).toBe(0),
    )
    expect(library.mock.library.item(ids[2] as number)?.folder).toBe(15)
  })

  it('A focuses the stage item’s alt text', async () => {
    const { library, user, ids } = await stageTwoOn()
    await user.keyboard('a')
    const panel = await screen.findByTestId(
      'inspector-panel',
      {},
      { timeout: 5000 },
    )
    await waitFor(() => {
      const alt = within(panel).getByLabelText('Alt text')
      expect(document.activeElement).toBe(alt)
      expect((alt as HTMLTextAreaElement).value).toBe(
        library.mock.library.item(ids[4] as number)?.alt,
      )
    })
  })

  it('leaving keeps a single selection; the focus is on the last item viewed (D75)', async () => {
    const { library, user, ids } = await stageTwoOn()
    await leaveDetail(library, user)
    expect(selectedIds()).toEqual([ids[2] as number])
    expect(coreStore.getState().focus).toBe(ids[4])
    await waitFor(() =>
      expect(document.activeElement).toBe(tileOf(ids[4] as number)),
    )
  })

  it('leaving with nothing selected selects nothing (D75)', async () => {
    const { library, user, ids } = await stageTwoOn()
    act(() => coreStore.getState().clearSelection())
    await leaveDetail(library, user)
    expect(selectedIds()).toEqual([])
    expect(coreStore.getState().focus).toBe(ids[4])
  })

  it('leaving keeps a multi-selection as it is', async () => {
    const user = userEvent.setup()
    const library = await renderLibrary({
      search: '?view=library&folder=15',
    })
    await waitFor(() => expect(tileIds()).toHaveLength(6))
    const ids = tileIds()
    await user.click(tileOf(ids[0] as number))
    await user.keyboard('{Shift>}')
    await user.click(tileOf(ids[1] as number))
    await user.keyboard('{/Shift}')
    await user.keyboard('{Enter}')
    await screen.findByRole('region', { name: 'Detail' }, { timeout: 5000 })
    await user.keyboard('{ArrowRight}{ArrowRight}')
    await waitFor(() => expect(library.search()).toContain(`item=${ids[3]}`))
    await leaveDetail(library, user)
    expect(selectedIds()).toEqual(
      [ids[0] as number, ids[1] as number].sort((a, b) => a - b),
    )
  })
})
