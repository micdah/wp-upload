import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { coreStore } from '../../core/state'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { blocksSelectionAt } from '../../core/ui/noSelect'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'

// The inspector for trashed items: read-only with a notice, only
// Restore and Delete permanently, no Open on the preview; one item and
// several. Outside the Trash the usual actions show.

failOnReactWarnings()
afterEach(() => {
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

/** The `trash` scenario's trashed items, newest first. */
const TRASHED = [1026, 1017]

function trashGrid(): HTMLElement {
  return screen.getByRole('grid', { name: 'Trash' })
}

function trashTiles(): HTMLElement[] {
  return within(trashGrid()).getAllByRole('gridcell')
}

async function openTrash() {
  const library = await renderLibrary({
    scenario: 'trash',
    search: '?folder=trash',
    waitForGrid: false,
  })
  await screen.findByRole('grid', { name: 'Trash' }, { timeout: 5000 })
  await waitFor(() => expect(trashTiles()).toHaveLength(2))
  await waitFor(() =>
    expect(trashTiles()[0]?.getAttribute('aria-label')).not.toBe('Loading'),
  )
  await settled()
  return library
}

async function field(name: string): Promise<HTMLInputElement> {
  return (await screen.findByRole('textbox', { name })) as HTMLInputElement
}

function buttonNames(container: HTMLElement): (string | null)[] {
  return within(container)
    .getAllByRole('button')
    .map((button) => button.textContent)
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

describe('one trashed item', () => {
  it('is read-only with a notice, has no Open, and offers Restore and Delete permanently only', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await user.click(trashTiles()[0] as HTMLElement)
    expect(library.mock.library.item(TRASHED[0] as number)?.status).toBe(
      'trash',
    )

    const notice = await screen.findByTestId('trash-notice')
    expect(notice.textContent).toMatch(
      /^In the Trash · (\d+ days? left|deleted today)\. Restore it to edit it\.$/,
    )
    // Caption and Description need the full item.
    for (const name of ['Title', 'Alt text', 'Caption', 'Description']) {
      await waitFor(async () => expect((await field(name)).readOnly).toBe(true))
    }
    const actions = await screen.findByTestId('item-actions')
    expect(buttonNames(actions)).toEqual(['Restore', 'Delete permanently'])
    // Chrome for the selection guard; the read-only fields stay selectable.
    expect(actions.hasAttribute('data-mm-no-select')).toBe(true)
    expect(
      blocksSelectionAt(
        within(actions).getByRole('button', { name: 'Restore' }),
      ),
    ).toBe(true)
    expect(blocksSelectionAt(await field('Title'))).toBe(false)
    expect(
      within(actions).queryByRole('button', { name: /Edit image/ }),
    ).toBeNull()
    expect(
      within(actions).queryByRole('button', { name: 'Download' }),
    ).toBeNull()
    const preview = await screen.findByTestId('preview')
    expect(within(preview).queryByRole('button', { name: 'Open' })).toBeNull()
  })

  it('Restore takes it out of the Trash', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    const id = TRASHED[0] as number
    const title = library.mock.library.item(id)?.title
    await user.click(trashTiles()[0] as HTMLElement)
    const actions = await screen.findByTestId('item-actions')
    await user.click(within(actions).getByRole('button', { name: 'Restore' }))
    await expectToast(`Restored “${title}”`)
    await waitFor(() =>
      expect(library.mock.library.item(id)?.status).not.toBe('trash'),
    )
    await waitFor(() => expect(trashTiles()).toHaveLength(1))
    expect(Number(trashTiles()[0]?.dataset.mmTile)).toBe(TRASHED[1])
  })

  it('Delete permanently asks, then deletes it for good', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    const id = TRASHED[0] as number
    await user.click(trashTiles()[0] as HTMLElement)
    const actions = await screen.findByTestId('item-actions')
    await user.click(
      within(actions).getByRole('button', { name: 'Delete permanently' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: /^Delete “.+” permanently\?$/,
    })
    expect(within(dialog).getByText(/removed from the server/)).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast(/^Deleted “.+” permanently$/)
    await waitFor(() => expect(library.mock.library.item(id)).toBeUndefined())
    await waitFor(() => expect(trashTiles()).toHaveLength(1))
  })
})

describe('several trashed items', () => {
  async function selectBoth(): Promise<void> {
    const user = userEvent.setup()
    const [first, second] = trashTiles()
    await user.click(first as HTMLElement)
    await user.keyboard('x')
    await user.keyboard('{Control>}')
    await user.click(second as HTMLElement)
    await user.keyboard('{/Control}')
    expect([...coreStore.getState().selection].sort()).toEqual(
      [...TRASHED].sort(),
    )
  }

  it('the batch fields are read-only, with the notice and the Trash actions', async () => {
    await openTrash()
    await selectBoth()
    const notice = await screen.findByTestId('trash-notice')
    expect(notice.textContent).toBe('In the Trash. Restore them to edit them.')
    for (const name of ['title', 'alt', 'caption', 'description']) {
      const box = await screen.findByTestId(`batch-field-${name}`)
      await waitFor(() =>
        expect(
          (within(box).getByRole('textbox') as HTMLInputElement).readOnly,
        ).toBe(true),
      )
    }
    // No Replace | Append while locked.
    expect(screen.queryByRole('button', { name: 'Append' })).toBeNull()
    const actions = await screen.findByTestId('batch-actions')
    expect(buttonNames(actions)).toEqual(['Restore', 'Delete permanently'])
  })

  it('Restore restores both', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await selectBoth()
    const actions = await screen.findByTestId('batch-actions')
    await user.click(within(actions).getByRole('button', { name: 'Restore' }))
    await expectToast('Restored 2 items')
    await waitFor(() => {
      for (const id of TRASHED) {
        expect(library.mock.library.item(id)?.status).not.toBe('trash')
      }
    })
    await screen.findByText('Trash is empty')
  })

  it('Delete permanently asks, then deletes both', async () => {
    const library = await openTrash()
    const user = userEvent.setup()
    await selectBoth()
    const actions = await screen.findByTestId('batch-actions')
    await user.click(
      within(actions).getByRole('button', { name: 'Delete permanently' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete 2 items permanently?',
    })
    expect(within(dialog).getByText(/removed from the server/)).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast('Deleted 2 items permanently')
    await waitFor(() => {
      for (const id of TRASHED) {
        expect(library.mock.library.item(id)).toBeUndefined()
      }
    })
  })
})

describe('a trashed item opened by its URL (detail mode)', () => {
  it('offers the Trash actions; Delete says it is there already; Delete permanently deletes it for good', async () => {
    const library = await renderLibrary({
      scenario: 'trash',
      search: '?item=1017',
      waitForGrid: false,
    })
    const user = userEvent.setup()
    const actions = await screen.findByTestId(
      'item-actions',
      {},
      { timeout: 5000 },
    )
    expect(buttonNames(actions)).toEqual(['Restore', 'Delete permanently'])
    expect((await screen.findByTestId('trash-notice')).textContent).toMatch(
      /^In the Trash/,
    )
    // Plain Delete on a trashed item only explains.
    await user.keyboard('{Delete}')
    await expectToast(
      'Already in the Trash — use Shift+Delete to delete permanently',
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(
      within(actions).getByRole('button', { name: 'Delete permanently' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: /^Delete “.+” permanently\?$/,
    })
    expect(within(dialog).getByText(/removed from the server/)).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await waitFor(() => expect(library.mock.library.item(1017)).toBeUndefined())
  })
})

describe('outside the Trash', () => {
  it('one item has the usual actions, editable fields and Open', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    const tile = screen
      .getAllByRole('gridcell')
      .find(
        (cell) =>
          library.mock.library.item(Number(cell.dataset.mmTile))?.kind ===
          'image',
      ) as HTMLElement
    await user.click(tile)
    const actions = await screen.findByTestId('item-actions')
    expect(buttonNames(actions)).toEqual([
      expect.stringMatching(/^Edit image/),
      'Download',
      'Delete',
    ])
    expect(screen.queryByTestId('trash-notice')).toBeNull()
    await waitFor(async () =>
      expect((await field('Title')).readOnly).toBe(false),
    )
    const preview = await screen.findByTestId('preview')
    expect(within(preview).getByRole('button', { name: 'Open' })).toBeTruthy()
  })

  it('several items have Move to folder, Download and Delete', async () => {
    await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    await user.click(screen.getAllByRole('gridcell')[0] as HTMLElement)
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}')
    // Delete shows once a target is known to be deletable (its items
    // hydrated), which can lag the panel under load.
    await waitFor(() =>
      expect(buttonNames(screen.getByTestId('batch-actions'))).toEqual([
        'Move to folder',
        'Download',
        'Delete',
      ]),
    )
    expect(screen.queryByTestId('trash-notice')).toBeNull()
  })
})
