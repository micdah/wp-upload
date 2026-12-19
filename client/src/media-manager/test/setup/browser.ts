import { cleanup, configure } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupWorker } from 'msw/browser'
import { afterAll, afterEach, beforeAll, expect } from 'vitest'
import { clearUndoHistory } from '../../core/ui/toast'
import {
  installMockNetwork,
  isAppApiRequest,
  onUnhandledFrame,
  takeUnhandledApiRequests,
} from '../msw'
import {
  appRequestEnded,
  appRequestStarted,
  appRequestsDrained,
  settleOn,
  takeTeardownProblems,
} from '../settle'

// Setup of the `browser` project (Chromium and WebKit): MSW's service
// worker, served by the msw/vite plugin in vitest.config.ts, with no default
// handlers. React Testing Library is cleaned up after each test (Vitest
// globals are off, so it can't register that itself). See test/msw.ts.

// Lazy chunks (detail, panels, the folder column) are transformed on first
// use, which takes longer than findBy's default second on a busy machine.
configure({ asyncUtilTimeout: 4000 })

const worker = setupWorker()
installMockNetwork(worker)
worker.events.on('request:start', ({ requestId, request }) => {
  if (isAppApiRequest(new URL(request.url))) {
    appRequestStarted(requestId, request)
  }
})
worker.events.on('request:end', ({ requestId }) => {
  appRequestEnded(requestId)
})
// A handler that throws ends without `request:end`. Listening silences MSW's
// own report, so the error is logged here instead.
worker.events.on('unhandledException', ({ error, requestId }) => {
  console.error(error)
  appRequestEnded(requestId)
})

// The worker reports a request a moment after the page sends it. It reports
// them in order, so once it has reported this one, it has reported every
// request the test sent before.
const SEEN_PATH = 'msw-requests-seen'

async function requestsSeen(): Promise<void> {
  worker.use(
    http.get(`*/${SEEN_PATH}`, () => new HttpResponse(null, { status: 204 })),
  )
  await fetch(SEEN_PATH)
}

beforeAll(async () => {
  await worker.start({ quiet: true, onUnhandledFrame })
})

afterEach(async () => {
  cleanup()
  settleOn(null)
  // Before the handlers go: a late request would fall through to the next
  // test's fake, or fail it as unhandled.
  const stuck = await appRequestsDrained(requestsSeen)
  // The newest Undo outlives its toast, so it would reach the next test.
  clearUndoHistory()
  localStorage.clear()
  worker.resetHandlers()
  const unhandled = takeUnhandledApiRequests()
  const unsettled = takeTeardownProblems()
  expect(unsettled, 'the app had not settled at the end of the test').toEqual(
    [],
  )
  expect(stuck, 'API requests still in flight after the test').toEqual([])
  expect(unhandled, 'API requests without an MSW handler').toEqual([])
})

afterAll(() => {
  worker.stop()
})
