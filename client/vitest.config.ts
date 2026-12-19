import react from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { msw } from 'msw/vite'
import { configDefaults, defineConfig } from 'vitest/config'
import { browserCommands } from './vitest.commands.ts'

// Client tests, in two projects:
//
// - `unit`: pure modules in Node (`*.spec.ts`). Fast, no DOM.
// - `browser`: components in a real browser through Vitest browser mode,
//   because jsdom has no layout. Two instances:
//   - `browser (chromium)`: every `*.browser.spec.ts(x)` but the WebKit ones;
//   - `browser (webkit)`: `*.webkit.browser.spec.ts(x)`, in WebKit as a touch
//     tablet (an iPad's viewport, touch and a coarse pointer), for Safari's
//     touch, gesture and selection behaviour.
//
// Both start MSW (test/setup/*.ts), and any request to the app's own API
// that no handler answers fails the test. `npm run test -w client` runs both;
// `vitest run --project unit` (or `browser`, or `'browser (webkit)'`) runs
// one.

const setupDir = './src/media-manager/test/setup'
const webkitSpecs = 'src/**/*.webkit.browser.spec.{ts,tsx}'

export default defineConfig({
  test: {
    passWithNoTests: true,
    // CI's test summary reads the JUnit reports (scripts/test-summary.mjs).
    // Vitest's own defaults first (in CI they annotate failures on the pull request).
    reporters: [
      ...configDefaults.reporters,
      ['junit', { outputFile: '../test-results/junit/client.xml' }],
    ],
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['src/**/*.spec.ts'],
          exclude: ['src/**/*.browser.spec.{ts,tsx}'],
          setupFiles: [`${setupDir}/unit.ts`],
        },
      },
      {
        // msw/vite in worker-only mode serves mockServiceWorker.js from the
        // msw package during tests, so the worker file never has to live in
        // client/public (where it would reach the production build).
        plugins: [react(), msw({ mode: 'worker-only' })],
        // Re-bundle dependencies on every run. With a warm cache, a test that
        // imports a dependency the cache doesn't have yet makes Vite
        // re-optimise and reload mid-run, which fails that test file. A
        // cache kept between CI runs would hit it too. react-dom/client is
        // only discovered late (through testing-library), which reloaded a
        // test mid-run in most full runs: pre-bundle it up front.
        optimizeDeps: { force: true, include: ['react-dom/client'] },
        test: {
          name: 'browser',
          include: ['src/**/*.browser.spec.{ts,tsx}'],
          setupFiles: [`${setupDir}/browser.ts`],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [
              { browser: 'chromium', exclude: [webkitSpecs] },
              {
                browser: 'webkit',
                include: [webkitSpecs],
                // Input goes through Playwright's protocol and the specs share
                // the CPU with the Chromium instance: twice the default time.
                testTimeout: 30_000,
                // An iPad Pro 11 in landscape.
                viewport: { width: 1194, height: 834 },
                provider: playwright({
                  contextOptions: {
                    hasTouch: true,
                    // isMobile only adds the meta viewport, which the test
                    // iframe ignores, and takes Playwright's mouse wheel away.
                    isMobile: false,
                    deviceScaleFactor: 2,
                  },
                }),
              },
            ],
            viewport: { width: 1280, height: 800 },
            screenshotFailures: false,
            commands: browserCommands,
          },
        },
      },
    ],
  },
})
