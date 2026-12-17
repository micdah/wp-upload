// Waits for signals instead of time, for checks that something did not
// happen: each resolves once the work that could have done it has run.

import { act } from '@testing-library/react'

/** Resolves in a new task: every microtask queued before it has run. */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resolve()
    }
    channel.port2.postMessage(null)
  })
}

/**
 * Resolves after timers already queued with no delay (`setTimeout(fn)`)
 * have run: timers of equal delay run in the order they were set.
 */
export function afterQueuedTimers(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Flushes React's pending effects, then waits `count` animation frames
 * inside act(): what effects and earlier frames scheduled for the next
 * frames has run, and its renders are committed.
 */
export async function afterFrames(count = 2): Promise<void> {
  await act(async () => {})
  for (let frame = 0; frame < count; frame++) {
    await act(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    )
  }
}

/** A request handler's pause that the test ends: `await gate.held`, then `gate.release()`. */
export function gate(): { held: Promise<void>; release(): void } {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}
