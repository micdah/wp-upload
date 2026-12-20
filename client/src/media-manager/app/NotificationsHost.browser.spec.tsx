import { Button, Menu, Modal } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { act, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { toast } from '../core/ui/toast'
import { renderWithProviders } from '../test/renderWithProviders'
import { finishAnimations } from '../test/settle'
import NotificationsHost from './NotificationsHost'

// The stacking order the layer tokens set (theme/tokens.ts): open menus and popovers above
// toasts, toasts above dialogs. Checked by what the browser hit-tests at a point, as a click or
// tap would.

afterEach(() => {
  act(() => {
    notifications.clean()
  })
})

async function showToast(): Promise<DOMRect> {
  act(() => {
    toast({
      message: 'Moved 1 item back',
      undo: { run: () => {} },
      autoClose: false,
    })
  })
  const message = await screen.findByText('Moved 1 item back')
  // Measured where it rests, not part-way through sliding in.
  await finishAnimations()
  const notification =
    message.closest('.mantine-Notifications-notification') ?? message
  return notification.getBoundingClientRect()
}

function centre(rect: DOMRect): { x: number; y: number } {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function hitAt(point: { x: number; y: number }): Element | null {
  return document.elementFromPoint(point.x, point.y)
}

describe('the toasts’ layer', () => {
  it('puts an open menu above a toast it overlaps', async () => {
    const { rerender } = renderWithProviders(<NotificationsHost />)
    const toastRect = await showToast()
    const at = centre(toastRect)

    rerender(
      <>
        <NotificationsHost />
        <Menu opened position='bottom-start' offset={0}>
          <Menu.Target>
            <Button style={{ position: 'fixed', left: at.x, top: at.y - 44 }}>
              Delete
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item>Remove from “Holidays”</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </>,
    )
    const item = await screen.findByRole('menuitem', {
      name: 'Remove from “Holidays”',
    })
    await finishAnimations()
    const point = centre(item.getBoundingClientRect())

    expect(point.y, 'the menu item overlaps the toast').toBeGreaterThan(
      toastRect.top,
    )
    expect(point.y, 'the menu item overlaps the toast').toBeLessThan(
      toastRect.bottom,
    )
    expect(item.contains(hitAt(point))).toBe(true)
  })

  it('puts the app’s own popovers (--z-popover) above a toast', async () => {
    const { rerender } = renderWithProviders(<NotificationsHost />)
    const toastRect = await showToast()

    rerender(
      <>
        <NotificationsHost />
        <div
          data-testid='popover'
          style={{
            position: 'fixed',
            zIndex: 'var(--z-popover)',
            left: toastRect.left,
            top: toastRect.top,
            width: toastRect.width,
            height: toastRect.height,
          }}
        />
      </>,
    )

    expect(hitAt(centre(toastRect))).toBe(screen.getByTestId('popover'))
  })

  it('keeps a toast above an open dialog', async () => {
    const { rerender } = renderWithProviders(<NotificationsHost />)
    rerender(
      <>
        <NotificationsHost />
        <Modal opened onClose={() => {}} title='Delete permanently?' fullScreen>
          Deleting can’t be undone.
        </Modal>
      </>,
    )
    await screen.findByRole('dialog')
    await finishAnimations()
    const toastRect = await showToast()

    const hit = hitAt(centre(toastRect))
    expect(hit?.closest('[role="dialog"]')).toBeNull()
    expect(
      screen
        .getByText('Moved 1 item back')
        .closest('.mantine-Notifications-root'),
    ).not.toBeNull()
    expect(hit?.closest('.mantine-Notifications-root')).not.toBeNull()
  })
})
