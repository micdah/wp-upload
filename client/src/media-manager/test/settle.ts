// Waits for signals instead of time. `settled()` is the one wait for "the
// app has finished what the last step started"; the smaller helpers serve
// checks that something did not happen: each resolves once the work that
// could have done it has run.

import type { QueryClient } from '@tanstack/react-query'
import { act, waitFor } from '@testing-library/react'
import { expect } from 'vitest'
import { MORPHING_ATTRIBUTE } from '../core/ui/morph'
import { normaliseQuery } from '../core/url/codec'
import { urlStore } from '../core/url/useUrlState'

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

/**
 * Plays the page's finite running animations and transitions to their end,
 * as if they had run their course, instead of waiting out their duration
 * (slow on a loaded machine): two frames for what the last step started to
 * begin, then each one finished, then a frame for what reacts to its end.
 * Endless ones (a shimmer) are left alone.
 */
export async function finishAnimations(): Promise<void> {
  await afterFrames(2)
  act(() => {
    for (const animation of document.getAnimations()) {
      const end = Number(animation.effect?.getComputedTiming().endTime)
      if (animation.playState === 'running' && Number.isFinite(end)) {
        animation.finish()
      }
    }
  })
  await afterFrames(1)
}

/** A request handler's pause that the test ends: `await gate.held`, then `gate.release()`. */
export function gate(): { held: Promise<void>; release(): void } {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}

// A lazy chunk still loading is invisible here: the queries it will start
// begin only once it mounts, so wait for what it shows (the folder tree).

// The query client of the app or component under test. renderLibrary() and
// renderWithProviders() set it; the browser setup drops it after each test.
let watchedClient: QueryClient | null = null

/** Makes settled() watch `client`'s queries and mutations. */
export function settleOn(client: QueryClient | null): void {
  watchedClient = client
}

// Requests to the app's API the mock network is answering, by MSW's request
// id; the browser setup reports them. Writes go out without a mutation, so
// the query client alone can't see them.
const appRequests = new Map<string, string>()

export function appRequestStarted(id: string, request: Request): void {
  const url = new URL(request.url)
  appRequests.set(id, `${request.method} ${url.pathname}${url.search}`)
}

export function appRequestEnded(id: string): void {
  appRequests.delete(id)
}

/**
 * After a test: waits for its API requests to end, so none reaches the next
 * test's fake. `seen` resolves once the mock network has reported every
 * request sent so far. Resolves with the requests that never ended (a
 * handler the test left holding), and forgets them.
 */
export async function appRequestsDrained(
  seen: () => Promise<void>,
): Promise<string[]> {
  await seen()
  try {
    await waitFor(() => expect(appRequests.size).toBe(0))
    return []
  } catch {
    const stuck = [...appRequests.values()]
    appRequests.clear()
    return stuck
  }
}

/**
 * Why the app is still busy, empty once it is settled: a query fetching, a
 * mutation or other API request running, a search keystroke not yet in the
 * URL, an open overlay not yet fully opaque, the grid <-> detail morph.
 */
export function busyReasons(): string[] {
  const reasons: string[] = []
  const client = watchedClient
  if (client) {
    for (const query of client
      .getQueryCache()
      .findAll({ fetchStatus: 'fetching' })) {
      reasons.push(`fetching ${JSON.stringify(query.queryKey)}`)
    }
    if (client.isMutating() > 0) {
      reasons.push(`${client.isMutating()} mutation(s) running`)
    }
  }
  for (const request of appRequests.values()) {
    reasons.push(`in flight: ${request}`)
  }
  if (searchUnwritten()) {
    reasons.push('a search keystroke is not in the URL yet')
  }
  reasons.push(...fadingOverlays())
  if (document.documentElement.hasAttribute(MORPHING_ATTRIBUTE)) {
    reasons.push('the grid <-> detail morph is running')
  }
  return reasons
}

/**
 * Resolves once the app has settled (see busyReasons) and stays settled
 * over two frames, which commit what the last change scheduled: a URL write
 * starts its query only in the render after it.
 *
 *   await user.keyboard('{Enter}')
 *   await settled()
 */
export async function settled({ timeout = 5000 } = {}): Promise<void> {
  const deadline = performance.now() + timeout
  for (;;) {
    await waitFor(
      () => expect(busyReasons(), 'the app is still busy').toEqual([]),
      {
        timeout: Math.max(0, deadline - performance.now()),
        // The reasons say it all; the DOM dump would bury them.
        onTimeout: (error) => error,
      },
    )
    await afterFrames(2)
    const reasons = busyReasons()
    if (reasons.length === 0) {
      return
    }
    if (performance.now() > deadline) {
      expect(reasons, 'the app is still busy').toEqual([])
    }
  }
}

// What settledBeforeTeardown() found still busy; the browser setup reports
// it after its own teardown, which a throw in a spec's afterEach would skip.
const teardownProblems: string[] = []

/**
 * settled() for a spec's afterEach: a timeout fails the test without
 * stopping the teardown.
 */
export async function settledBeforeTeardown(): Promise<void> {
  try {
    await settled()
  } catch (error) {
    teardownProblems.push(
      error instanceof Error ? error.message : String(error),
    )
  }
}

export function takeTeardownProblems(): string[] {
  return teardownProblems.splice(0, teardownProblems.length)
}

// The toolbar's search writes the URL 150 ms after the last keystroke.
function searchUnwritten(): boolean {
  const box = document.querySelector<HTMLInputElement>(
    'input[type="search"][aria-label="Search media"]',
  )
  return box !== null && normaliseQuery(box.value) !== urlStore().get().q
}

// Mantine fades menus, dialogs and tooltips in and out; one can sit at
// opacity 0 for a frame before its fade starts.
function fadingOverlays(): string[] {
  const overlays = document.querySelectorAll(
    '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="tooltip"]',
  )
  return [...overlays].flatMap((overlay) => {
    if (overlay.getClientRects().length === 0) {
      return []
    }
    let opacity = 1
    for (let el: Element | null = overlay; el; el = el.parentElement) {
      opacity *= Number(getComputedStyle(el).opacity)
    }
    return opacity === 1
      ? []
      : [`${overlay.getAttribute('role')} at opacity ${opacity.toFixed(2)}`]
  })
}
