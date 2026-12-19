import { test as base, expect, type Page, request } from '@playwright/test'
import { stack } from './env.ts'
import { trackAppRequests } from './settled.ts'

// The shared `test` for browser specs, and `apiTest` for `*.api.spec.ts`. Import them
// instead of Playwright's own:
//
//   import { test, expect } from '../support/fixtures.ts'
//
// It adds:
// - a console guard: any console error or uncaught page error fails the test.
//   A spec that expects one lists it with
//   `test.use({ allowedConsoleErrors: [/pattern/] })`;
// - file-chooser interception for the whole test (see below);
// - the request count `appSettled()` reads (settled.ts), in every page;
// - after every test, the server forgets its upload jobs: every tab reconnects to the jobs
//   the server lists (ADR 0006), so one test's uploads would show up in the next one's page.

export type ConsoleProblem = { kind: 'console' | 'pageerror'; text: string }

type ApiFixtures = {
  serverUploadsForgotten: undefined
}

type BrowserFixtures = {
  allowedConsoleErrors: RegExp[]
  consoleProblems: ConsoleProblem[]
  fileChooserInterception: undefined
  appRequestTracking: undefined
}

/** The `test` for `*.api.spec.ts`: no browser. */
export const apiTest = base.extend<ApiFixtures>({
  serverUploadsForgotten: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright needs the destructuring form.
    async ({}, use) => {
      await use(undefined)
      await forgetServerUploads()
    },
    { auto: true },
  ],
})

/** The `test` for browser specs. */
export const test = apiTest.extend<BrowserFixtures>({
  allowedConsoleErrors: [[], { option: true }],

  consoleProblems: [
    async ({ page, allowedConsoleErrors }, use) => {
      const problems: ConsoleProblem[] = []
      const isAllowed = (text: string) =>
        allowedConsoleErrors.some((pattern) => pattern.test(text))

      page.on('console', (message) => {
        if (message.type() === 'error' && !isAllowed(message.text())) {
          problems.push({ kind: 'console', text: describeConsole(message) })
        }
      })
      page.on('pageerror', (error) => {
        const text = error.stack ?? String(error)
        if (!isAllowed(text)) {
          problems.push({ kind: 'pageerror', text })
        }
      })

      await use(problems)

      expect(
        problems,
        'console errors or uncaught page errors during the test',
      ).toEqual([])
    },
    { auto: true },
  ],

  // Playwright intercepts file choosers only while a `filechooser` listener
  // exists, and turns that on and off without waiting: each
  // `waitForEvent('filechooser')` re-enables it, and an action that opens the
  // picker at once (a key press) can reach the page first. Headless Chromium
  // then cancels the chooser and the wait times out. A listener for the whole
  // test, added before the first navigation, keeps it on throughout.
  fileChooserInterception: [
    async ({ page }, use) => {
      page.on('filechooser', () => {})
      await use(undefined)
    },
    { auto: true },
  ],

  appRequestTracking: [
    async ({ context }, use) => {
      await trackAppRequests(context)
      await use(undefined)
    },
    { auto: true },
  ],
})

/** Removes every upload job from the app server's list, through a session of its own. */
async function forgetServerUploads(): Promise<void> {
  const app = await request.newContext({ baseURL: stack.appUrl })
  try {
    const login = await app.post('session', {
      data: { username: stack.loginUser, password: stack.loginPassword },
    })
    expect(login.status(), 'log in to forget the server’s uploads').toBe(200)
    const response = await app.get('api/library/upload/jobs')
    expect(response.ok(), 'list the server’s uploads').toBe(true)
    const { jobs } = (await response.json()) as { jobs: { id: string }[] }
    for (const job of jobs) {
      const removed = await app.delete(`api/library/upload/jobs/${job.id}`)
      // 404: it expired meanwhile.
      expect([204, 404]).toContain(removed.status())
    }
  } finally {
    await app.dispose()
  }
}

export { expect }

function describeConsole(message: {
  text(): string
  location(): { url: string; lineNumber: number }
}): string {
  const { url, lineNumber } = message.location()
  return url ? `${message.text()} (${url}:${lineNumber})` : message.text()
}

// Loads a page and waits until the network is quiet, so lazy chunks have
// arrived and their console output has been seen.
export async function openQuietly(page: Page, url: string): Promise<void> {
  await page.goto(url)
  await page.waitForLoadState('networkidle')
}
