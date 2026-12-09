import { notifications } from '@mantine/notifications'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { getCurrentCollection } from '../../core/collection/hooks'
import { runCommand } from '../../core/commands/registry'
import { cachedItem } from '../../core/data/items'
import { coreStore } from '../../core/state'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { mockNetwork } from '../../test/msw'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../../test/renderLibrary'
import { trashQueryClient } from './runtime'

// An Author's mixed selection (D9, system.md §2 and §7): only their own
// items are trashed or deleted, and the toast or the confirm says how many
// were left alone. All foreign: nothing happens, and the toast says why.

failOnReactWarnings()
afterEach(() => {
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

interface Split {
  own: number[]
  foreign: number[]
}

/**
 * The Author's own and others' items among those in view whose tiles the
 * app has loaded (the split reads the cache; unloaded ones go to the server).
 */
async function ownAndForeign(library: RenderedLibrary): Promise<Split> {
  const queryClient = await trashQueryClient()
  const viewer = library.mock.library.viewer.id
  let split: Split = { own: [], foreign: [] }
  await waitFor(() => {
    split = { own: [], foreign: [] }
    for (const id of getCurrentCollection()?.ids ?? []) {
      if (!cachedItem(queryClient, id)) continue
      const author = library.mock.library.item(id)?.authorId
      ;(author === viewer ? split.own : split.foreign).push(id)
    }
    expect(split.own.length).toBeGreaterThanOrEqual(2)
    expect(split.foreign.length).toBeGreaterThanOrEqual(2)
  })
  return split
}

/** The `items/delete` requests' ids (the fake still answers them). */
function recordDeletes(): number[][] {
  const requests: number[][] = []
  mockNetwork.use(
    http.post('*/api/library/items/delete', async ({ request }) => {
      const body = (await request.clone().json()) as { ids: number[] }
      requests.push(body.ids)
      return undefined
    }),
  )
  return requests
}

/** Delete (`permanent`: Shift+Delete) on these items. */
function deleteSelection(ids: readonly number[], permanent = false): void {
  act(() => coreStore.getState().setSelection(ids))
  act(() => {
    runCommand('items.delete', permanent ? { permanent } : undefined)
  })
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

describe('an Author’s mixed selection, Trash on (author,trash)', () => {
  it('moves only their own items, and says how many were skipped', async () => {
    const library = await renderLibrary({ scenario: 'author,trash' })
    const user = userEvent.setup()
    const { own, foreign } = await ownAndForeign(library)
    const mine = own.slice(0, 2)
    const theirs = foreign.slice(0, 1)
    const requests = recordDeletes()
    deleteSelection([...mine, ...theirs])

    // The confirm counts only their own, and says how many stay (D93).
    const dialog = await screen.findByRole('dialog', {
      name: 'Move 2 items to Trash?',
    })
    expect(
      within(dialog).getByText(
        '1 item uploaded by others stays: you can only delete your own media.',
      ),
    ).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Move to Trash' }),
    )
    await expectToast(
      'Moved 2 items to Trash · 1 item skipped: you can only delete your own media',
    )
    await waitFor(() => {
      for (const id of mine) {
        expect(library.mock.library.item(id)?.status).toBe('trash')
      }
    })
    expect(library.mock.library.item(theirs[0] as number)?.status).not.toBe(
      'trash',
    )
    // Others' items aren't even sent.
    expect(requests).toEqual([mine])
  })

  it('all foreign: no confirm, nothing changes, and the toast says why', async () => {
    const library = await renderLibrary({ scenario: 'author,trash' })
    const { foreign } = await ownAndForeign(library)
    const theirs = foreign.slice(0, 2)
    const requests = recordDeletes()
    deleteSelection(theirs)
    await expectToast('You can only delete your own media')
    expect(screen.queryByRole('dialog')).toBeNull()
    for (const id of theirs) {
      expect(library.mock.library.item(id)?.status).not.toBe('trash')
    }
    // The selection stays as it was.
    expect([...coreStore.getState().selection].sort()).toEqual(
      [...theirs].sort(),
    )
    expect(requests).toEqual([])
  })
})

describe('an Author’s mixed selection, Trash off (author)', () => {
  it('the confirm says how many stay; only their own items go', async () => {
    const library = await renderLibrary({ scenario: 'author' })
    const user = userEvent.setup()
    const { own, foreign } = await ownAndForeign(library)
    const mine = own.slice(0, 2)
    const theirs = foreign.slice(0, 2)
    deleteSelection([...mine, ...theirs], true)

    const dialog = await screen.findByRole('dialog', {
      name: 'Delete 2 items permanently?',
    })
    expect(
      within(dialog).getByText(
        '2 items uploaded by others stay: you can only delete your own media.',
      ),
    ).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete permanently' }),
    )
    await expectToast(
      'Deleted 2 items permanently · 2 items skipped: you can only delete your own media',
    )
    await waitFor(() => {
      for (const id of mine) {
        expect(library.mock.library.item(id)).toBeUndefined()
      }
    })
    for (const id of theirs) {
      expect(library.mock.library.item(id)).toBeDefined()
    }
  })

  it('one foreign item: the confirm’s line is singular', async () => {
    const library = await renderLibrary({ scenario: 'author' })
    const { own, foreign } = await ownAndForeign(library)
    deleteSelection([own[0] as number, foreign[0] as number], true)
    // One item goes: the title names it.
    const dialog = await screen.findByRole('dialog', {
      name: /^Delete “.+” permanently\?$/,
    })
    expect(
      within(dialog).getByText(
        '1 item uploaded by others stays: you can only delete your own media.',
      ),
    ).toBeTruthy()
  })

  it('all foreign: no confirm, nothing changes', async () => {
    const library = await renderLibrary({ scenario: 'author' })
    const { foreign } = await ownAndForeign(library)
    const theirs = foreign.slice(0, 2)
    const requests = recordDeletes()
    deleteSelection(theirs, true)
    await expectToast('You can only delete your own media')
    expect(screen.queryByRole('dialog')).toBeNull()
    for (const id of theirs) {
      expect(library.mock.library.item(id)).toBeDefined()
    }
    expect(requests).toEqual([])
  })
})
