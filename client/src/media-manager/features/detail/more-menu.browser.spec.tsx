import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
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
import { detailRegion, findStageMedia, probeLibrary, rowsOf } from './testing'

// D54: the More menu's Move / Edit image / Delete act on the item on stage
// only, whatever is selected. The menu passes `ids`; the commands'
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
// The folders feature implements folders.move-to, the trash feature
// items.delete; the spies below take their place.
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
      search: `?view=library&item=${shown}`,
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
    await choose(/^Delete/)
    expect(remove).toHaveBeenCalledWith({ fromLibrary: true, ids: [shown] })
    // The selection is untouched.
    expect([...coreStore.getState().selection]).toEqual([ids[0], ids[1]])

    // After a step, the next item is the one they act on.
    const next = ids[4] as number
    stage = next
    await user.keyboard('{ArrowRight}')
    expect(search()).toContain(`item=${next}`)
    await choose(/^Delete/)
    expect(remove).toHaveBeenLastCalledWith({ fromLibrary: true, ids: [next] })
  })
})
