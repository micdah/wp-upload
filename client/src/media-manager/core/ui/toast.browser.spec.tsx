import { Notifications, notifications } from '@mantine/notifications'
import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent as realUser } from 'vitest/browser'
import { renderWithProviders } from '../../test/renderWithProviders'
import { blocksSelectionAt } from './noSelect'
import { canUndo, toast, undoLast } from './toast'

// Against Mantine's real notifications store and <Notifications/>: Mantine
// 9.8's show() ignores an id that is already shown, so replacing a toast
// must go through update().

afterEach(() => {
  act(() => {
    notifications.clean()
  })
})

describe('toast() with Mantine', () => {
  it('replaces a shown toast that reuses its id (progress updates)', async () => {
    renderWithProviders(<Notifications />)
    act(() => {
      toast({ id: 'progress', message: 'Moving 1 of 3', autoClose: false })
    })
    expect(await screen.findByText('Moving 1 of 3')).toBeTruthy()
    act(() => {
      toast({ id: 'progress', message: 'Moving 2 of 3', autoClose: false })
    })
    expect(await screen.findByText('Moving 2 of 3')).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText('Moving 1 of 3')).toBeNull()
    })
  })

  it('names the close button (axe button-name)', async () => {
    renderWithProviders(<Notifications />)
    act(() => {
      toast({ message: 'Saved', autoClose: false })
    })
    expect(await screen.findByText('Saved')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  it('keeps selections off its buttons, not off its message', async () => {
    renderWithProviders(<Notifications />)
    act(() => {
      toast({
        message: 'Moved to Holidays',
        undo: { run: () => {} },
        action: { label: 'Show', run: () => {} },
        autoClose: false,
      })
    })
    const message = await screen.findByText('Moved to Holidays')
    expect(
      blocksSelectionAt(screen.getByRole('button', { name: 'Undo' })),
    ).toBe(true)
    expect(
      blocksSelectionAt(screen.getByRole('button', { name: 'Show' })),
    ).toBe(true)
    expect(blocksSelectionAt(message)).toBe(false)
    // The registry outlives the test: take the Undo back out.
    await act(async () => {
      await undoLast()
    })
  })

  it('replaces an undo toast, and its Undo runs the new change', async () => {
    renderWithProviders(<Notifications />)
    const undone: string[] = []
    act(() => {
      toast({
        id: 'meta',
        message: 'Alt text saved',
        undo: { run: () => undone.push('first') },
      })
    })
    expect(await screen.findByText('Alt text saved')).toBeTruthy()
    act(() => {
      toast({
        id: 'meta',
        message: 'Title saved',
        undo: { run: () => undone.push('second') },
      })
    })
    expect(await screen.findByText('Title saved')).toBeTruthy()
    expect(screen.queryByText('Alt text saved')).toBeNull()
    await act(async () => {
      await undoLast()
    })
    expect(undone).toEqual(['second'])
    expect(canUndo()).toBe(false)
  })

  it('replacing an undo toast with a plain one drops its Undo', async () => {
    renderWithProviders(<Notifications />)
    act(() => {
      toast({ id: 'job', message: 'Moved', undo: { run: () => {} } })
    })
    expect(await screen.findByText('Moved')).toBeTruthy()
    expect(canUndo()).toBe(true)
    act(() => {
      toast({ id: 'job', message: 'Move finished elsewhere' })
    })
    expect(await screen.findByText('Move finished elsewhere')).toBeTruthy()
    expect(canUndo()).toBe(false)
  })
})

describe('the timer of a toast', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const AUTO_CLOSE_MS = 1000
  const PAST_AUTO_CLOSE_MS = 1300

  // With the real mouse away from it: a toast under the mouse is hovered.
  // Its timer starts on fake timeouts, so it is advanced past its time
  // instead of waited for (vi.waitFor keeps real timers).
  async function showUndoToast(): Promise<HTMLElement> {
    renderWithProviders(
      <>
        <p>Elsewhere</p>
        <Notifications />
      </>,
    )
    const shown = {
      id: 'timed',
      message: 'Moved to Holidays',
      undo: { run: () => {} },
    }
    act(() => {
      toast({ ...shown, autoClose: false })
    })
    const message = await screen.findByText('Moved to Holidays')
    await realUser.hover(screen.getByText('Elsewhere'))
    expect(message.matches(':hover')).toBe(false)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => {
      toast({ ...shown, autoClose: AUTO_CLOSE_MS })
    })
    return message
  }

  /** Past the auto-close time, and the close transition after it. */
  async function advance(ms: number): Promise<void> {
    act(() => vi.advanceTimersByTime(ms))
    await act(async () => {})
  }

  async function expectClosed(message: HTMLElement): Promise<void> {
    await advance(PAST_AUTO_CLOSE_MS)
    // Its exit transition, which also runs on timeouts.
    await advance(PAST_AUTO_CLOSE_MS)
    await vi.waitFor(() => expect(message.isConnected).toBe(false))
  }

  it('pauses while it has focus, and runs again once focus leaves', async () => {
    const message = await showUndoToast()
    act(() => screen.getByRole('button', { name: 'Undo' }).focus())
    await advance(PAST_AUTO_CLOSE_MS)
    expect(message.isConnected).toBe(true)
    act(() => (document.activeElement as HTMLElement).blur())
    await expectClosed(message)
  })

  it('pauses while it is hovered', async () => {
    const message = await showUndoToast()
    await realUser.hover(message)
    await advance(PAST_AUTO_CLOSE_MS)
    expect(message.isConnected).toBe(true)
    await realUser.hover(screen.getByText('Elsewhere'))
    await expectClosed(message)
  })

  it('closes on its own when nothing holds it', async () => {
    const message = await showUndoToast()
    await advance(PAST_AUTO_CLOSE_MS / 2)
    expect(message.isConnected).toBe(true)
    await expectClosed(message)
  })
})
