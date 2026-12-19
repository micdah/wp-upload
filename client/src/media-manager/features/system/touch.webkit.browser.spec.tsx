import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { tap } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'

// The system states' controls by touch on a touch tablet in WebKit: Check
// again and a banner's dismiss work with a tap, nothing in them is
// `user-select: none` (it would cut the iPad off from its keyboard), and the
// onboarding scrolls inside itself, never the page.

failOnReactWarnings()
afterEach(async () => {
  cleanupLibrary()
  await page.viewport(1194, 834)
})

it('onboarding: a tap checks again; the screen scrolls, not the page', async () => {
  await page.viewport(800, 500)
  await renderLibrary({ scenario: 'no-plugin', waitForGrid: false })
  const title = await screen.findByRole(
    'heading',
    { level: 1 },
    { timeout: 5000 },
  )
  await waitFor(() => expect(document.activeElement).toBe(title))

  const check = screen.getByRole('button', { name: 'Check again' })
  expect(getComputedStyle(check).userSelect).not.toBe('none')
  await tap(check)
  await waitFor(() =>
    expect(
      document.querySelector('[data-mm-check-status]')?.textContent,
    ).toMatch(/still not found/),
  )

  const card = document.querySelector('[data-mm-system-screen]') as HTMLElement
  expect(
    card.scrollHeight > card.clientHeight,
    'the card is taller than this window',
  ).toBe(true)
  expect(document.scrollingElement?.scrollHeight ?? 0).toBeLessThanOrEqual(
    window.innerHeight,
  )
  await settled()
})

it('banners: a tap dismisses, and the next banner takes focus', async () => {
  await renderLibrary({ scenario: 'author,plugin-update-available' })
  await screen.findByRole('tree', { name: 'Folders' }, { timeout: 5000 })
  await settled()
  const update = screen.getByRole('region', { name: 'Plugin update' })
  const dismiss = within(update).getByRole('button', {
    name: 'Dismiss the plugin update notice',
  })
  expect(getComputedStyle(dismiss).userSelect).not.toBe('none')
  await tap(dismiss)
  await waitFor(() => expect(update.isConnected).toBe(false))
  const next = screen.getByRole('button', { name: 'Dismiss for this session' })
  await waitFor(() => expect(document.activeElement).toBe(next))
  await tap(next)
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Your access' })).toBeNull(),
  )
  await settled()
})
