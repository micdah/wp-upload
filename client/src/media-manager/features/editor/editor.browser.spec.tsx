import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coreStore, isInspectorOpen } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { answerPendingConfirm, pendingConfirm } from '../../core/ui/confirm'
import { undoLast } from '../../core/ui/toast'
import {
  clearEditorFaults,
  failNextImageJob,
} from '../../mocks/handlers/editor'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { editorStore } from './store'

// The editor against the fake library (jobs settle at once; polling is the
// real 1.5 s): the canvas opens with the Edit tab on one editable image,
// edits save as a job with Undo, unsaved edits ask before leaving, and the
// error states. Image 1003 is a 1572 × 1179 JPEG.

failOnReactWarnings()

const ID = 1003

let spoken: string[] = []
let stopListening: () => void = () => {}

beforeEach(() => {
  spoken = []
  stopListening = subscribeAnnouncements((message) => spoken.push(message))
})

afterEach(() => {
  stopListening()
  clearEditorFaults()
  cleanupLibrary()
})

async function openEditor(id = ID) {
  const rendered = await renderLibrary()
  act(() => {
    const core = coreStore.getState()
    core.setPanels({ inspectorOpen: true, inspectorTab: 'info' })
    core.selectOnly(id)
  })
  act(() => coreStore.getState().selectInspectorTab('edit'))
  const canvas = await screen.findByRole('region', { name: /^Editing / })
  await waitFor(() =>
    expect(document.activeElement?.hasAttribute('data-mm-crop')).toBe(true),
  )
  return { ...rendered, canvas }
}

function panel(): HTMLElement {
  return screen.getByTestId('inspector-panel')
}

function saveButton(canvas: HTMLElement): HTMLButtonElement {
  return within(canvas).getByRole('button', { name: 'Save' })
}

function said(text: string | RegExp): boolean {
  return spoken.some((message) =>
    typeof text === 'string' ? message.includes(text) : text.test(message),
  )
}

