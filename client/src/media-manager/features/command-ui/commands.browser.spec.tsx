import { act, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  expectTypeOf,
  it,
} from 'vitest'
import {
  type CommandName,
  commandAvailability,
  isImplemented,
  listCommands,
} from '../../core/commands/registry'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import {
  ARGUMENT_COMMANDS,
  type ArgumentCommand,
  argumentUse,
  PALETTE_HIDDEN,
} from './argumentCommands'

// Commands are the palette's contract (M4-wave-B, "Overlaps"): the palette
// runs every implemented command without arguments unless it is on the list
// of commands that need them (argumentCommands.ts). The orchestrator reruns
// this at integration, against every track's commands.
//
// - The type side: ARGUMENT_COMMANDS' type is every declared command whose
//   argument is required, so a missing entry fails `npm run typecheck`.
// - The run-time side, here: with the whole app mounted (some commands are
//   implemented by components), every implemented command that isn't on the
//   list answers commandAvailability() without arguments, in the grid and
//   in detail mode, so the palette can list it. (A run() that needs an
//   argument its available() doesn't read is only caught by the type.)

failOnReactWarnings()
afterEach(() => {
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

const availability = commandAvailability as (name: CommandName) => unknown

/** Implemented commands that are neither runnable without arguments nor on the list. */
function unlisted(): { name: CommandName; error: string }[] {
  const problems: { name: CommandName; error: string }[] = []
  for (const name of listCommands()) {
    if (!isImplemented(name) || argumentUse(name) !== null) {
      continue
    }
    try {
      availability(name)
    } catch (error) {
      problems.push({ name, error: String(error) })
    }
  }
  return problems
}

describe('the palette’s command contract', () => {
  // The real guard is ARGUMENT_COMMANDS' annotation (typecheck); this only
  // documents it.
  it('lists exactly the declared commands with required arguments', () => {
    expectTypeOf<
      keyof typeof ARGUMENT_COMMANDS
    >().toEqualTypeOf<ArgumentCommand>()
  })

  it('every listed command is declared, and the hidden ones too', async () => {
    await renderLibrary()
    const declared = new Set(listCommands())
    for (const name of Object.keys(ARGUMENT_COMMANDS)) {
      expect(declared.has(name as CommandName), name).toBe(true)
    }
    for (const name of PALETTE_HIDDEN) {
      expect(declared.has(name), name).toBe(true)
    }
  })

  it('every implemented command answers available() without arguments or is on the list (grid)', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    expect(unlisted()).toEqual([])
    // With a focused item and a selection too.
    const [tile] = screen.getAllByRole('gridcell')
    if (!tile) throw new Error('no tiles')
    await user.click(tile)
    await user.keyboard('x')
    expect(unlisted()).toEqual([])
  })

  it('every implemented command answers available() without arguments or is on the list (detail)', async () => {
    const library = await renderLibrary({ search: '?view=library&item=1000' })
    await waitFor(() => expect(library.search()).toContain('item=1000'))
    await act(async () => {})
    expect(unlisted()).toEqual([])
  })
})
