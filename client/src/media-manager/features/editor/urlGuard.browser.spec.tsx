import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { openFolder } from '../folders/actions'
import { folderUiStore } from '../folders/store'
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

    const spoken: string[] = []
    const stop = subscribeAnnouncements((message) => spoken.push(message))
    await goToSpring()
    await asked()
    act(() => answerPendingConfirm(false))
    expect(spoken).not.toContain('Showing “Spring campaign”')
    expect(search()).not.toContain('folder=')
    expect(coreStore.getState().overlay).toBe('editor')
    expect(editorStore.getState().session?.turns).toBe(90)

    await goToSpring()
    await asked()
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(search()).toContain('folder=7'))
    // Once it applies, it says so.
    await waitFor(() => expect(spoken).toContain('Showing “Spring campaign”'))
    stop()
    await closedForGood()
  })

  it('asks before a folder opens from the tree (the column is inert while editing)', async () => {
    const { user, search } = await openEditor()
    await makeEdit(user)
    const tree = screen.getByRole('complementary', { name: 'Folders' })
    expect(tree.inert).toBe(true)
    const spoken: string[] = []
    const stop = subscribeAnnouncements((message) => spoken.push(message))
    const focusedBefore = folderUiStore.getState().focusedRow
    // The tree's own click handler.
    act(() => openFolder(7))
    await asked()
    // Held: nothing announced or focused yet.
    expect(spoken.filter((message) => message.startsWith('Showing'))).toEqual(
      [],
    )
    expect(folderUiStore.getState().focusedRow).toBe(focusedBefore)
    act(() => answerPendingConfirm(false))
    expect(search()).not.toContain('folder=')
    expect(coreStore.getState().overlay).toBe('editor')
    expect(spoken.filter((message) => message.startsWith('Showing'))).toEqual(
      [],
    )
    // Discard: the change applies, then it is announced and focused.
    act(() => openFolder(7))
    await asked()
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(search()).toContain('folder=7'))
    expect(folderUiStore.getState().focusedRow).toBe(7)
    expect(
      spoken.filter((message) => message.startsWith('Showing')),
    ).toHaveLength(1)
    stop()
    await closedForGood()
  })

  it('holds a folder change in detail mode without a word, even to the folder shown', async () => {
    const { user, search } = await openEditor('?view=library&folder=7')
    act(() => urlStore().openItem(ID))
    act(() => coreStore.getState().selectInspectorTab('edit'))
    await screen.findByRole('region', { name: /^Editing / })
    await makeEdit(user)
    const spoken: string[] = []
    const stop = subscribeAnnouncements((message) => spoken.push(message))
    const focusedBefore = folderUiStore.getState().focusedRow
    // The folder is the one shown; leaving the item is what is held.
    act(() => openFolder(7))
    await asked()
    expect(spoken.filter((message) => message.startsWith('Showing'))).toEqual(
      [],
    )
    expect(folderUiStore.getState().focusedRow).toBe(focusedBefore)
    act(() => answerPendingConfirm(false))
    expect(search()).toContain(`item=${ID}`)
    expect(spoken.filter((message) => message.startsWith('Showing'))).toEqual(
      [],
    )
    stop()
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

  it('asks once for two Backs while the prompt is open; Discard goes back once', async () => {
    const { user, history, search } = await openEditor('?view=library')
    act(() => urlStore().openItem(ID))
    act(() => coreStore.getState().selectInspectorTab('edit'))
    await screen.findByRole('region', { name: /^Editing / })
    await makeEdit(user)

    act(() => {
      history.go(-1)
      history.flush()
    })
    await asked()
    // A second Back while the prompt is open: held without a second prompt.
    act(() => {
      history.go(-1)
      history.flush()
    })
    expect(history.entries()).toEqual({
      searches: ['?view=library', `?view=library&item=${ID}`],
      index: 1,
    })
    act(() => answerPendingConfirm(true))
    act(() => history.flush())
    expect(pendingConfirm()).toBeNull()
    await waitFor(() => expect(search()).toBe('?view=library'))
    await closedForGood()
    // Nothing left to answer, and the inspector stays open on Info.
    expect(pendingConfirm()).toBeNull()
    expect(coreStore.getState().panels.inspectorOpen).toBe(true)
  })

  it('holds Back without asking while the palette’s folder change asks; Discard goes to the folder', async () => {
    const { user, history, search } = await openEditor()
    await makeEdit(user)
    act(() => urlStore().navigate({ folder: 7 }))
    await asked()
    act(() => {
      history.go(-1)
      history.flush()
    })
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(search()).toContain('folder=7'))
    await closedForGood()
    expect(pendingConfirm()).toBeNull()
    expect(search()).toContain('folder=7')
  })
})
