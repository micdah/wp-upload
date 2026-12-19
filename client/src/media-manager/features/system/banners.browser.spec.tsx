import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { cdp, page } from 'vitest/browser'
import { connectivityStore } from '../../core/data/connectivity'
import { blocksSelectionAt } from '../../core/ui/noSelect'
import { urlStore } from '../../core/url/useUrlState'
import { systemMock } from '../../mocks/handlers/system'
import { recordChanges } from '../../test/attributeLog'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  pollRevNow,
  renderLibrary,
  revSettled,
} from '../../test/renderLibrary'
import { AUTHOR_DISMISSED_KEY, UPDATE_DISMISSED_KEY } from './banners/dismissal'
import {
  AUTH_FAILED_ANNOUNCEMENT,
  BACK_ONLINE_ANNOUNCEMENT,
  OFFLINE_ANNOUNCEMENT,
} from './banners/OfflineBanner'

// The banners row over the mock backend: offline with its countdown and
// Retry now, the mid-session rejected app password, the plugin update notice
// and the Author banner with their dismissals, their order, and the loading
// hairline.

failOnReactWarnings()
afterEach(() => {
  cleanupLibrary()
  systemMock.appPasswordRejected = false
  sessionStorage.removeItem(AUTHOR_DISMISSED_KEY)
  connectivityStore.reset()
})

function liveRegion(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[data-mm-live-region]')
  if (!region) {
    throw new Error('no live region')
  }
  return region
}

async function expectAnnounced(text: string): Promise<void> {
  await waitFor(() => expect(liveRegion().textContent).toBe(text))
}

function banners(): string[] {
  return [...document.querySelectorAll('[data-mm-banner]')].map(
    (banner) => banner.getAttribute('data-mm-banner') ?? '',
  )
}

function retryLabel(): string {
  return document.querySelector('[data-mm-retry-label]')?.textContent ?? ''
}

/**
 * The seconds in "<prefix> N s", or null. The countdown ticks every second
 * whatever the test does, so a busy machine can be a few ticks on: tests
 * check the back-off step and that it counts down, and system.spec.ts the
 * label's arithmetic.
 */
function retrySeconds(prefix: string): number | null {
  const match = /^(.*) (\d+) s$/.exec(retryLabel())
  return match?.[1] === prefix ? Number(match[2]) : null
}

/** Asserts "<prefix> N s" with N in the back-off step that ends at `max`. */
function expectRetryIn(prefix: string, max: number): number {
  const seconds = retrySeconds(prefix)
  expect(seconds, retryLabel()).not.toBeNull()
  expect(seconds).toBeGreaterThan(max / 2)
  expect(seconds).toBeLessThanOrEqual(max)
  return seconds as number
}

function hairline(): HTMLElement | null {
  return screen.queryByRole('progressbar', { name: 'Loading this view' })
}

