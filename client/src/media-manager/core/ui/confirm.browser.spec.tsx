import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/renderWithProviders'
import {
  answerPendingConfirm,
  ConfirmHost,
  confirm,
  pendingConfirm,
} from './confirm'
import { blocksSelectionAt } from './noSelect'

// The dialog is a lazy chunk (the initial chunk has a size budget): <ConfirmHost/>
// still shows it, and its buttons answer.

afterEach(() => {
  while (pendingConfirm()) {
    act(() => answerPendingConfirm(false))
  }
})

describe('<ConfirmHost/>', () => {
  it('shows the lazy dialog and resolves with the button pressed', async () => {
    renderWithProviders(<ConfirmHost />)
    let answer: Promise<boolean> = Promise.resolve(false)
    act(() => {
      answer = confirm({
        title: 'Delete 3 items?',
        body: 'They go to the Trash.',
        confirmLabel: 'Delete',
        tone: 'danger',
      })
    })
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete 3 items?',
    })
    expect(dialog.textContent).toContain('They go to the Trash.')
    // The buttons are chrome; the text can still be selected and copied.
    expect(
      blocksSelectionAt(screen.getByRole('button', { name: 'Delete' })),
    ).toBe(true)
    expect(blocksSelectionAt(screen.getByText('They go to the Trash.'))).toBe(
      false,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await expect(answer).resolves.toBe(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
