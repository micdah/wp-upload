// What a logout drops besides the library data (the query cache): app and
// feature state that belongs to the session that ended, so the next login
// never sees the previous user's selection, drafts or pending errors, and a
// save still in flight can't toast over the login screen.
//
// Core resets its own state; a feature with a store of its own joins from
// its register():
//
//     onSessionReset(() => myStore.setState(INITIAL))
//
// AuthGate calls resetSession() after a confirmed logout. Work that needs
// the session itself (cancelling server jobs) registers with beforeLogout()
// instead: AuthGate runs those before it sends the logout request.

type Reset = () => void
type BeforeLogout = () => Promise<void> | void

const resets = new Set<Reset>()
const beforeLogoutHooks = new Set<BeforeLogout>()

/** Runs `reset` on every logout; returns the unregister function. */
export function onSessionReset(reset: Reset): () => void {
  resets.add(reset)
  return () => {
    resets.delete(reset)
  }
}

/** Runs every registered reset (a failing one doesn't stop the others). */
export function resetSession(): void {
  for (const reset of [...resets]) {
    try {
      reset()
    } catch (error) {
      console.error('A session reset failed', error)
    }
  }
}

/**
 * Runs `hook` on every logout, before the logout request, while the user is
 * still logged in. Logout waits for it, up to runBeforeLogout's timeout.
 * Returns the unregister function.
 */
export function beforeLogout(hook: BeforeLogout): () => void {
  beforeLogoutHooks.add(hook)
  return () => {
    beforeLogoutHooks.delete(hook)
  }
}

/**
 * Runs every pre-logout hook. Settles once all have, or after `timeoutMs`;
 * never rejects (a failing hook is logged).
 */
export function runBeforeLogout(timeoutMs: number): Promise<void> {
  const runs = [...beforeLogoutHooks].map(async (hook) => {
    try {
      await hook()
    } catch (error) {
      console.error('A pre-logout hook failed', error)
    }
  })
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    void Promise.all(runs).then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}