describe('the canvas', () => {
  it('opens on one editable image, saves a rotation as a job, and Undo reverts it', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    expect(coreStore.getState().overlay).toBe('editor')
    expect(saveButton(canvas).disabled).toBe(true)
    const dims = within(canvas).getByTestId('editor-dims')
    expect(dims.textContent).toBe('1572 × 1179')

    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    expect(saveButton(canvas).disabled).toBe(false)
    expect(dims.textContent).toBe('1572 × 1179 → 1179 × 1572')
    // The rail's dot and the header say so.
    expect(within(panel()).getByText('Unsaved changes')).toBeTruthy()

    await user.click(saveButton(canvas))
    expect(await within(canvas).findByText('Saving edits…')).toBeTruthy()
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull(), {
      timeout: 5000,
    })
    // Back to the tab that was open before, with the new size.
    expect(coreStore.getState().panels.inspectorTab).toBe('info')
    expect(said(/^Saved — \d+ sizes regenerated/)).toBe(true)
    expect(mock.library.item(ID)?.width).toBe(1179)

    await act(async () => {
      await undoLast()
    })
    await waitFor(() => expect(said('Edit undone')).toBe(true), {
      timeout: 5000,
    })
    expect(mock.library.item(ID)?.width).toBe(1572)
  })

  it('crops with the keys on the crop box and records the nudges once', async () => {
    const user = userEvent.setup()
    const { canvas } = await openEditor()
    const crop = document.activeElement as HTMLElement
    // Mod+arrows resize from the bottom-right, arrows move (Shift ×10).
    await user.keyboard(
      '{Control>}{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}{/Control}',
    )
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}')
    await waitFor(() =>
      expect(editorStore.getState().session?.history.length).toBe(2),
    )
    const session = editorStore.getState().session
    expect(session?.crop.x).toBeGreaterThan(0)
    expect(session?.crop.w).toBeLessThan(1572)
    expect(saveButton(canvas).disabled).toBe(false)
    // Mod+Z undoes locally (not core's toast undo), Mod+Shift+Z redoes.
    await user.keyboard('{Control>}z{/Control}')
    expect(editorStore.getState().session?.crop).toEqual({
      x: 0,
      y: 0,
      w: 1572,
      h: 1179,
    })
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    expect(editorStore.getState().session?.crop.x).toBeGreaterThan(0)
    expect(crop.getAttribute('aria-label')).toMatch(/^Crop area, \d+ × \d+/)
  })

  it('drags a corner handle and the box with the pointer, then Enter saves', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    const crop = within(canvas).getByRole('group', { name: /^Crop area/ })
    const handle = crop.querySelector('[data-handle="se"]') as HTMLElement
    const start = handle.getBoundingClientRect()
    const x = start.left + start.width / 2
    const y = start.top + start.height / 2
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: handle,
        coords: { clientX: x, clientY: y },
      },
      { coords: { clientX: x - 120, clientY: y - 60 } },
      { coords: { clientX: x - 200, clientY: y - 100 } },
      { keys: '[/MouseLeft]', coords: { clientX: x - 200, clientY: y - 100 } },
    ])
    await waitFor(() =>
      expect(editorStore.getState().session?.history.length).toBe(2),
    )
    const after = editorStore.getState().session?.crop
    expect(after?.x).toBe(0)
    expect(after?.w).toBeLessThan(1572)
    expect(after?.h).toBeLessThan(1179)
    expect(said(/^Crop \d+ by \d+$/)).toBe(true)

    const box = crop.getBoundingClientRect()
    const cx = box.left + box.width / 2
    const cy = box.top + box.height / 2
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: crop,
        coords: { clientX: cx, clientY: cy },
      },
      { coords: { clientX: cx + 40, clientY: cy + 20 } },
      { keys: '[/MouseLeft]', coords: { clientX: cx + 40, clientY: cy + 20 } },
    ])
    await waitFor(() =>
      expect(editorStore.getState().session?.crop.x).toBeGreaterThan(0),
    )
    expect(document.activeElement).toBe(crop)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull(), {
      timeout: 5000,
    })
    expect(mock.library.item(ID)?.width).toBeLessThan(1572)
  })

  it('applies a typed crop size on Enter, and Esc drops the draft', async () => {
    const user = userEvent.setup()
    await openEditor()
    const width = within(panel()).getByRole('textbox', {
      name: 'Crop width in pixels',
    })
    await user.clear(width)
    await user.type(width, '500{Escape}')
    expect(editorStore.getState().session?.crop.w).toBe(1572)
    expect((width as HTMLInputElement).value).toBe('1572')
    await user.clear(width)
    await user.type(width, '800{Enter}')
    expect(editorStore.getState().session?.crop.w).toBe(800)
  })

  it('asks before another rail tab takes over', async () => {
    const user = userEvent.setup()
    await openEditor()
    await user.click(
      within(panel()).getByRole('button', { name: 'Flip V (vertical)' }),
    )
    await user.click(screen.getByRole('button', { name: /^Usage/ }))
    await waitFor(() => expect(pendingConfirm()).not.toBeNull())
    act(() => answerPendingConfirm(true))
    await waitFor(() =>
      expect(coreStore.getState().panels.inspectorTab).toBe('usage'),
    )
    expect(coreStore.getState().overlay).toBeNull()
  })

  it('swallows keys that would act on hidden items, and lets F through', async () => {
    const user = userEvent.setup()
    await openEditor()
    const before = coreStore.getState().selection
    const panels = coreStore.getState().panels
    // From a control in the panel (not the crop box).
    within(panel()).getByRole('button', { name: 'Rotate left' }).focus()
    await user.keyboard('x')
    await user.keyboard('{ArrowRight}')
    await user.keyboard('{Control>}a{/Control}')
    expect(coreStore.getState().selection).toEqual(before)
    await user.keyboard('f')
    expect(coreStore.getState().panels.foldersOpen).toBe(!panels.foldersOpen)
  })

  it('asks before discarding edits on Esc, another tab or I, and closes an unchanged session silently', async () => {
    const user = userEvent.setup()
    const { canvas } = await openEditor()
    await user.click(
      within(panel()).getByRole('button', { name: 'Flip H (horizontal)' }),
    )
    expect(saveButton(canvas).disabled).toBe(false)

    // Esc on the crop box: ask, keep editing.
    within(canvas)
      .getByRole('group', { name: /^Crop area/ })
      .focus()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(pendingConfirm()?.title).toBe('Discard your edits?'),
    )
    act(() => answerPendingConfirm(false))
    expect(coreStore.getState().overlay).toBe('editor')

    // I collapses the inspector: ask, discard.
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate left' }),
    )
    await user.keyboard('i')
    await waitFor(() => expect(pendingConfirm()).not.toBeNull())
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull())
    expect(isInspectorOpen(coreStore.getState())).toBe(false)

    // Unchanged: Cancel closes without asking.
    act(() => coreStore.getState().selectInspectorTab('edit'))
    const again = await screen.findByRole('region', { name: /^Editing / })
    await user.click(within(again).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull())
    expect(pendingConfirm()).toBeNull()
    expect(coreStore.getState().panels.inspectorTab).toBe('info')
  })

  it('says when the image changed elsewhere and starts over', async () => {
    const user = userEvent.setup()
    const { canvas } = await openEditor()
    failNextImageJob('stale', 'edit')
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    await user.click(saveButton(canvas))
    expect(
      await within(canvas).findByText(
        'The image changed elsewhere',
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy()
    await user.click(within(canvas).getByRole('button', { name: 'Start over' }))
    await waitFor(() =>
      expect(editorStore.getState().session?.history.length).toBe(1),
    )
    expect(saveButton(canvas).disabled).toBe(true)
  })

  it('keeps the edits after a failed save, with Retry', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    failNextImageJob('error', 'edit')
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    await user.click(saveButton(canvas))
    expect(
      await within(canvas).findByText(
        'Couldn’t save your edits',
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy()
    expect(within(canvas).getByText(/WordPress didn’t respond/)).toBeTruthy()
    expect(editorStore.getState().session?.turns).toBe(90)
    await user.click(within(canvas).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull(), {
      timeout: 5000,
    })
    expect(mock.library.item(ID)?.width).toBe(1179)
  })

  it('refetches and never retries when the job says it was applied', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    failNextImageJob('applied', 'edit')
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    await user.click(saveButton(canvas))
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull(), {
      timeout: 5000,
    })
    expect(said(/saved, but WordPress didn’t send the image back/)).toBe(true)
    expect(mock.library.item(ID)?.width).toBe(1179)
  })

  it('offers Start over when the server lost the job and the image is unchanged', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    failNextImageJob('lost', 'edit')
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    await user.click(saveButton(canvas))
    expect(
      await within(canvas).findByText(
        'Lost track of your save',
        {},
        { timeout: 5000 },
      ),
    ).toBeTruthy()
    expect(within(canvas).getByText(/the image is unchanged/)).toBeTruthy()
    expect(
      within(canvas).getByRole('button', { name: 'Start over' }),
    ).toBeTruthy()
    expect(coreStore.getState().overlay).toBe('editor')
    expect(mock.library.item(ID)?.width).toBe(1572)
  })

  it('shows a save the server lost track of as saved when the image changed, with Undo', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    failNextImageJob('lost-applied', 'edit')
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    await user.click(saveButton(canvas))
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull(), {
      timeout: 5000,
    })
    expect(said(/^Saved\. Undo available\.$/)).toBe(true)
    expect(said('Lost track of your save')).toBe(false)
    expect(mock.library.item(ID)?.width).toBe(1179)

    await act(async () => {
      await undoLast()
    })
    await waitFor(() => expect(said('Edit undone')).toBe(true), {
      timeout: 5000,
    })
    expect(mock.library.item(ID)?.width).toBe(1572)
  })

  it('warns before the first change to a GIF, once per session', async () => {
    const user = userEvent.setup()
    const rendered = await renderLibrary()
    const item = rendered.mock.library.item(ID)
    if (!item) throw new Error('no item')
    item.mime = 'image/gif'
    act(() => {
      coreStore
        .getState()
        .setPanels({ inspectorOpen: true, inspectorTab: 'info' })
      coreStore.getState().selectOnly(ID)
    })
    act(() => coreStore.getState().selectInspectorTab('edit'))
    await screen.findByRole('region', { name: /^Editing / })
    const rotate = await within(panel()).findByRole('button', {
      name: 'Rotate right',
    })
    await user.click(rotate)
    await waitFor(() =>
      expect(String(pendingConfirm()?.body)).toContain(
        'Editing a GIF keeps only its first frame if it’s animated.',
      ),
    )
    act(() => answerPendingConfirm(true))
    await waitFor(() => expect(editorStore.getState().session?.turns).toBe(90))
    await user.click(rotate)
    expect(pendingConfirm()).toBeNull()
    expect(editorStore.getState().session?.turns).toBe(180)
  })
})

