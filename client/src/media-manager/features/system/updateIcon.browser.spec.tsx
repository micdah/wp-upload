import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { getCurrentCollection } from '../../core/collection/hooks'
import { coreStore } from '../../core/state'
import { setToastBackendForTesting } from '../../core/ui/toast'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'

// The toolbar's plugin update icon and its popover, and the phone's
// More menu entry with the same content as a dialog.

failOnReactWarnings()
afterEach(async () => {
  setToastBackendForTesting(null)
  cleanupLibrary()
  await page.viewport(1280, 800)
})

const LABEL = 'Plugin update available'

function updateButton(): HTMLElement | null {
  return screen.queryByRole('button', { name: LABEL })
}

/** The update's content, as both the popover and the dialog show it. */
function expectUpdateContent(dialog: HTMLElement): void {
  expect(dialog.textContent).toContain(
    'Companion plugin 1.0.1 is available. This site has 1.0.0.',
  )
  expect(
    within(dialog)
      .getByRole('link', { name: 'Download plugin 1.0.1' })
      .getAttribute('href'),
  ).toBe('api/library/plugin/download')
  expect(dialog.textContent).toContain('Replace current with uploaded')
  within(dialog).getByRole('heading', { name: 'What’s new' })
  expect(dialog.textContent).toContain(
    'Faster Uncategorized counts on large libraries.',
  )
}

describe('the plugin update icon', () => {
  it('isn’t there without an update', async () => {
    await renderLibrary()
    expect(updateButton()).toBeNull()
  })

  it('opens the update in a popover; Esc and Close hand focus back', async () => {
    const user = userEvent.setup()
    await renderLibrary({ scenario: 'plugin-update-available' })
    const button = await screen.findByRole('button', { name: LABEL })
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    // The banner stays; the icon can't be dismissed. The banner is
    // lazy and the icon isn't, so it can come later.
    await screen.findByRole('region', { name: 'Plugin update' })

    await user.hover(button)
    expect((await screen.findByRole('tooltip')).textContent).toBe(LABEL)

    await user.click(button)
    const popover = await screen.findByRole('dialog', { name: LABEL })
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expectUpdateContent(popover)
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(popover).getByRole('button', { name: 'Close' }),
      ),
    )

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(button)

    // By keyboard: Enter opens it, its Close button closes it.
    await user.keyboard('{Enter}')
    const again = await screen.findByRole('dialog', { name: LABEL })
    await user.click(within(again).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(button)
  })

  it('sits after the theme toggle and outlives the dismissed banner', async () => {
    const user = userEvent.setup()
    await renderLibrary({ scenario: 'plugin-update-available' })
    const button = await screen.findByRole('button', { name: LABEL })
    expect(button.previousElementSibling?.getAttribute('aria-label')).toMatch(
      /^(Light|Dark) theme$/,
    )
    const banner = await screen.findByRole('region', { name: 'Plugin update' })
    await user.click(
      within(banner).getByRole('button', {
        name: 'Dismiss the plugin update notice',
      }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Plugin update' }),
      ).toBeNull(),
    )
    expect(screen.getByRole('button', { name: LABEL })).toBe(button)
    expect(button.checkVisibility()).toBe(true)
  })

  it('keeps the tablet toolbar on one row', async () => {
    await page.viewport(834, 1194)
    await renderLibrary({ scenario: 'plugin-update-available' })
    const button = await screen.findByRole('button', { name: LABEL })
    expect(button.checkVisibility()).toBe(true)
    const toolbar = screen.getByRole('banner')
    expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth)
  })

  it('moves into the More menu on a phone', async () => {
    const user = userEvent.setup()
    await page.viewport(390, 844)
    await renderLibrary({ scenario: 'plugin-update-available' })
    const more = await screen.findByRole('button', { name: 'More' })
    expect(updateButton()).toBeNull()

    await user.click(more)
    await user.click(await screen.findByRole('menuitem', { name: `${LABEL}…` }))
    const dialog = await screen.findByRole('dialog', { name: LABEL })
    expectUpdateContent(dialog)
    // The title bar is chrome; the content stays selectable.
    expect(
      within(dialog)
        .getByRole('heading', { name: LABEL })
        .closest('[data-mm-no-select]'),
    ).not.toBeNull()
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    )

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(more)
  })

  it('keeps app shortcuts away from the grid while the popover has focus', async () => {
    const toasts: string[] = []
    setToastBackendForTesting({
      show: (notification) => toasts.push(String(notification.message)),
      hide: () => {},
    })
    const user = userEvent.setup()
    await renderLibrary({ scenario: 'plugin-update-available' })
    await waitFor(() =>
      expect(getCurrentCollection()?.ids.length).toBeGreaterThan(1),
    )
    const first = getCurrentCollection()?.ids[0] as number
    act(() => coreStore.getState().setFocus(first))
    await user.click(await screen.findByRole('button', { name: LABEL }))
    const popover = await screen.findByRole('dialog', { name: LABEL })
    await waitFor(() =>
      expect(popover.contains(document.activeElement)).toBe(true),
    )

    await user.keyboard(
      '{Backspace}{Delete}{Shift>}{Delete}{/Shift}{ArrowRight}{ArrowDown}?u',
    )
    expect(screen.getAllByRole('dialog')).toEqual([popover])
    expect(coreStore.getState().focus).toBe(first)
    expect(coreStore.getState().selection.size).toBe(0)
    expect(toasts).toEqual([])

    // Esc from inside still closes it, back to the icon.
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(updateButton())
  })
})
