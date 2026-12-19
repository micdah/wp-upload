import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCurrentCollection } from '../../core/collection/hooks'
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
import { startOver } from './actions'
import { editorClient } from './client'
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

  it('Reset changes is an outlined button, disabled while clean, that drops every edit', async () => {
    const user = userEvent.setup()
    const { canvas } = await openEditor()
    const reset = within(panel()).getByRole('button', {
      name: 'Reset changes',
    }) as HTMLButtonElement
    const dims = within(canvas).getByTestId('editor-dims')
    expect(reset.disabled).toBe(true)

    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    await user.click(
      within(panel()).getByRole('button', { name: 'Flip H (horizontal)' }),
    )
    expect(reset.disabled).toBe(false)
    // A control with an edge, like the panel's other buttons.
    expect(reset.dataset.variant).toBe('default')
    expect(getComputedStyle(reset).borderTopStyle).toBe('solid')

    await user.click(reset)
    expect(dims.textContent).toBe('1572 × 1179')
    expect(reset.disabled).toBe(true)
    expect(saveButton(canvas).disabled).toBe(true)
    // Focus goes to the crop box, not the page.
    const crop = canvas.querySelector('[data-mm-crop]')
    expect(document.activeElement).toBe(crop)

    // By keyboard too.
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    reset.focus()
    await user.keyboard('{Enter}')
    expect(reset.disabled).toBe(true)
    expect(document.activeElement).toBe(crop)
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

  it('commits a nudge when focus leaves the crop box, so the fields are current at once', async () => {
    const user = userEvent.setup()
    await openEditor()
    const x = within(panel()).getByRole('textbox', {
      name: 'X, crop left edge in pixels',
    }) as HTMLInputElement
    expect(x.disabled).toBe(true)
    // Tab well within the nudge's quiet period: nothing waits for it.
    await user.keyboard('{Control>}{Shift>}{ArrowLeft}{/Shift}{/Control}')
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}')
    await user.keyboard('{Tab}')
    const session = editorStore.getState().session
    expect(session?.crop.w).toBeLessThan(1572)
    expect(session?.crop.x).toBeGreaterThan(0)
    expect(session?.history.length).toBe(2)
    expect(x.disabled).toBe(false)
    expect(x.value).toBe(String(Math.round(session?.crop.x ?? 0)))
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
      name: 'W, crop width in pixels',
    })
    await user.clear(width)
    await user.type(width, '500{Escape}')
    expect(editorStore.getState().session?.crop.w).toBe(1572)
    expect((width as HTMLInputElement).value).toBe('1572')
    await user.clear(width)
    await user.type(width, '800{Enter}')
    expect(editorStore.getState().session?.crop.w).toBe(800)
  })

  it('scales the output proportionally from a typed width, applied on blur', async () => {
    const user = userEvent.setup()
    const { canvas } = await openEditor()
    const width = within(panel()).getByRole('textbox', {
      name: 'W, output width in pixels',
    })
    await user.clear(width)
    await user.type(width, '600')
    await user.tab()
    const dims = within(canvas).getByTestId('editor-dims')
    expect(dims.textContent).toBe('1572 × 1179 → 600 × 450')
    expect(
      (
        within(panel()).getByRole('textbox', {
          name: 'H, output height in pixels',
        }) as HTMLInputElement
      ).value,
    ).toBe('450')
    expect(saveButton(canvas).disabled).toBe(false)
  })

  it('moves the crop to a typed X and Y, inside the picture, off while it spans that way, and Esc drops the draft', async () => {
    const user = userEvent.setup()
    await openEditor()
    const field = (name: string) =>
      within(panel()).getByRole('textbox', { name }) as HTMLInputElement
    const x = field('X, crop left edge in pixels')
    const y = field('Y, crop top edge in pixels')
    expect([x.value, y.value]).toEqual(['0', '0'])
    // A crop as big as the picture can't move: both are off, and say why.
    const reason = (input: HTMLInputElement) =>
      document.getElementById(input.getAttribute('aria-describedby') ?? '')
        ?.textContent ?? null
    expect([x.disabled, y.disabled]).toEqual([true, true])
    expect([reason(x), reason(y)]).toEqual(['Full width', 'Full height'])
    await user.clear(field('W, crop width in pixels'))
    await user.type(field('W, crop width in pixels'), '800{Enter}')
    expect([x.disabled, y.disabled]).toEqual([false, true])
    expect([reason(x), reason(y)]).toEqual([null, 'Full height'])
    await user.clear(field('H, crop height in pixels'))
    await user.type(field('H, crop height in pixels'), '600{Enter}')
    expect([x.disabled, y.disabled]).toEqual([false, false])
    await user.clear(x)
    await user.type(x, '100{Enter}')
    await user.clear(y)
    await user.type(y, '5000{Enter}')
    // Clamped so the box stays inside the 1572 × 1179 picture.
    expect(editorStore.getState().session?.crop).toMatchObject({
      x: 100,
      y: 579,
      w: 800,
      h: 600,
    })
    expect([x.value, y.value]).toEqual(['100', '579'])
    await user.clear(x)
    await user.type(x, '0')
    await user.keyboard('{Escape}')
    expect(editorStore.getState().session?.crop.x).toBe(100)
    expect(x.value).toBe('100')
    // Esc leaves the field for the crop box, as from the size fields.
    expect(document.activeElement?.hasAttribute('data-mm-crop')).toBe(true)
    await user.click(x)
    await user.clear(x)
    await user.tab()
    expect(editorStore.getState().session?.crop.x).toBe(100)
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
    // Someone else edits the image before the save.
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

  it('saves over a metadata change made since the session started', async () => {
    const user = userEvent.setup()
    const { canvas, mock } = await openEditor()
    await user.click(
      within(panel()).getByRole('button', { name: 'Rotate right' }),
    )
    // A title save moves `modifiedAt` but leaves the image alone.
    mock.library.patchItem(ID, { title: 'Renamed while editing' })
    await user.click(saveButton(canvas))
    await waitFor(() => expect(coreStore.getState().overlay).toBeNull(), {
      timeout: 10_000,
    })
    expect(within(canvas).queryByText('The image changed elsewhere')).toBeNull()
    expect(said(/^Saved — \d+ sizes regenerated/)).toBe(true)
    expect(mock.library.item(ID)?.width).toBe(1179)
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

describe('turns and flips move the picture and the crop as one', () => {
  type Box = { x: number; y: number; w: number; h: number }

  function box(element: Element): Box {
    const rect = element.getBoundingClientRect()
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height }
  }

  function parts(canvas: HTMLElement) {
    const crop = within(canvas).getByRole('group', { name: /^Crop area/ })
    const frame = crop.parentElement as HTMLElement
    const image = frame.querySelector('img') as HTMLImageElement
    const hole = image.nextElementSibling?.firstElementChild as HTMLElement
    return { frame, image, hole, crop }
  }

  function boxes(canvas: HTMLElement) {
    const { image, hole, crop } = parts(canvas)
    return { image: box(image), hole: box(hole), crop: box(crop) }
  }

  function expectSameBoxes(
    actual: Record<string, Box>,
    expected: Record<string, Box>,
  ) {
    for (const [name, value] of Object.entries(expected)) {
      for (const key of ['x', 'y', 'w', 'h'] as const) {
        expect(
          Math.abs((actual[name]?.[key] ?? Number.NaN) - value[key]),
          `${name}.${key}`,
        ).toBeLessThan(1)
      }
    }
  }

  async function settle(canvas: HTMLElement) {
    await Promise.all(
      canvas
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  }

  async function openReady() {
    const { canvas } = await openEditor()
    await waitFor(() => expect(canvas.hasAttribute('data-ready')).toBe(true))
    return canvas
  }

  /**
   * Clicks a button within one task, so the animation it starts is read
   * before any frame runs it: an awaited click lets frames pass, and a busy
   * machine could finish the whole turn before the check.
   */
  function press(scope: HTMLElement, name: string): void {
    const button = within(scope).getByRole('button', { name })
    act(() => button.click())
  }

  async function pickRatio(canvas: HTMLElement, label: string) {
    await userEvent.click(within(panel()).getByRole('button', { name: label }))
    await settle(canvas)
  }

  /**
   * Runs a turn or flip and checks the animation: only the frame moves, it
   * starts exactly where the picture and crop were, and ends on the new
   * layout with nothing else left to animate.
   */
  async function expectMovesAsOne(canvas: HTMLElement, button: string) {
    await settle(canvas)
    const before = boxes(canvas)
    press(panel(), button)
    const { frame, image, hole, crop } = parts(canvas)
    const animation = frame
      .getAnimations()
      .find((candidate) => candidate.id === 'mm-editor-reorient')
    expect(animation, 'the frame animates').toBeDefined()
    if (!animation) return
    expect(canvas.hasAttribute('data-reorienting')).toBe(true)
    for (const part of [image, hole, crop]) {
      expect(part.getAnimations(), 'no transition of its own').toEqual([])
    }
    animation.pause()
    animation.currentTime = 0
    expectSameBoxes(boxes(canvas), before)
    // Halfway, the hole still sits on the same part of the picture: both
    // are inside the one frame transform.
    animation.currentTime = Number(animation.effect?.getTiming().duration) / 2
    const { image: halfImage, hole: halfHole } = boxes(canvas)
    expect(halfHole.x).toBeGreaterThanOrEqual(halfImage.x - 1)
    expect(halfHole.y).toBeGreaterThanOrEqual(halfImage.y - 1)
    expect(halfHole.x + halfHole.w).toBeLessThanOrEqual(
      halfImage.x + halfImage.w + 1,
    )
    animation.finish()
    await waitFor(() =>
      expect(canvas.hasAttribute('data-reorienting')).toBe(false),
    )
    expect(getComputedStyle(frame).transform).toBe('none')
    return boxes(canvas)
  }

  it('crop, then turn either way', async () => {
    const canvas = await openReady()
    await pickRatio(canvas, '1:1')
    const after = await expectMovesAsOne(canvas, 'Rotate right')
    expect(Math.abs((after?.hole.w ?? 0) - (after?.hole.h ?? 1))).toBeLessThan(
      1,
    )
    await expectMovesAsOne(canvas, 'Rotate left')
  })

  it('turn, then crop, then turn', async () => {
    const canvas = await openReady()
    await expectMovesAsOne(canvas, 'Rotate right')
    await pickRatio(canvas, '1:1')
    await expectMovesAsOne(canvas, 'Rotate left')
  })

  describe('a change during an animation carries on, the same way round', () => {
    function reorientation(canvas: HTMLElement): Animation {
      const animation = parts(canvas)
        .frame.getAnimations()
        .find((candidate) => candidate.id === 'mm-editor-reorient')
      if (!animation) throw new Error('No reorientation running')
      return animation
    }

    /** The running animation, paused `fraction` of the way through. */
    function pauseAt(canvas: HTMLElement, fraction: number): Animation {
      const animation = reorientation(canvas)
      animation.pause()
      animation.currentTime =
        Number(animation.effect?.getTiming().duration) * fraction
      return animation
    }

    /** The first keyframe's angle and scale (`rotate(…deg) scale(…, …)`). */
    function startOf(animation: Animation) {
      const effect = animation.effect as KeyframeEffect
      const transform = String(effect.getKeyframes()[0]?.transform)
      const match =
        /^rotate\((-?[\d.e-]+)deg\) scale\((-?[\d.e-]+), (-?[\d.e-]+)\)$/.exec(
          transform,
        )
      if (!match) throw new Error(`Unexpected keyframe ${transform}`)
      return {
        angle: Number(match[1]),
        sx: Number(match[2]),
        sy: Number(match[3]),
        transform,
      }
    }

    /** Clicks `button` with the running animation paused at `fraction`;
     * the new one starts exactly where the picture and crop were. */
    function clickDuring(
      canvas: HTMLElement,
      fraction: number,
      button: string,
      scope: HTMLElement = panel(),
    ) {
      pauseAt(canvas, fraction)
      const was = boxes(canvas)
      press(scope, button)
      const start = startOf(pauseAt(canvas, 0))
      expectSameBoxes(boxes(canvas), was)
      reorientation(canvas).play()
      return start
    }

    it('three quick rights keep turning clockwise', async () => {
      const canvas = await openReady()
      await pickRatio(canvas, '1:1')
      press(panel(), 'Rotate right')
      expect(startOf(reorientation(canvas)).angle).toBe(-90)
      const second = clickDuring(canvas, 0.1, 'Rotate right')
      expect(second.angle).toBeLessThan(-90)
      const third = clickDuring(canvas, 0.05, 'Rotate right')
      // More than half a turn to go, still clockwise (to 0deg).
      expect(third.angle).toBeLessThan(-180)
      await settle(canvas)
      await waitFor(() =>
        expect(canvas.hasAttribute('data-reorienting')).toBe(false),
      )
      expect(editorStore.getState().session?.turns).toBe(270)
    })

    it('right, then left turns back', async () => {
      const canvas = await openReady()
      press(panel(), 'Rotate right')
      const start = clickDuring(canvas, 0.5, 'Rotate left')
      expect(start.angle).toBeGreaterThan(0)
      expect(start.angle).toBeLessThan(90)
    })

    it('a flip mid-turn squashes while it turns on, without a spin', async () => {
      const canvas = await openReady()
      press(panel(), 'Rotate right')
      const start = clickDuring(canvas, 0.5, 'Flip H (horizontal)')
      expect(start.angle).toBeLessThan(0)
      expect(start.angle).toBeGreaterThan(-90)
      expect(start.sx).toBeLessThan(0)
      expect(start.sy).toBeGreaterThan(0)
    })

    it('Undo mid-turn goes back the way it came', async () => {
      const canvas = await openReady()
      press(panel(), 'Rotate right')
      const start = clickDuring(canvas, 0.5, 'Undo', canvas)
      expect(start.angle).toBeGreaterThan(0)
      expect(editorStore.getState().session?.turns).toBe(0)
    })

    it('Start over shows the new session without a turn', async () => {
      const canvas = await openReady()
      await userEvent.click(
        within(panel()).getByRole('button', { name: 'Rotate right' }),
      )
      await settle(canvas)
      // A new session on the same image (Start over, or the panel following
      // another item) begins upright: nothing to animate from.
      const token = editorStore.getState().token
      const client = editorClient()
      if (!client) throw new Error('No editor client')
      await act(() => startOver(client))
      expect(editorStore.getState().token).not.toBe(token)
      await waitFor(() => expect(editorStore.getState().session?.turns).toBe(0))
      expect(
        parts(canvas)
          .frame.getAnimations()
          .filter((animation) => animation.id === 'mm-editor-reorient'),
      ).toEqual([])
    })
  })

  it('flips, cropped and turned', async () => {
    const canvas = await openReady()
    await pickRatio(canvas, '1:1')
    await expectMovesAsOne(canvas, 'Flip H (horizontal)')
    await expectMovesAsOne(canvas, 'Rotate right')
    await expectMovesAsOne(canvas, 'Flip V (vertical)')
    await expectMovesAsOne(canvas, 'Rotate left')
  })

  it('fades instead under reduced motion, already on the new layout', async () => {
    const matchMedia = window.matchMedia.bind(window)
    const spy = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation((query: string) =>
        query.includes('prefers-reduced-motion')
          ? ({ ...matchMedia(query), matches: true } as MediaQueryList)
          : matchMedia(query),
      )
    try {
      const canvas = await openReady()
      await pickRatio(canvas, '1:1')
      press(panel(), 'Rotate right')
      const { frame, image, hole, crop } = parts(canvas)
      const effect = frame.getAnimations()[0]?.effect as
        | KeyframeEffect
        | undefined
      const keyframes = effect?.getKeyframes() ?? []
      expect(keyframes.map((frame) => frame.transform)).toEqual([
        undefined,
        undefined,
      ])
      expect(keyframes[0]?.opacity).toBe('0.4')
      for (const part of [image, hole, crop]) {
        expect(part.getAnimations()).toEqual([])
      }
      expect(getComputedStyle(frame).transform).toBe('none')
      await settle(canvas)
    } finally {
      spy.mockRestore()
    }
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

  it('offers the first image of several, not the first item', async () => {
    const user = userEvent.setup()
    const { mock } = await renderLibrary()
    // Collection order (newest first), which the panel's targets follow.
    const order = getCurrentCollection()?.ids ?? []
    const kindOf = (id: number) => mock.library.item(id)?.kind
    const video = order.find((id) => kindOf(id) === 'video') as number
    const image = order
      .slice(order.indexOf(video))
      .find((id) => kindOf(id) === 'image') as number
    act(() => {
      const core = coreStore.getState()
      core.setPanels({ inspectorOpen: true, inspectorTab: 'edit' })
      core.setSelection([video, image])
    })
    await user.click(
      await within(
        await screen.findByTestId('inspector-panel', {}, { timeout: 5000 }),
      ).findByRole('button', {
        name: `Edit “${mock.library.item(image)?.title}”`,
      }),
    )
    expect([...coreStore.getState().selection]).toEqual([image])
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