describe('other states', () => {
  it('says what editing covers for several items, an SVG and a PDF', async () => {
    await renderLibrary()
    act(() => {
      const core = coreStore.getState()
      core.setPanels({ inspectorOpen: true, inspectorTab: 'edit' })
      core.setSelection([1000, 1001])
    })
    expect(
      await within(panel()).findByRole('button', {
        name: /^Regenerate thumbnails \(2\)/,
      }),
    ).toBeTruthy()
    expect(
      await within(panel()).findByText(
        'Crop, rotate and flip work on one image at a time.',
      ),
    ).toBeTruthy()

    act(() => coreStore.getState().selectOnly(1091))
    expect(
      await within(panel()).findByText(/SVG is a vector format/),
    ).toBeTruthy()
    expect(within(panel()).getByText('Replace file')).toBeTruthy()
    expect(coreStore.getState().overlay).toBeNull()

    act(() => coreStore.getState().selectOnly(1088))
    expect(
      await within(panel()).findByRole('button', {
        name: 'Regenerate preview',
      }),
    ).toBeTruthy()
  })

  it('locks an Author out of others’ media, naming the uploader', async () => {
    await renderLibrary({ scenario: 'author' })
    act(() => {
      const core = coreStore.getState()
      core.setPanels({ inspectorOpen: true, inspectorTab: 'edit' })
      core.selectOnly(1085)
    })
    const lock = await within(panel()).findByTestId('lock-notice')
    expect(lock.textContent).toContain('Anna Berg')
    expect(coreStore.getState().overlay).toBeNull()
  })
})
