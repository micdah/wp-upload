import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'

// Esc out of an inspector field gives the keyboard back to the centre, as Esc
// in the folder tree does: the grid's focused tile, or the stage in detail
// mode. A field with unsaved text reverts it first and keeps focus. The whole
// app over the mock library, at 1280 px, where the inspector is open.

failOnReactWarnings()
afterEach(cleanupLibrary)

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

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function panel(): HTMLElement {
  return screen.getByTestId('inspector-panel')
}

/** A field of the inspector, which is a lazy chunk. */
async function field(label: string): Promise<HTMLInputElement> {
  const inspector = await screen.findByTestId(
    'inspector-panel',
    {},
    { timeout: 5000 },
  )
  return (await within(inspector).findByLabelText(label)) as HTMLInputElement
}

describe('Esc in an inspector field', () => {
  it('returns to the focused tile, after reverting unsaved text first', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const tile = tiles()[2] as HTMLElement
    await user.click(tile)
    const title = await field('Title')
    const saved = title.value
    await user.click(title)
    await user.type(title, ' oops')
    await user.keyboard('{Escape}')
    expect(title.value).toBe(saved)
    expect(document.activeElement).toBe(title)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(tile))
    // The grid has the keys again: the next Esc clears the focus.
    await user.keyboard('{Escape}')
    expect(coreStore.getState().focus).toBeNull()
  })

  it('returns to the focused tile from a field of several items', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const [first, , third] = tiles() as [HTMLElement, HTMLElement, HTMLElement]
    await user.click(first)
    await user.keyboard('{Shift>}')
    await user.click(third)
    await user.keyboard('{/Shift}')
    await user.click(await field('Caption'))
    expect(within(panel()).getByText('Editing 3 items')).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(third))
    expect(coreStore.getState().selection.size).toBe(3)
  })

  it('returns to the stage in detail mode, which stays open', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    await user.click(tiles()[1] as HTMLElement)
    await user.keyboard('{Enter}')
    const detail = await screen.findByRole('region', { name: 'Detail' })
    await user.click(await field('Title'))
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(document.activeElement?.hasAttribute('data-mm-detail')).toBe(true),
    )
    expect(detail.isConnected).toBe(true)
  })
})