describe('offline banner', () => {
  it('appears when WordPress goes away, counts down and retries now', async () => {
    const { mock } = await renderLibrary()
    expect(banners()).toEqual([])

    mock.network = 'offline'
    pollRevNow()
    const banner = await screen.findByRole('region', {
      name: 'Connection problem',
    })
    expect(banner.textContent).toContain(
      'Can’t reach WordPress. You’re browsing the copy loaded earlier; uploads and edits are paused until the connection is back.',
    )
    await expectAnnounced(OFFLINE_ANNOUNCEMENT)
    // The focus refetch can count as one or two failed probes.
    const first = connectivityStore.getSnapshot().failures
    const [label, delay] =
      first === 1 ? ['Retrying in', 15] : ['Still offline · retrying in', 30]
    expectRetryIn(label, delay)

    // Retry now probes once more and fails: the back-off steps up.
    const countdown = recordChanges(banner, retryLabel)
    const user = userEvent.setup()
    await user.click(within(banner).getByRole('button', { name: 'Retry now' }))
    await expectAnnounced('Still offline')
    expect(connectivityStore.getSnapshot().failures).toBe(first + 1)
    const stepped = await waitFor(() =>
      expectRetryIn('Still offline · retrying in', first === 1 ? 30 : 60),
    )
    // It counts down, a tick a second.
    await waitFor(() =>
      expect(retrySeconds('Still offline · retrying in')).toBeLessThan(stepped),
    )
    countdown.stop()
    const secondsOf = (text: string) => Number(/(\d+) s$/.exec(text)?.[1])
    const shown = countdown.changes.find(
      ({ value }) => secondsOf(value) === stepped,
    )
    const ticked = countdown.changes.find(
      ({ value }) => secondsOf(value) < stepped,
    )
    expect((ticked?.at ?? Number.NaN) - (shown?.at ?? Number.NaN)).toBeLessThan(
      2500,
    )

    mock.network = 'online'
    await user.click(within(banner).getByRole('button', { name: 'Retry now' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Connection problem' }),
      ).toBeNull(),
    )
    await expectAnnounced(BACK_ONLINE_ANNOUNCEMENT)
  })

  it('says the app password was rejected when WordPress starts refusing it', async () => {
    await renderLibrary()
    systemMock.appPasswordRejected = true
    pollRevNow()
    const banner = await screen.findByRole('region', {
      name: 'Connection problem',
    })
    expect(banner.textContent).toContain('WordPress rejected the app password.')
    expect(banner.textContent).toContain('Ask an administrator')
    expect(banner.textContent).not.toContain('Can’t reach WordPress')
    await expectAnnounced(AUTH_FAILED_ANNOUNCEMENT)

    await userEvent.click(
      within(banner).getByRole('button', { name: 'Retry now' }),
    )
    await expectAnnounced('WordPress still rejects the app password')
    await waitFor(() =>
      expect(retryLabel()).toMatch(/^Still rejected · retrying in \d+ s$/),
    )
  })
})

describe('plugin update notice', () => {
  it('shows the version, the zip and the change list', async () => {
    await renderLibrary({ scenario: 'plugin-update-available' })
    const banner = await screen.findByRole('region', { name: 'Plugin update' })
    expect(banner.textContent).toContain(
      'Companion plugin 1.0.1 is available. This site has 1.0.0.',
    )
    const link = within(banner).getByRole('link', {
      name: 'Download plugin 1.0.1',
    })
    expect(link.getAttribute('href')).toBe('api/library/plugin/download')

    const toggle = within(banner).getByRole('button', { name: 'What’s new' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const list = document.getElementById(
      toggle.getAttribute('aria-controls') ?? '',
    )
    expect(list?.textContent).toContain(
      'Faster Uncategorized counts on large libraries.',
    )
  })

  it('explains missing optional features (an older plugin)', async () => {
    await renderLibrary({ scenario: 'no-facets-controls' })
    const banner = await screen.findByRole('region', { name: 'Plugin update' })
    expect(banner.textContent).toContain(
      'The companion plugin lacks features this app can use (filter counts that follow the other active filters). Update it to get them.',
    )
    expect(banner.textContent).not.toContain('is available')
    expect(
      within(banner).queryByRole('button', { name: 'What’s new' }),
    ).toBeNull()
  })

  it('stays dismissed until the bundled version changes', async () => {
    await renderLibrary({ scenario: 'plugin-update-available' })
    const banner = await screen.findByRole('region', { name: 'Plugin update' })
    await userEvent.click(
      within(banner).getByRole('button', {
        name: 'Dismiss the plugin update notice',
      }),
    )
    expect(screen.queryByRole('region', { name: 'Plugin update' })).toBeNull()
    expect(localStorage.getItem(UPDATE_DISMISSED_KEY)).toBe('1.0.1')
    // No banner left: focus goes back to the grid.
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('role')).toBe('gridcell'),
    )

    cleanupLibrary()
    await renderLibrary({ scenario: 'plugin-update-available' })
    expect(screen.queryByRole('region', { name: 'Plugin update' })).toBeNull()

    // A newer bundle than the one dismissed shows it again.
    cleanupLibrary()
    localStorage.setItem(UPDATE_DISMISSED_KEY, '1.0.0')
    await renderLibrary({ scenario: 'plugin-update-available' })
    expect(
      await screen.findByRole('region', { name: 'Plugin update' }),
    ).toBeTruthy()
  })
})

describe('Author banner', () => {
  it('explains the Author’s rights and stays dismissed for the session', async () => {
    await renderLibrary({ scenario: 'author' })
    const banner = await screen.findByRole('region', { name: 'Your access' })
    expect(banner.textContent).toBe(
      'You’re signed in as an Author. You can upload, and edit or delete media you uploaded. Other media is read-only — ask an Editor for more access.',
    )
    await userEvent.click(
      within(banner).getByRole('button', { name: 'Dismiss for this session' }),
    )
    expect(screen.queryByRole('region', { name: 'Your access' })).toBeNull()
    expect(sessionStorage.getItem(AUTHOR_DISMISSED_KEY)).toBe('1')

    cleanupLibrary()
    await renderLibrary({ scenario: 'author' })
    expect(screen.queryByRole('region', { name: 'Your access' })).toBeNull()
  })

  it('shows again after a logout and a new login', async () => {
    await renderLibrary({ scenario: 'author' })
    await userEvent.click(
      await screen.findByRole('button', { name: 'Dismiss for this session' }),
    )
    expect(sessionStorage.getItem(AUTHOR_DISMISSED_KEY)).not.toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Account' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Log out' }),
    )
    await screen.findByRole('heading', { name: 'Log in' }, { timeout: 10_000 })
    expect(sessionStorage.getItem(AUTHOR_DISMISSED_KEY)).toBeNull()

    await userEvent.type(screen.getByLabelText(/Username/), 'author')
    await userEvent.type(screen.getByLabelText(/Password/), 'secret')
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(
      await screen.findByRole(
        'region',
        { name: 'Your access' },
        { timeout: 10_000 },
      ),
    ).toBeTruthy()
  })

  it('hands focus to detail mode’s controls when the grid is inert', async () => {
    await renderLibrary({ scenario: 'author' })
    const id = screen.getAllByRole('gridcell')[0]?.getAttribute('data-mm-tile')
    act(() => urlStore().navigate({ item: Number(id) }))
    await waitFor(() =>
      expect(
        document.querySelector('[data-mm-layer="detail"] button'),
      ).not.toBeNull(),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss for this session' }),
    )
    await waitFor(() =>
      expect(
        document.activeElement?.closest('[data-mm-layer="detail"]'),
      ).not.toBeNull(),
    )
  })

  it('is not shown to an Editor', async () => {
    await renderLibrary()
    expect(screen.queryByRole('region', { name: 'Your access' })).toBeNull()
  })
})

