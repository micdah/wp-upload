// Contract tests of the companion plugin over HTTP (plugin-api.md §2.4),
// against a running stack: `dev/run test plugin-contract` (test mode, the
// built plugin) or, from the host, `npx vitest run --config plugin/vitest.config.ts`
// against this worktree's `dev/run up dev` stack. See tests/contract/support/env.ts.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { INSTALL_SENSITIVE_SPECS } from './tests/contract/install-sensitive.ts'

const pluginRoot = fileURLToPath(new URL('.', import.meta.url))
const resultsDir = process.env.WPU_SUITE_RESULTS_DIR
// `dev/run` sets it for the `mu-plugin` install; the rule for the subset is in
// tests/contract/install-sensitive.ts.
const installSensitiveOnly =
  process.env.WPU_CONTRACT_SCOPE === 'install-sensitive'
// A renamed or deleted spec must not silently drop out of the subset.
for (const spec of INSTALL_SENSITIVE_SPECS) {
  if (!existsSync(join(pluginRoot, 'tests/contract', spec))) {
    throw new Error(`install-sensitive.ts lists a missing spec: ${spec}`)
  }
}

export default defineConfig({
  root: pluginRoot,
  test: {
    include: installSensitiveOnly
      ? INSTALL_SENSITIVE_SPECS.map((spec) => `tests/contract/${spec}`)
      : ['tests/contract/**/*.spec.ts'],
    // A targeted run (`dev/run test plugin-contract -- <files>`) may pick none
    // of the subset.
    passWithNoTests: installSensitiveOnly,
    globalSetup: ['tests/contract/support/global-setup.ts'],
    // One WordPress, shared state and variants: never run files in parallel.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    hookTimeout: 120_000,
    reporters: resultsDir ? ['default', 'junit'] : ['default'],
    outputFile: resultsDir
      ? { junit: join(resultsDir, 'plugin-contract.junit.xml') }
      : undefined,
  },
})
