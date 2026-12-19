import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', '../shared/**/*.spec.ts'],
    exclude: configDefaults.exclude,
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    restoreMocks: true,
    // CI's test summary reads the JUnit reports (scripts/test-summary.mjs).
    // Vitest's own defaults first (in CI they annotate failures on the pull request).
    reporters: [
      ...configDefaults.reporters,
      ['junit', { outputFile: '../test-results/junit/server.xml' }],
    ],
  },
})
