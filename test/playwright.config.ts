import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { stack } from './support/env.ts'

// The integration suite: the production image under /wp-upload/ and the stack's WordPress.
// Run it with `npm run test:integration` (it restores the seed first, then runs Playwright in
// the stack's `tests` container); arguments after `--` go to Playwright.
//
// - browser: specs that drive the app in a real browser (`*.spec.ts`);
// - api: HTTP checks against WordPress, the companion plugin and the app (`*.api.spec.ts`).
//   CI also runs this project against the oldest supported plugin release.
//
// One worker: every test shares one WordPress and its stack-wide variants. Each test sets up
// and restores what it changes. CI splits the suite with --shard.

const resultsDir = path.resolve(
  import.meta.dirname,
  '../test-results/integration',
)

export default defineConfig({
  testDir: '.',
  outputDir: path.join(resultsDir, 'artifacts'),
  globalSetup: './support/global-setup.ts',
  forbidOnly: process.env.CI === 'true',
  workers: 1,
  // A flaky test is a bug to fix, not to retry away.
  retries: 0,
  fullyParallel: true,
  reporter: [
    ['list'],
    ['junit', { outputFile: path.join(resultsDir, 'junit.xml') }],
    [
      'html',
      { outputFolder: path.join(resultsDir, 'html-report'), open: 'never' },
    ],
  ],
  use: {
    baseURL: stack.appUrl,
    // Kept for failed tests only, so a CI failure can be replayed.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'UTC',
    locale: 'en-US',
  },
  projects: [
    {
      name: 'browser',
      testMatch: /(?<!\.api)\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'api',
      testMatch: /\.api\.spec\.ts$/,
    },
  ],
})
