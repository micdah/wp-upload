import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandAvailability, runCommand } from '../../core/commands/registry'
import { coreStore, resetSession } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import {
  clearEditorFaults,
  failNextImageJob,
  setSlowJobMs,
} from '../../mocks/handlers/editor'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settledBeforeTeardown } from '../../test/settle'
import { editorStore, tasksStore } from './store'

// File maintenance in the Edit panel: Restore original,
// Regenerate (one, several), Replace file; the other states (Trash, still
// processing); the palette commands; the logout reset. 1009 was edited in
// place; 1029 is still processing; 1088 is a PDF.

failOnReactWarnings()

let spoken: string[] = []
let stopListening: () => void = () => {}

beforeEach(() => {
  spoken = []
  stopListening = subscribeAnnouncements((message) => spoken.push(message))
})

afterEach(async () => {
  stopListening()
  clearEditorFaults()
  // Let the refetches a finished job started settle before the fake goes.
  await settledBeforeTeardown()
  cleanupLibrary()
})

function panel(): HTMLElement {
  return screen.getByTestId('inspector-panel')
}

function said(text: string | RegExp): boolean {
  return spoken.some((message) =>
    typeof text === 'string' ? message.includes(text) : text.test(message),
  )
}

async function showEdit(ids: number[], scenario = 'normal') {
  const rendered = await renderLibrary({ scenario })
  act(() => {
    const core = coreStore.getState()
    core.setPanels({ inspectorOpen: true, inspectorTab: 'edit' })
    core.setSelection(ids)
  })
  await screen.findByTestId('inspector-panel')
  return rendered
}

function jpeg(name: string, type = 'image/jpeg'): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], name, {
    type,
  })
}

describe('file maintenance', () => {
  it('restores the original after a confirm, with progress in place', async () => {
    const user = userEvent.setup()
    const { mock } = await showEdit([1009])
    setSlowJobMs(400)
    failNextImageJob('slow', 'restore')
    const restore = await within(panel()).findByRole('button', {
      name: 'Restore original',
    })
    await user.click(restore)
    await waitFor(() =>
      expect(pendingConfirm()?.title).toBe('Restore the original image?'),
    )
    act(() => answerPendingConfirm(true))
    expect(await within(panel()).findByTestId('editor-task')).toBeTruthy()
    await waitFor(
      () =>
        expect(said('Original restored — thumbnails regenerated')).toBe(true),
      { timeout: 6000 },
    )
    expect(mock.library.item(1009)?.restorable).toBe(false)
    await waitFor(() =>
      expect(
        within(panel()).queryByRole('button', { name: 'Restore original' }),
      ).toBeNull(),
    )
  })

  it('regenerates one image, and several with N / M and the skipped SVG', async () => {
    const user = userEvent.setup()
    await showEdit([1003])
    await user.click(
      await within(panel()).findByRole('button', {
        name: 'Regenerate thumbnails',
      }),
    )
    await waitFor(
      () => expect(said(/^Thumbnails regenerated \(\d+ sizes\)/)).toBe(true),
      {
        timeout: 6000,
      },
    )

    setSlowJobMs(1600)
    failNextImageJob('slow', 'regenerate')
    act(() => coreStore.getState().setSelection([1000, 1001, 1002]))
    await user.click(
      await within(panel()).findByRole('button', {
        name: /^Regenerate thumbnails \(3\)/,
      }),
    )
    const task = await within(panel()).findByTestId('editor-task')
    expect(task.textContent).toMatch(/\d+ \/ 3/)
    await waitFor(
      () =>
        expect(
          said(/^Thumbnails regenerated for 3 images \(\d+ sizes\)$/),
        ).toBe(true),
      { timeout: 8000 },
    )
  })

  it('replaces a file: checks the type first, confirms, uploads, regenerates', async () => {
    const user = userEvent.setup()
    const { mock } = await showEdit([1003])
    const input = (await within(panel()).findByTestId(
      'replace-input',
    )) as HTMLInputElement
    const zone = within(panel()).getByTestId('replace-zone')
    expect(zone.hasAttribute('data-mm-drop-zone')).toBe(true)

    // A PNG for a JPEG: nothing is sent.
    fireEvent.change(input, {
      target: { files: [jpeg('new.png', 'image/png')] },
    })
    await waitFor(() =>
      expect(said(/That’s a PNG file. Choose a JPEG file/)).toBe(true),
    )
    expect(pendingConfirm()).toBeNull()

    fireEvent.change(input, { target: { files: [jpeg('new.jpg')] } })
    await waitFor(() => expect(pendingConfirm()).not.toBeNull())
    const body = String(pendingConfirm()?.body)
    expect(body).toContain(
      'The ID and URL stay the same and all sizes are regenerated.',
    )
    expect(body).toContain(
      'Posts that embedded an old size keep showing the old image until the item is deleted.',
    )
    expect(body).toMatch(/Used in 2 places/)
    act(() => answerPendingConfirm(true))
    await waitFor(
      () => expect(said('File replaced — thumbnails regenerated')).toBe(true),
      { timeout: 6000 },
    )
    expect(mock.library.item(1003)?.filesize).toBe(7)
    await user.click(document.body)
  })

  it('names no post in the replace confirm when the only uses are in posts the user can’t view', async () => {
    const { mock } = await showEdit([1003], 'author')
    const item = mock.library.item(1003)
    if (!item) throw new Error('no item 1003')
    // 210 is another user's private page.
    item.usage = [{ postId: 210, contexts: ['image-block'] }]
    const input = (await within(panel()).findByTestId(
      'replace-input',
    )) as HTMLInputElement
    fireEvent.change(input, { target: { files: [jpeg('new.jpg')] } })
    await waitFor(() => expect(pendingConfirm()).not.toBeNull())
    const body = String(pendingConfirm()?.body)
    expect(body).toContain(
      'Used in 1 place — they show the new file right away.',
    )
    expect(body).not.toContain('Internal')
    act(() => answerPendingConfirm(false))
  })

  it('says why a replace failed, after the confirm', async () => {
    await showEdit([1003])
    const input = (await within(panel()).findByTestId(
      'replace-input',
    )) as HTMLInputElement
    const file = jpeg('new.jpg')
    failNextImageJob('error', 'replace')
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(pendingConfirm()).not.toBeNull())
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(said(/^File not replaced:/)).toBe(true), {
      timeout: 6000,
    })
  })

  it('disables the File section while edits are unsaved', async () => {
    const user = userEvent.setup()
    await showEdit([1003])
    await screen.findByRole('region', { name: /^Editing / })
    const regenerate = await within(panel()).findByRole('button', {
      name: 'Regenerate thumbnails',
    })
    expect((regenerate as HTMLButtonElement).disabled).toBe(false)
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate left' }),
    )
    expect((regenerate as HTMLButtonElement).disabled).toBe(true)
    expect(
      within(panel()).getByText('Save or cancel your edits first.'),
    ).toBeTruthy()
    expect(commandAvailability('editor.regenerate')).toMatchObject({
      ok: false,
      code: 'unsaved',
    })
  })
})

