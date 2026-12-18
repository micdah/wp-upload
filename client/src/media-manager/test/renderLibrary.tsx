import { focusManager, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { RequestHandler } from 'msw'
import { expect } from 'vitest'
import type { RevResponse } from '../../../../shared/library-api'
import MediaManagerApp from '../app/MediaManagerApp'
import { createLibraryQueryClient } from '../core/data/client'
import { libraryKeys } from '../core/data/keys'
import { coreStore } from '../core/state'
import { answerPendingConfirm, pendingConfirm } from '../core/ui/confirm'
import { createUrlStore } from '../core/url/history'
import {
  createMemoryHistory,
  type MemoryHistory,
} from '../core/url/memoryHistory'
import { setUrlStoreForTesting } from '../core/url/useUrlState'
import type { MockContext } from '../mocks/context'
import type { MockSettings } from '../mocks/scenarios'
import { startFakeLibrary, stopFakeLibrary } from './fakeLibrary'
import { mockNetwork } from './msw'
import { settled, settleOn } from './settle'

// The whole media manager (providers, session, boot, shell, features) over
// the mock backend, with the URL in an in-memory history. For browser specs
// of app-level behaviour: keys go through the real keymap, clicks through
// the real grid.
//
//   afterEach(cleanupLibrary)
//   const { mock, history } = await renderLibrary({ search: '?folder=7' })
//
// It resolves once the grid shows its first tile and the app has settled
// (test/settle.ts): what the first view has asked for has answered. A lazy
// part (the folder column) can start its own queries later. With
// `waitForGrid: false` it resolves at once, on the boot screen.

// The fake settles jobs at once (jobSpeed 0), so the real 1–1.5 s pause
// before each job poll would only make specs wait.
const CLIENT = { jobPollMs: 50 }

export interface RenderLibraryOptions {
  /** A `?mock-scenario=` value. Default `normal`. */
  scenario?: string
  settings?: Partial<MockSettings>
  /** The page's query string, e.g. `?folder=7`. Default none. */
  search?: string
  /** Wait for the first gridcell, then for the app to settle. Default true. */
  waitForGrid?: boolean
  /**
   * With `waitForGrid`, also wait for the app to settle. Default true; false
   * only when a handler holds a request the test releases later.
   */
  settle?: boolean
  /** MSW handlers in front of the fake's (spies, failures). */
  handlers?: RequestHandler[]
}

export interface RenderedLibrary {
  mock: MockContext
  history: MemoryHistory
  /** The URL's query string now. */
  search(): string
}

// The rendered app's query client, so cleanupLibrary() can cancel what is in flight.
let renderedQueryClient: QueryClient | null = null

export async function renderLibrary({
  scenario = 'normal',
  settings = {},
  search = '',
  waitForGrid = true,
  settle = true,
  handlers = [],
}: RenderLibraryOptions = {}): Promise<RenderedLibrary> {
  const mock = startFakeLibrary(scenario, settings)
  if (handlers.length > 0) {
    mockNetwork.use(...handlers)
  }
  const history = createMemoryHistory(`https://example.com/wp-upload/${search}`)
  setUrlStoreForTesting(createUrlStore(history))
  renderedQueryClient = createLibraryQueryClient(CLIENT)
  settleOn(renderedQueryClient)
  render(<MediaManagerApp queryClient={renderedQueryClient} />)
  if (waitForGrid) {
    await screen.findAllByRole('gridcell', {}, { timeout: 5000 })
    if (settle) {
      await settled()
    }
  }
  return {
    mock,
    history,
    search: () => {
      const { searches, index } = history.entries()
      return searches[index] ?? ''
    },
  }
}

/**
 * Makes the app notice a change made elsewhere now, instead of at the next
 * 15 s rev poll: the poll also runs when the window regains focus.
 */
export function pollRevNow(): void {
  act(() => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

/** The rendered app's QueryClient. */
export function renderedClient(): QueryClient {
  if (!renderedQueryClient) {
    throw new Error('renderLibrary() has not rendered the app')
  }
  return renderedQueryClient
}

/**
 * Resolves once the app's rev poll has answered `rev` and the refetches it
 * started have settled (the poll starts them before it resolves).
 */
export async function revSettled(rev: string): Promise<void> {
  const client = renderedClient()
  await waitFor(() =>
    expect(client.getQueryData<RevResponse>(libraryKeys.rev())?.rev).toBe(rev),
  )
  await settled()
}

/** Drops the fake, the URL store and the app state a test left behind. */
export function cleanupLibrary(): void {
  // Cancel the queries in flight and unmount first, so nothing asks the fake for anything once
  // it's gone.
  void renderedQueryClient?.cancelQueries()
  renderedQueryClient?.clear()
  renderedQueryClient = null
  settleOn(null)
  cleanup()
  stopFakeLibrary()
  setUrlStoreForTesting(null)
  coreStore.getState().resetSelection()
  coreStore.getState().closeOverlay()
  coreStore.getState().setBootstrap(null)
  focusManager.setFocused(undefined)
  // A prompt a test left open (Delete with no media trash) would sit in
  // front of the next test's dialogs: the queue outlives the render.
  while (pendingConfirm() !== null) {
    answerPendingConfirm(false)
  }
}
