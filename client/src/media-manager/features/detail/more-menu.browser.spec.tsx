import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import {
  AVAILABLE,
  type Availability,
  implementCommand,
} from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import {
  ALL_FILES,
  detailRegion,
  findStageMedia,
  probeLibrary,
  rowsOf,
} from './testing'

// D54: the More menu's Move / Remove from folder / Edit image / Delete act on
// the item on stage only, whatever is selected. The menu passes `ids`; the commands'
// implementations (folders, inspector) are spies here, so this checks what
// the menu asks for, and that it asks availability with the same args.

failOnReactWarnings()
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  cleanupLibrary()
})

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

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))
// The folders feature implements folders.move-to and
// folders.remove-from-folder, the trash feature items.delete; the spies
// below take their place.
vi.mock('../folders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../folders')>()),
  register: () => {},
}))
vi.mock('../trash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../trash')>()),
  register: () => {},
}))

/** Available only for exactly the item on stage. */
function onlyFor(stage: () => number) {
  return (args: { ids?: number[] } | undefined): Availability =>
    args?.ids?.length === 1 && args.ids[0] === stage()
      ? AVAILABLE
      : { ok: false, code: 'test', reason: 'Not the item on stage' }
}

describe('the More menu acts on the item on stage (D54)', () => {
  it('passes the stage item’s id to Move, Edit image and Delete, with several selected', async () => {
    const user = userEvent.setup()
    const rows = rowsOf(probeLibrary())
    const ids = rows.map((row) => row.id)
    const shown = ids[3] as number
    let stage = shown
    const move = vi.fn()
    const edit = vi.fn()
    const remove = vi.fn()
    cleanups.push(
      implementCommand('folders.move-to', {
        available: onlyFor(() => stage),
        run: move,
      }),
      implementCommand('inspector.edit-image', {
        available: onlyFor(() => stage),
        run: edit,
      }),
      implementCommand('items.delete', {
        available: onlyFor(() => stage),
        run: remove,
      }),
    )
    const { search } = await renderLibrary({
      search: `?item=${shown}`,
      waitForGrid: false,
    })
    const detail = await detailRegion()
    await findStageMedia()
    act(() => coreStore.getState().setSelection([ids[0], ids[1]] as number[]))

    const openMenu = async () => {
      await user.click(
        within(detail).getByRole('button', { name: 'More actions' }),
      )
      return screen.findByRole('menu')
    }
    const choose = async (name: RegExp) => {
      const menu = await openMenu()
      const item = within(menu).getByRole('menuitem', { name })
      // Enabled: availability was asked with the stage item's id.
      expect(
        item.hasAttribute('disabled') || item.hasAttribute('data-disabled'),
      ).toBe(false)
      await user.click(item)
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }

    await choose(/^Move to folder/)
    expect(move).toHaveBeenCalledWith({ ids: [shown] })
    await choose(/^Edit image/)
    expect(edit).toHaveBeenCalledWith({ ids: [shown] })
    // The Trash is off: Delete permanently… (D93).
    await choose(/^Delete permanently…/)
    expect(remove).toHaveBeenCalledWith({ permanent: true, ids: [shown] })
    // The selection is untouched.
    expect([...coreStore.getState().selection]).toEqual([ids[0], ids[1]])

    // After a step, the next item is the one they act on.
    const next = ids[4] as number
    stage = next
    await user.keyboard('{ArrowRight}')
    expect(search()).toContain(`item=${next}`)
    await choose(/^Delete permanently…/)
    expect(remove).toHaveBeenLastCalledWith({ permanent: true, ids: [next] })
  })

  it('in a folder with the Trash on: Move to Trash and Remove from the folder (D93)', async () => {
    const user = userEvent.setup()
    const rows = rowsOf(probeLibrary('trash'), { ...ALL_FILES, folder: 15 })
    const shown = rows[1]?.id as number
    const others = rows.map((row) => row.id).filter((id) => id !== shown)
    const remove = vi.fn()
    const removeFromFolder = vi.fn()
    cleanups.push(
      implementCommand('items.delete', {
        available: onlyFor(() => shown),
        run: remove,
      }),
      implementCommand('folders.remove-from-folder', {
        available: onlyFor(() => shown),
        run: removeFromFolder,
      }),
    )
    await renderLibrary({
      scenario: 'trash',
      search: `?folder=15&item=${shown}`,
      waitForGrid: false,
    })
    const detail = await detailRegion()
    await findStageMedia()
    // The menu names the folder from the folder query, which can settle
    // after the stage; until then it says "Remove from this folder".
    await screen.findByRole(
      'treeitem',
      { name: /^Press kit/ },
      { timeout: 5000 },
    )
    act(() => coreStore.getState().setSelection(others.slice(0, 2)))
    const openMenu = async () => {
      await user.click(
        within(detail).getByRole('button', { name: 'More actions' }),
      )
      return screen.findByRole('menu')
    }

    let menu = await openMenu()
    const trash = within(menu).getByRole('menuitem', { name: /^Move to Trash/ })
    // Plain Delete's key; no Delete permanently… with the Trash on.
    expect(trash.textContent).toBe('Move to TrashDel')
    expect(
      within(menu).queryByRole('menuitem', { name: /^Delete permanently/ }),
    ).toBeNull()
    await user.click(trash)
    expect(remove).toHaveBeenCalledWith({ ids: [shown] })

    menu = await openMenu()
    const fromFolder = await within(menu).findByRole('menuitem', {
      name: 'Remove from “Press kit”',
    })
    // No key: Remove from folder has none since D93.
    expect(fromFolder.textContent).toBe('Remove from “Press kit”')
    await user.click(fromFolder)
    expect(removeFromFolder).toHaveBeenCalledWith({ ids: [shown] })
    expect([...coreStore.getState().selection]).toEqual(others.slice(0, 2))
  })

  it('in the Trash view it offers Delete permanently, even before the item has loaded (D93)', async () => {
    const user = userEvent.setup()
    const rows = rowsOf(probeLibrary('trash'), {
      ...ALL_FILES,
      folder: 'trash',
    })
    const shown = rows[0]?.id as number
    const remove = vi.fn()
    cleanups.push(
      implementCommand('items.delete', {
        available: onlyFor(() => shown),
        run: remove,
      }),
    )
    await renderLibrary({
      scenario: 'trash',
      search: `?folder=trash&item=${shown}`,
      waitForGrid: false,
      // The stage item never loads.
      handlers: [
        http.get(
          `*/api/library/items/${shown}`,
          () => new Promise<never>(() => {}),
        ),
      ],
    })
    const detail = await detailRegion()
    await user.click(
      within(detail).getByRole('button', { name: 'More actions' }),
    )
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).queryByRole('menuitem', { name: /^Move to Trash/ }),
    ).toBeNull()
    await user.click(
      within(menu).getByRole('menuitem', { name: /^Delete permanently/ }),
    )
    expect(remove).toHaveBeenCalledWith({ permanent: true, ids: [shown] })
  })
})
