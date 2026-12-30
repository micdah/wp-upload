import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import type { UsageContext } from '../../../../../shared/constants'
import type { UsageRef } from '../../../../../shared/schemas'
import { getCurrentCollection } from '../../core/collection/hooks'
import { runCommand } from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { urlStore } from '../../core/url/useUrlState'
import { mockContext } from '../../mocks/context'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { mockNetwork } from '../../test/msw'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../../test/renderLibrary'

// The two Delete confirms through the real app. Move to Trash: the title,
// the restore line, the hidden-by-filters line, focus on its button, Esc and
// Enter. Delete permanently (Shift+Delete): the title, thumbnails,
// where-used (from `usage`, answered here by a handler in front of the
// fake), the hidden-by-filters line, type-to-confirm at 25, Esc, and the
// toast without Undo.

failOnReactWarnings()
afterEach(() => {
  // A failed test must not leave its dialog queued in front of the next one.
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

interface UsageEntry {
  count: number
  unreadable?: number
  refs: UsageRef[]
}

function ref(
  title: string,
  postTypeLabel = 'Post',
  contexts: UsageContext[] = ['image-block'],
): UsageRef {
  return {
    postId: 500 + title.length,
    postType: postTypeLabel.toLowerCase(),
    postTypeLabel,
    title,
    status: 'publish',
    editUrl: null,
    viewUrl: null,
    contexts,
  }
}

/** `usage` from `entries`; other items are used nowhere. */
function usage(entries: Record<number, UsageEntry> = {}, complete = true) {
  return http.get('*/api/library/usage', ({ request }) => {
    const ids = (new URL(request.url).searchParams.get('ids') ?? '')
      .split(',')
      .map(Number)
    const answer = mockContext().library.usage(ids)
    return HttpResponse.json({
      ...answer,
      complete,
      items: ids.map((id) => ({
        id,
        unreadable: 0,
        ...(entries[id] ?? { count: 0, refs: [] }),
      })),
    })
  })
}

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function collectionIds(): number[] {
  return [...(getCurrentCollection()?.ids ?? [])]
}

/** Items in view whose file names show untruncated in the where-used lines. */
function shortNamed(library: RenderedLibrary, count: number): number[] {
  const ids = collectionIds().filter((id) => {
    const name = library.mock.library.item(id)?.filename ?? ''
    return name.length > 0 && name.length <= 28
  })
  expect(ids.length).toBeGreaterThanOrEqual(count)
  return ids.slice(0, count)
}

function select(ids: readonly number[]): void {
  act(() => coreStore.getState().setSelection(ids))
}

/** Shift+Delete's command: delete the targets permanently. */
function deleteTargets(): void {
  act(() => {
    runCommand('items.delete', { permanent: true })
  })
}

async function openDialog(name: string | RegExp): Promise<HTMLElement> {
  return screen.findByRole('dialog', { name }, { timeout: 5000 })
}

/** The where-used notice once `usage` and the items have loaded. */
async function usageNotice(dialog: HTMLElement): Promise<HTMLElement> {
  await within(dialog).findByTestId('usage-notice')
  // The loading line is another element than the answer.
  await waitFor(() =>
    expect(within(dialog).getByTestId('usage-notice').textContent).not.toMatch(
      /^Checking/,
    ),
  )
  return within(dialog).getByTestId('usage-notice')
}

function usageLines(notice: HTMLElement): string[][] {
  return within(notice)
    .queryAllByRole('listitem')
    .map((line) => [...line.children].map((part) => part.textContent ?? ''))
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

describe('the Move-to-Trash confirm', () => {
  it('one item: its title and the restore line; focus on Move to Trash; Esc cancels, Enter moves it', async () => {
    const library = await renderLibrary({ scenario: 'trash' })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const tile = tiles().find((cell) => {
      const title = library.mock.library.item(
        Number(cell.dataset.mmTile),
      )?.title
      return title && title.length <= 40
    }) as HTMLElement
    const id = Number(tile.dataset.mmTile)
    const title = library.mock.library.item(id)?.title as string
    await user.click(tile)
    await user.keyboard('{Delete}')

    const dialog = await openDialog(`Move “${title}” to Trash?`)
    expect(
      within(dialog).getByText(
        'You can restore it from the Trash for 30 days.',
      ),
    ).toBeTruthy()
    // Small: no thumbnails or where-used, and no typing.
    expect(within(dialog).queryByTestId('usage-notice')).toBeNull()
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe('Move to Trash'),
    )
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(id),
      ),
    )
    expect(library.mock.library.item(id)?.status).not.toBe('trash')

    await user.keyboard('{Backspace}')
    await openDialog(`Move “${title}” to Trash?`)
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe('Move to Trash'),
    )
    await user.keyboard('{Enter}')
    await expectToast(`Moved “${title}” to Trash`)
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
    await waitFor(() =>
      expect(library.mock.library.item(id)?.status).toBe('trash'),
    )
  })

  it('several items: the count, and how many the filters hide; 25 need no typing', async () => {
    await renderLibrary({ scenario: 'trash' })
    // 1085 has alt text, 1082 has none (inspector/batch.browser.spec.tsx).
    select([1085, 1082])
    act(() => urlStore().navigate({ alt: 'missing' }))
    await waitFor(() => {
      const shown = collectionIds()
      expect(shown).toContain(1082)
      expect(shown).not.toContain(1085)
    })
    act(() => {
      runCommand('items.delete')
    })
    const dialog = await openDialog('Move 2 items to Trash?')
    expect(
      within(dialog).getByText(
        'You can restore them from the Trash for 30 days.',
      ),
    ).toBeTruthy()
    expect(
      within(dialog).getByText('1 of them is hidden by the current filters.'),
    ).toBeTruthy()
    act(() => answerPendingConfirm(false))

    act(() => urlStore().navigate({ alt: null }))
    await waitFor(() => expect(collectionIds().length).toBeGreaterThan(25))
    select(collectionIds().slice(0, 25))
    act(() => {
      runCommand('items.delete')
    })
    const many = await openDialog('Move 25 items to Trash?')
    expect(within(many).queryByRole('textbox')).toBeNull()
  })
})