describe('stacking', () => {
  it('puts offline above the update above Author; a dismiss hands focus on', async () => {
    const { mock } = await renderLibrary({
      scenario: 'author,plugin-update-available',
    })
    await screen.findByRole('region', { name: 'Your access' })
    mock.network = 'offline'
    pollRevNow()
    await screen.findByRole('region', { name: 'Connection problem' })
    expect(banners()).toEqual(['offline', 'update', 'author'])

    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss the plugin update notice' }),
    )
    expect(banners()).toEqual(['offline', 'author'])
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Dismiss for this session' }),
      ),
    )
  })
})

describe('on a phone', () => {
  afterEach(async () => {
    await page.viewport(1280, 800)
  })

  it('shows the first banner and the rest on request', async () => {
    await page.viewport(390, 844)
    let fullItemRequests = 0
    const { mock } = await renderLibrary({
      scenario: 'author,plugin-update-available',
      handlers: [
        http.get('*/api/library/items', ({ request }) => {
          if (new URL(request.url).searchParams.get('view') === 'full') {
            fullItemRequests++
          }
        }),
      ],
    })
    const visible = () =>
      [...document.querySelectorAll<HTMLElement>('[data-mm-banner]')]
        .filter((banner) => banner.checkVisibility())
        .map((banner) => banner.getAttribute('data-mm-banner'))
    const toggle = () => screen.queryByRole('button', { name: 'More notices' })
    await waitFor(() => expect(toggle()).not.toBeNull())
    expect(visible()).toEqual(['update'])
    expect(toggle()?.textContent).toBe('More notices1')
    expect(toggle()?.getAttribute('aria-controls')).toBe('mm-banner-author')
    expect(blocksSelectionAt(toggle())).toBe(true)

    // Dismissed, the next banner shows and takes focus.
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss the plugin update notice' }),
    )
    expect(visible()).toEqual(['author'])
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Dismiss for this session' }),
      ),
    )
    expect(toggle()).toBeNull()

    mock.network = 'offline'
    pollRevNow()
    await screen.findByRole('region', { name: 'Connection problem' })
    expect(visible()).toEqual(['offline'])
    const more = toggle() as HTMLElement
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(more.getAttribute('aria-controls')).toBe('mm-banner-author')
    await userEvent.click(more)
    expect(visible()).toEqual(['offline', 'author'])
    expect(more.getAttribute('aria-expanded')).toBe('true')
    // Its name stays; aria-expanded carries the state.
    expect(toggle()).toBe(more)

    // Back to one banner: the toggle goes, and the next one that comes
    // starts collapsed.
    const fullItemsBefore = fullItemRequests
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss for this session' }),
    )
    expect(toggle()).toBeNull()
    expect(
      document
        .querySelector('[data-mm-banners]')
        ?.hasAttribute('data-expanded'),
    ).toBe(false)
    // Focus went back to the first tile, whose full item the inspector then
    // loads: unawaited, that request reached MSW after the handlers reset.
    await waitFor(() =>
      expect(fullItemRequests).toBeGreaterThan(fullItemsBefore),
    )
  })

  it('names every collapsed banner in aria-controls', async () => {
    await page.viewport(390, 844)
    const { mock } = await renderLibrary({
      scenario: 'author,plugin-update-available',
    })
    mock.network = 'offline'
    pollRevNow()
    await screen.findByRole('region', { name: 'Connection problem' })
    const more = screen.getByRole('button', { name: 'More notices' })
    expect(more.textContent).toBe('More notices2')
    const controlled = (more.getAttribute('aria-controls') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.getAttribute('data-mm-banner'))
    expect(controlled).toEqual(['update', 'author'])
  })

  it('has no toggle on a wider screen', async () => {
    await renderLibrary({ scenario: 'author,plugin-update-available' })
    await screen.findByRole('region', { name: 'Your access' })
    expect(screen.queryByRole('button', { name: 'More notices' })).toBeNull()
  })
})

