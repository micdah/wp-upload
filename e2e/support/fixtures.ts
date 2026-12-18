import { test as base, expect, type Page } from '@playwright/test'
import { trackAppRequests } from './settled.ts'

// The shared `test` for every e2e spec. Import it instead of Playwright's own:
//
//   import { test, expect } from '../support/fixtures.ts'
//
// It adds:
// - a console guard: any console error or uncaught page error fails the test.
//   A spec that expects one lists it with
//   `test.use({ allowedConsoleErrors: [/pattern/] })`;
// - file-chooser interception for the whole test (see below);
// - the request count `appSettled()` reads (settled.ts), in every page.

export type ConsoleProblem = { kind: 'console' | 'pageerror'; text: string }

type Fixtures = {
  allowedConsoleErrors: RegExp[]
  consoleProblems: ConsoleProblem[]
  fileChooserInterception: undefined
  appRequestTracking: undefined
}

export const test = base.extend<Fixtures>({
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

export { expect }

const leftOut = (() => {}) as unknown as typeof test

/**
 * `test` for a flow that exercises only the client. A flow module shared by
 * the mock and live projects registers it in the mock project and leaves it
 * out of the live one (`live` true), where it would repeat the same steps
 * without checking anything the server or WordPress does.
 */
export function clientFlow(live: boolean | undefined): typeof test {
  return live ? leftOut : test
}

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