describe('the permanent-delete confirm (Trash off)', () => {
  it('one item: its title, why, where it’s used; Esc cancels and gives the tile its focus back', async () => {
    const library = await renderLibrary({ handlers: [usage()] })
    const user = userEvent.setup()
    await waitFor(() => expect(tiles().length).toBeGreaterThan(3))
    const tile = tiles().find((cell) => {
      const title = library.mock.library.item(
        Number(cell.dataset.mmTile),
      )?.title
      return title && title.length <= 40
    }) as HTMLElement
    const id = Number(tile.dataset.mmTile)
    const title = library.mock.library.item(id)?.title as string
    mockNetwork.use(
      usage({
        [id]: {
          count: 2,
          refs: [ref('Spring launch'), ref('About us', 'Page', ['content'])],
        },
      }),
    )
    await user.click(tile)
    await user.keyboard('{Shift>}{Delete}{/Shift}')

    const dialog = await openDialog(`Delete “${title}” permanently?`)
    expect(
      within(dialog).getByText(
        'This site has no media trash, so this can’t be undone. The files and all their sizes are removed from the server.',
      ),
    ).toBeTruthy()
    const notice = await usageNotice(dialog)
    expect(notice.textContent).toMatch(
      /^Used in 2 places\. These will show a broken image or link\./,
    )
    expect(notice.textContent).not.toMatch(/featured image/)
    // One item: no file names.
    expect(usageLines(notice)).toEqual([
      ['Spring launch', 'post'],
      ['About us', 'page'],
    ])
    expect(notice.textContent).not.toMatch(/more/)
    expect(notice.textContent).not.toMatch(/may be incomplete/)
    // No type-to-confirm under 25.
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    expect(document.activeElement?.textContent).toBe('Cancel')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(id),
      ),
    )
    expect(library.mock.library.item(id)).toBeDefined()
  })

  it('several items: thumbnails of 5 and +N, featured uses, 4 posts with their files, and N more', async () => {
    const library = await renderLibrary()
    const ids = shortNamed(library, 7)
    const [a = 0, b = 0, c = 0] = ids
    mockNetwork.use(
      usage({
        [a]: {
          count: 3,
          refs: [
            ref('Hero post', 'Post', ['featured', 'image-block']),
            ref('Gallery', 'Page', ['gallery-block']),
            ref('News'),
          ],
        },
        [b]: { count: 2, refs: [ref('Team page', 'Page'), ref('Blog')] },
        // Counted, but its refs aren't listed (only 4 are).
        [c]: { count: 4, refs: [ref('One'), ref('Two'), ref('Three')] },
      }),
    )
    select(ids)
    deleteTargets()

    const dialog = await openDialog('Delete 7 items permanently?')
    const body = within(dialog).getByTestId('delete-confirm')
    const thumbs = body.firstElementChild as HTMLElement
    expect(thumbs.children).toHaveLength(6)
    expect(thumbs.lastElementChild?.textContent).toBe('+2')

    const notice = await usageNotice(dialog)
    expect(notice.textContent).toMatch(
      /^Used in 9 places\. These will show a broken image or link, and lose their featured image\./,
    )
    const fileOf = (id: number) => library.mock.library.item(id)?.filename
    expect(usageLines(notice)).toEqual([
      ['Hero post', `post · featured image · ${fileOf(a)}`],
      ['Gallery', `page · ${fileOf(a)}`],
      ['News', `post · ${fileOf(a)}`],
      ['Team page', `page · ${fileOf(b)}`],
    ])
    expect(within(notice).getByText('and 5 more')).toBeTruthy()
    expect(
      within(dialog).getByText(
        'This site has no media trash, so this can’t be undone. The files and all their sizes are removed from the server.',
      ),
    ).toBeTruthy()
    await userEvent.setup().keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    for (const id of ids) {
      expect(library.mock.library.item(id)).toBeDefined()
    }
  })

  it('says where it is used only as places the user can’t view, with no empty list', async () => {
    const library = await renderLibrary()
    const [id = 0, other = 0] = shortNamed(library, 2)
    mockNetwork.use(
      usage({
        [id]: { count: 1, unreadable: 1, refs: [] },
        [other]: { count: 3, unreadable: 2, refs: [ref('Spring launch')] },
      }),
    )
    select([id])
    deleteTargets()
    // An untitled item is named by its count.
    const single = await usageNotice(
      await openDialog(/^Delete (“.*”|1 item) permanently\?$/),
    )
    expect(single.textContent).toMatch(
      /^Used in 1 place you can’t view\. These will show a broken image or link\./,
    )
    expect(within(single).queryByRole('list')).toBeNull()
    expect(single.textContent).not.toMatch(/more/)
    await userEvent.setup().keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    select([other])
    deleteTargets()
    const mixed = await usageNotice(
      await openDialog(/^Delete (“.*”|1 item) permanently\?$/),
    )
    expect(mixed.textContent).toMatch(/^Used in 3 places\. /)
    expect(usageLines(mixed)).toEqual([['Spring launch', 'post']])
    expect(within(mixed).getByText('and 2 places you can’t view')).toBeTruthy()
    expect(mixed.textContent).not.toMatch(/more/)
  })

  it('items used nowhere get the neutral line', async () => {
    const library = await renderLibrary({ handlers: [usage()] })
    const ids = shortNamed(library, 2)
    select(ids)
    deleteTargets()
    const dialog = await openDialog('Delete 2 items permanently?')
    const notice = await usageNotice(dialog)
    expect(notice.textContent).toBe('Not used in any post or page we know of.')
    expect(usageLines(notice)).toEqual([])
  })

  it('says the list may be incomplete while the usage index is building', async () => {
    const library = await renderLibrary()
    const [id = 0, other = 0] = shortNamed(library, 2)
    mockNetwork.use(usage({ [id]: { count: 1, refs: [ref('News')] } }, false))
    select([id, other])
    deleteTargets()
    const dialog = await openDialog('Delete 2 items permanently?')
    const notice = await usageNotice(dialog)
    expect(notice.textContent).toMatch(/^Used in 1 place\./)
    expect(notice.textContent).toMatch(
      /This may be incomplete: the usage index is still being built\.$/,
    )

    await userEvent.setup().keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Used nowhere, but not known for sure.
    mockNetwork.use(usage({}, false))
    select([other])
    deleteTargets()
    const again = await openDialog(/permanently\?$/)
    const neutral = await usageNotice(again)
    expect(neutral.textContent).toBe(
      'Not used in any post or page we know of.This may be incomplete: the usage index is still being built.',
    )
  })

  it('says how many of the targets the filters hide', async () => {
    await renderLibrary({ handlers: [usage()] })
    // 1085 has alt text, 1082 has none (inspector/batch.browser.spec.tsx).
    select([1085, 1082])
    act(() => urlStore().navigate({ alt: 'missing' }))
    await waitFor(() => {
      const shown = collectionIds()
      expect(shown).toContain(1082)
      expect(shown).not.toContain(1085)
    })
    expect(coreStore.getState().selection.size).toBe(2)
    deleteTargets()
    const dialog = await openDialog('Delete 2 items permanently?')
    expect(
      within(dialog).getByText('1 of them is hidden by the current filters.'),
    ).toBeTruthy()
  })

  it('from 25 items, the count must be typed; the toast has no Undo', async () => {
    const library = await renderLibrary({ handlers: [usage()] })
    const user = userEvent.setup()
    const ids = collectionIds().slice(0, 25)
    expect(ids).toHaveLength(25)
    select(ids)
    deleteTargets()

    const dialog = await openDialog('Delete 25 items permanently?')
    const field = within(dialog).getByRole('textbox', {
      name: 'Type 25 to delete them',
    })
    await waitFor(() => expect(document.activeElement).toBe(field))
    const confirmButton = within(dialog).getByRole('button', {
      name: 'Delete permanently',
    }) as HTMLButtonElement
    expect(confirmButton.disabled).toBe(true)
    await user.keyboard('2')
    expect(confirmButton.disabled).toBe(true)
    await user.keyboard('6')
    expect(confirmButton.disabled).toBe(true)
    await user.keyboard('{Backspace}5')
    expect(confirmButton.disabled).toBe(false)
    await user.click(confirmButton)

    await expectToast('Deleted 25 items permanently')
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    await waitFor(() => {
      for (const id of ids) {
        expect(library.mock.library.item(id)).toBeUndefined()
      }
    })
    expect(coreStore.getState().selection.size).toBe(0)
  })

  it('24 items need no typing', async () => {
    await renderLibrary({ handlers: [usage()] })
    select(collectionIds().slice(0, 24))
    deleteTargets()
    const dialog = await openDialog('Delete 24 items permanently?')
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    expect(
      (
        within(dialog).getByRole('button', {
          name: 'Delete permanently',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false)
  })
})
