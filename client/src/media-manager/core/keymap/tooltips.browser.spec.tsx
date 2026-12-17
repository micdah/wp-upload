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
import { userEvent as realUser } from 'vitest/browser'
import {
  detailRegion,
  findStageMedia,
  firstOfKind,
  probeLibrary,
} from '../../features/detail/testing'
import { folderUiStore } from '../../features/folders/store'
import { cleanupFolders } from '../../features/folders/test/cleanup'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { renderLibrary } from '../../test/renderLibrary'
import { coreStore } from '../state'
import { urlStore } from '../url/useUrlState'

// With a hover tooltip showing, Esc hides it and still does its normal
// job in the same press. floating-ui's dismiss stops the Esc's propagation
// either on the tooltip's trigger (when it has focus) or on the document
// (when focus is elsewhere); both paths are covered, with synthetic events
// and with Playwright's trusted ones (there the keymap's microtask runs
// mid-dispatch). Menus still take Esc first, and fields that claim Esc
// (the search box, a folder name) keep it.

failOnReactWarnings()
afterEach(cleanupFolders)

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

vi.mock('../../features/inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

type User = ReturnType<typeof userEvent.setup>

function tooltip(label: string): HTMLElement | undefined {
  return screen
    .queryAllByRole('tooltip')
    .find((element) => element.textContent?.includes(label))
}

/** Rests the pointer on `target` until its tooltip shows. */
async function showTooltip(
  user: Pick<User, 'hover'>,
  target: HTMLElement,
  label: string,
): Promise<void> {
  await user.hover(target)
  await waitFor(() => expect(tooltip(label)).toBeDefined())
}

function tooltipGone(label: string) {
  return waitFor(() => expect(tooltip(label)).toBeUndefined())
}

async function selectThree(user: User) {
  await user.click(screen.getAllByRole('gridcell')[0] as HTMLElement)
  await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{/Shift}')
  const bar = await screen.findByRole('group', { name: 'Selection' })
  expect(coreStore.getState().selection.size).toBe(3)
  return bar
}

async function openDetail(user: User) {
  const image = firstOfKind(probeLibrary(), 'image')
  await renderLibrary({
    search: `?item=${image.id}`,
    waitForGrid: false,
  })
  const detail = await detailRegion()
  await findStageMedia()
  return { user, detail }
}

function detailGone() {
  return waitFor(
    () => expect(screen.queryByRole('region', { name: 'Detail' })).toBeNull(),
    // The morph back can take over a second under a full parallel run.
    { timeout: 5000 },
  )
}

describe('Esc with a hover tooltip showing', () => {
  it('hides "Back to grid (Esc)" and closes detail in one press', async () => {
    const { user, detail } = await openDetail(userEvent.setup())
    const back = within(detail).getByRole('button', { name: 'Back to grid' })
    await showTooltip(user, back, 'Back to grid (Esc)')
    // Focus on the trigger: floating-ui stops the Esc on the trigger itself.
    act(() => back.focus())
    await user.keyboard('{Escape}')
    await tooltipGone('Back to grid (Esc)')
    await detailGone()
  })

  it('hides "Clear selection (Esc)" and clears the selection in one press', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const bar = await selectThree(user)
    const clear = within(bar).getByRole('button', { name: 'Clear selection' })
    await showTooltip(user, clear, 'Clear selection (Esc)')
    // Focus stays on the grid: floating-ui stops the Esc on the document.
    expect(document.activeElement?.getAttribute('role')).toBe('gridcell')
    await user.keyboard('{Escape}')
    await tooltipGone('Clear selection (Esc)')
    expect(coreStore.getState().selection.size).toBe(0)
    expect(screen.queryByRole('group', { name: 'Selection' })).toBeNull()
  })

  it('an open menu still takes the Esc first', async () => {
    const { user, detail } = await openDetail(userEvent.setup())
    const trigger = within(detail).getByRole('button', { name: 'More actions' })
    await user.click(trigger)
    await screen.findByRole('menu')
    // The pointer rests on the trigger, so its tooltip opens over the menu.
    await showTooltip(user, trigger, 'More')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await tooltipGone('More')
    expect(screen.getByRole('region', { name: 'Detail' })).toBeTruthy()
    // Detail is the next layer.
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    await user.unhover(trigger)
    await user.keyboard('{Escape}')
    await detailGone()
  })

  it('an open menu takes the Esc first with focus on its trigger too', async () => {
    const { user, detail } = await openDetail(userEvent.setup())
    const trigger = within(detail).getByRole('button', { name: 'More actions' })
    await user.click(trigger)
    await screen.findByRole('menu')
    await showTooltip(user, trigger, 'More')
    act(() => trigger.focus())
    // A passed-through Esc would close detail: the URL drops the item at once.
    let closed = false
    const stop = urlStore().subscribe(() => {
      closed ||= urlStore().get().item === null
    })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await tooltipGone('More')
    stop()
    expect(closed).toBe(false)
    expect(screen.getByRole('region', { name: 'Detail' })).toBeTruthy()
  })

  it('with trusted key events: hides "Back to grid (Esc)" and closes detail', async () => {
    const { detail } = await openDetail(userEvent.setup())
    const back = within(detail).getByRole('button', { name: 'Back to grid' })
    await showTooltip(realUser, back, 'Back to grid (Esc)')
    act(() => back.focus())
    await realUser.keyboard('{Escape}')
    await tooltipGone('Back to grid (Esc)')
    await detailGone()
  })

  it('with trusted key events: hides "Clear selection (Esc)" and clears the selection', async () => {
    await renderLibrary()
    // Synthetic clicks for the setup: tiles re-render as they hydrate.
    const bar = await selectThree(userEvent.setup())
    const clear = within(bar).getByRole('button', { name: 'Clear selection' })
    await showTooltip(realUser, clear, 'Clear selection (Esc)')
    expect(document.activeElement?.getAttribute('role')).toBe('gridcell')
    await realUser.keyboard('{Escape}')
    await tooltipGone('Clear selection (Esc)')
    expect(coreStore.getState().selection.size).toBe(0)
  })

  it('the search box still claims Esc: it clears its text and keeps focus', async () => {
    const user = userEvent.setup()
    await renderLibrary()
    const search = screen.getByRole('searchbox', { name: 'Search media' })
    await user.click(search)
    await user.keyboard('beach')
    await showTooltip(
      user,
      screen.getByRole('button', { name: 'Inspector' }),
      'Inspector',
    )
    expect(document.activeElement).toBe(search)
    await user.keyboard('{Escape}')
    await tooltipGone('Inspector')
    expect((search as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(search)
  })

  it('a folder name input still claims Esc: it cancels without committing on blur', async () => {
    const user = userEvent.setup()
    const { mock } = await renderLibrary()
    // The column is a lazy chunk.
    await screen.findByRole('tree', { name: 'Folders' })
    const before = mock.library.folderTree().folders.length
    const create = screen.getByRole('button', { name: 'New folder' })
    await user.click(create)
    const input = await screen.findByRole('textbox', {
      name: 'New folder name',
    })
    await user.keyboard('Zzz')
    // The pointer still rests on the button.
    await showTooltip(user, create, 'New folder (N)')
    expect(document.activeElement).toBe(input)
    // A commit, through a blur too, marks the create pending before it sends.
    let committed = false
    const stop = folderUiStore.subscribe((state) => {
      committed ||= state.pendingCreate !== null
    })
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'New folder name' }),
      ).toBeNull(),
    )
    stop()
    expect(committed).toBe(false)
    const folders = mock.library.folderTree().folders
    expect(folders).toHaveLength(before)
    expect(folders.some((folder) => folder.name === 'Zzz')).toBe(false)
  })
})
