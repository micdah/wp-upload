import { afterEach, describe, expect, it, vi } from 'vitest'
import { beforeLogout, runBeforeLogout } from './sessionReset'

// The pre-logout hooks (B2's open question 2): logout waits for them while
// the session still works, but never for long, and never fails on them.

const unregister: Array<() => void> = []

afterEach(() => {
  for (const off of unregister.splice(0)) off()
  vi.useRealTimers()
})

describe('runBeforeLogout', () => {
  it('waits for every hook, a failing one included', async () => {
    const calls: string[] = []
    let finishSlow!: () => void
    unregister.push(
      beforeLogout(
        () =>
          new Promise<void>((resolve) => {
            finishSlow = () => {
              calls.push('slow')
              resolve()
            }
          }),
      ),
      beforeLogout(() => {
        calls.push('sync')
      }),
      beforeLogout(async () => {
        calls.push('failing')
        throw new Error('boom')
      }),
    )
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
    let settled = false
    const run = runBeforeLogout(3000).then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(calls).toEqual(['sync', 'failing'])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(settled).toBe(false)
    finishSlow()
    await run
    expect(calls).toEqual(['sync', 'failing', 'slow'])
    expect(logError).toHaveBeenCalledTimes(1)
    logError.mockRestore()
  })

  it('gives up on a hook that hangs after the timeout', async () => {
    vi.useFakeTimers()
    unregister.push(beforeLogout(() => new Promise<void>(() => {})))
    let settled = false
    void runBeforeLogout(3000).then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(2999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toBe(true)
  })

  it('settles at once without hooks, and forgets unregistered ones', async () => {
    let calls = 0
    const off = beforeLogout(() => {
      calls++
    })
    off()
    await runBeforeLogout(3000)
    expect(calls).toBe(0)
  })
})