describe('loading hairline', () => {
  it('shows while a view first loads, never for a rev refetch', async () => {
    const { mock } = await renderLibrary({
      settings: { latency: { read: 300, write: 0 } },
      waitForGrid: false,
    })
    await waitFor(() => expect(hairline()).not.toBeNull())
    const bar = hairline()?.firstElementChild as HTMLElement
    expect(getComputedStyle(bar).animationName).not.toBe('none')
    await screen.findAllByRole('gridcell', {}, { timeout: 5000 })
    await waitFor(() => expect(hairline()).toBeNull())

    // A view change: its collection and facets load for the first time.
    act(() => urlStore().navigate({ type: 'video' }, { replace: true }))
    await waitFor(() => expect(hairline()).not.toBeNull())
    await waitFor(() => expect(hairline()).toBeNull(), { timeout: 4000 })

    // Something changed elsewhere: the rev refetch has data, no hairline.
    const id = Number(
      screen.getAllByRole('gridcell')[0]?.getAttribute('data-mm-tile'),
    )
    expect(mock.library.externalEdit(id, { title: 'Changed elsewhere' })).toBe(
      true,
    )
    let sawHairline = false
    const observer = new MutationObserver(() => {
      sawHairline ||= hairline() !== null
    })
    observer.observe(document.body, { childList: true, subtree: true })
    pollRevNow()
    await revSettled(mock.library.rev)
    observer.disconnect()
    expect(sawHairline).toBe(false)
  })

  it('stands still under reduced motion', async () => {
    const session = cdp()
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    })
    try {
      await renderLibrary({
        settings: { latency: { read: 300, write: 0 } },
        waitForGrid: false,
      })
      const bar = await waitFor(() => {
        const shown = hairline()?.firstElementChild
        expect(shown).toBeTruthy()
        return shown as HTMLElement
      })
      expect(getComputedStyle(bar).animationName).toBe('none')
      await screen.findAllByRole('gridcell', {}, { timeout: 5000 })
      await waitFor(() => expect(hairline()).toBeNull())
    } finally {
      await session.send('Emulation.setEmulatedMedia', { features: [] })
    }
  })
})
