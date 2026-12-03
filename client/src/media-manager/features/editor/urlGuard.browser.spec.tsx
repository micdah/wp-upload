import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { openFolder } from '../folders/actions'
import { editorStore } from './store'

// URL changes that take the canvas off its image (another folder, Back and
// Forward) ask "Discard your edits?" while the session has edits (D86).

failOnReactWarnings()

afterEach(() => {
  cleanupLibrary()
})

const ID = 1003

async function openEditor(search = '?view=library') {
  const user = userEvent.setup()
  const rendered = await renderLibrary({ search })
  // Tiles read "Loading" until their items are in the cache.
  await waitFor(() =>
    expect(screen.queryAllByRole('gridcell', { name: 'Loading' })).toEqual([]),
  )
  act(() => {
    const core = coreStore.getState()
    core.setPanels({ inspectorOpen: true, inspectorTab: 'info' })
    core.selectOnly(ID)
  })
  act(() => coreStore.getState().selectInspectorTab('edit'))
  await screen.findByRole('region', { name: /^Editing / })
  return { ...rendered, user }
}

async function makeEdit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    within(screen.getByTestId('inspector-panel')).getByRole('button', {
      name: 'Rotate right',
    }),
  )
  expect(editorStore.getState().session?.turns).toBe(90)
}

/** The canvas is gone, back on the tab before Edit, and stays gone. */
async function closedForGood(): Promise<void> {
  await waitFor(() => expect(coreStore.getState().overlay).toBeNull())
  // The canvas hands focus back to the item's tile a frame later.
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(coreStore.getState().overlay).toBeNull()
  expect(coreStore.getState().panels.inspectorTab).toBe('info')
  expect(editorStore.getState().session).toBeNull()
}

async function asked(): Promise<void> {
  await waitFor(() =>
    expect(pendingConfirm()?.title).toBe('Discard your edits?'),
  )
}

describe('URL changes while editing', () => {
  it('asks before the palette goes to another folder: Keep editing stays, Discard goes', async () => {
    const { user, search } = await openEditor()
    await makeEdit(user)

    const goToSpring = async () => {
      await user.keyboard('{Control>}k{/Control}')
      const input = await screen.findByRole('combobox', {
        name: 'Search actions, folders and media',
      })
      await waitFor(() => expect(document.activeElement).toBe(input))
      await user.type(input, 'spring')
      await within(
        screen.getByRole('dialog', { name: 'Command palette' }),
      ).findByRole('option', { name: /^Spring campaign/ })
      await user.keyboard('{Enter}')
    }

    await goToSpring()
    await asked()
    act(() => answerPendingConfirm(false))
    expect(search()).not.toContain('folder=')
    expect(coreStore.getState().overlay).toBe('editor')
    expect(editorStore.getState().session?.turns).toBe(90)

    await goToSpring()
    await asked()
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(search()).toContain('folder=7'))
    await closedForGood()
  })

  it('asks before a folder opens from the tree (the column is inert while editing)', async () => {
    const { user, search } = await openEditor()
    await makeEdit(user)
    const tree = screen.getByRole('complementary', { name: 'Folders' })
    expect(tree.inert).toBe(true)
    // The tree's own click handler.
    act(() => openFolder(7))
    await asked()
    act(() => answerPendingConfirm(false))
    expect(search()).not.toContain('folder=')
    expect(coreStore.getState().overlay).toBe('editor')
  })

  it('lets an unchanged session go without asking', async () => {
    const { search } = await openEditor()
    act(() => urlStore().navigate({ folder: 7, item: null }))
    expect(pendingConfirm()).toBeNull()
    expect(search()).toContain('folder=7')
    await closedForGood()
  })

  it('doesn’t ask for a change that keeps the image (a filter)', async () => {
    const { user, search } = await openEditor()
    await makeEdit(user)
    act(() => urlStore().navigate({ sort: 'title-asc' }))
    expect(pendingConfirm()).toBeNull()
    expect(search()).toContain('sort=title-asc')
    expect(coreStore.getState().overlay).toBe('editor')
  })

  it('puts Back out of detail back on Keep editing, and goes back on Discard', async () => {
    const { user, history, search } = await openEditor('?view=library')
    act(() => urlStore().openItem(ID))
    // Entering detail closes the canvas: open it again on the stage item.
    act(() => coreStore.getState().selectInspectorTab('edit'))
    await screen.findByRole('region', { name: /^Editing / })
    await makeEdit(user)
    expect(history.entries()).toEqual({
      searches: ['?view=library', `?view=library&item=${ID}`],
      index: 1,
    })

    act(() => {
      history.go(-1)
      history.flush()
    })
    await asked()
    // The detail entry is back on top; the app never left it.
    expect(history.entries()).toEqual({
      searches: ['?view=library', `?view=library&item=${ID}`],
      index: 1,
    })
    expect(urlStore().get().item).toBe(ID)
    act(() => answerPendingConfirm(false))
    expect(coreStore.getState().overlay).toBe('editor')
    expect(editorStore.getState().session?.turns).toBe(90)

    act(() => {
      history.go(-1)
      history.flush()
    })
    await asked()
    act(() => answerPendingConfirm(true))
    act(() => history.flush())
    await waitFor(() => expect(search()).toBe('?view=library'))
    expect(history.entries().index).toBe(0)
    expect(urlStore().get().item).toBeNull()
    await closedForGood()
  })
})
