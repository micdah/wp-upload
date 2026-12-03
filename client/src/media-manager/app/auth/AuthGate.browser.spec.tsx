import { act, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { notifyUnauthorized } from '../../../lib/api'
import { runCommand } from '../../core/commands/registry'
import { sessionGate } from '../../core/data/session'
import { beforeLogout } from '../../core/state/sessionReset'
import { mockNetwork } from '../../test/msw'
import { renderWithProviders } from '../../test/renderWithProviders'
import { AuthGate, BEFORE_LOGOUT_TIMEOUT_MS } from './AuthGate'

// The login screen and the session dialogs are lazy chunks (the initial
// chunk's budget, D31): they still show when needed.

afterEach(() => {
  sessionGate.restore()
})

function answerSession(loggedIn: boolean): void {
  mockNetwork.use(
    http.get('*/session', () =>
      loggedIn
        ? HttpResponse.json({ username: 'editor' })
        : new HttpResponse(null, { status: 401 }),
    ),
  )
}

describe('AuthGate', () => {
  it('shows the login screen when nobody is logged in', async () => {
    answerSession(false)
    renderWithProviders(
      <AuthGate>
        <p>The app</p>
      </AuthGate>,
    )
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeTruthy()
    expect(screen.getByLabelText(/Password/)).toBeTruthy()
    expect(screen.queryByText('The app')).toBeNull()
  })

  it('shows the session-expired dialog over the app after a 401', async () => {
    answerSession(true)
    renderWithProviders(
      <AuthGate>
        <p>The app</p>
      </AuthGate>,
    )
    expect(await screen.findByText('The app')).toBeTruthy()
    expect(screen.queryByText('Your session has expired')).toBeNull()

    // A 401 (repeated: the gate listens from an effect after the render that
    // shows the app). The first load of a lazy chunk in Vitest transforms it
    // on demand, hence the longer timeout.
    const dialog = await waitFor(
      () => {
        act(() => notifyUnauthorized())
        return screen.getByRole('dialog', { name: 'Your session has expired' })
      },
      { timeout: 10_000 },
    )
    await waitFor(() =>
      expect(dialog.querySelector('input[type="password"]')).not.toBeNull(),
    )
    // The app stays mounted underneath.
    expect(screen.getByText('The app')).toBeTruthy()
  })

  it('logs out once the pre-logout hooks settle, or gives up on them', async () => {
    let loggedIn = true
    const events: Array<{ what: string; at: number }> = []
    mockNetwork.use(
      http.get('*/session', () =>
        loggedIn
          ? HttpResponse.json({ username: 'editor' })
          : new HttpResponse(null, { status: 401 }),
      ),
      http.delete('*/session', () => {
        events.push({ what: 'logout', at: performance.now() })
        loggedIn = false
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const offQuick = beforeLogout(async () => {
      events.push({ what: 'quick hook', at: performance.now() })
    })
    const offHanging = beforeLogout(() => {
      events.push({ what: 'hanging hook', at: performance.now() })
      return new Promise<void>(() => {})
    })
    try {
      renderWithProviders(
        <AuthGate>
          <p>The app</p>
        </AuthGate>,
      )
      await screen.findByText('The app')
      // AuthGate implements the command from an effect.
      await waitFor(() => {
        let ran = false
        act(() => {
          ran = runCommand('session.logout')
        })
        expect(ran).toBe(true)
      })
      // A second request while the first waits doesn't run the hooks again.
      act(() => runCommand('session.logout'))
      await screen.findByRole(
        'heading',
        { name: 'Log in' },
        { timeout: BEFORE_LOGOUT_TIMEOUT_MS + 5000 },
      )
      expect(events.map((event) => event.what)).toEqual([
        'quick hook',
        'hanging hook',
        'logout',
      ])
      const [, hanging, logout] = events as [
        unknown,
        { at: number },
        { at: number },
      ]
      expect(logout.at - hanging.at).toBeGreaterThanOrEqual(
        BEFORE_LOGOUT_TIMEOUT_MS - 50,
      )
    } finally {
      offQuick()
      offHanging()
    }
  }, 15_000)
})