describe('states', () => {
  it('says editing is unavailable in the Trash, with no canvas', async () => {
    await renderLibrary({ scenario: 'trash' })
    act(() => {
      const core = coreStore.getState()
      core.setPanels({ inspectorOpen: true, inspectorTab: 'edit' })
      core.selectOnly(1017)
    })
    expect(
      await within(panel()).findByText(
        /This item is in the Trash, so editing is unavailable. Restore it to edit it./,
      ),
    ).toBeTruthy()
    expect(coreStore.getState().overlay).toBeNull()
    expect(within(panel()).queryByText('Replace file')).toBeNull()
  })

  it('waits for an item that is still processing', async () => {
    await showEdit([1029])
    expect(
      await within(panel()).findByText(
        /Editing is unavailable: Still processing/,
      ),
    ).toBeTruthy()
    expect(coreStore.getState().overlay).toBeNull()
  })
})

describe('commands and the session', () => {
  it('runs Regenerate from the palette on the current item, with a progress toast', async () => {
    await showEdit([1003])
    act(() => coreStore.getState().setPanels({ inspectorTab: 'info' }))
    // Restore original stays available until the full item says there is
    // no original to restore (runRestore checks again), so wait for that too.
    await waitFor(() => {
      expect(commandAvailability('editor.regenerate').ok).toBe(true)
      expect(commandAvailability('editor.replace-file')).toEqual({ ok: true })
      expect(commandAvailability('editor.restore-original')).toMatchObject({
        ok: false,
      })
    })
    let ran = false
    act(() => {
      ran = runCommand('editor.regenerate')
    })
    expect(ran).toBe(true)
    expect(spoken).toContain('Regenerating sizes…')
    await waitFor(() => expect(said(/^Thumbnails regenerated/)).toBe(true), {
      timeout: 6000,
    })
  })

  it('drops the session and running work on logout', async () => {
    await showEdit([1003])
    await screen.findByRole('region', { name: /^Editing / })
    act(() => {
      tasksStore.setState({
        tasks: [
          {
            key: 'x',
            kind: 'regenerate',
            ids: [1],
            label: 'x',
            done: null,
            total: null,
          },
        ],
      })
      resetSession()
    })
    expect(editorStore.getState().session).toBeNull()
    expect(tasksStore.getState().tasks).toEqual([])
  })
})
