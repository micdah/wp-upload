import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The library modules import each other (cache → pluginClient → errors, jobs
// → errors). A cycle among them is only safe while no module touches a
// binding of another one at load time before it is initialised, or loading
// throws e.g. "Cannot access 'revObserver' before initialization". Which
// module loads first decides the order, so each one is loaded as the entry of
// a fresh Node process: the integration suite's in-process specs
// (test/support/server-in-process.ts) start from library modules, the server
// from index.ts.

const serverDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
)

const ENTRIES = [
  'src/lib/library/pluginClient.ts',
  'src/lib/library/cache.ts',
  'src/lib/library/errors.ts',
  'src/lib/library/jobs.ts',
  'src/lib/library/normalise/items.ts',
  'src/lib/uploadResume.ts',
  'src/routes/library/index.ts',
  'src/app.ts',
]

describe('library module load order', () => {
  it.each(ENTRIES)('loads with %s as the entry module', (entry) => {
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(`./${entry}`)}); console.log('loaded')`,
      ],
      {
        cwd: serverDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          WP_URL: 'https://example.invalid',
          WP_USERNAME: 'module-order',
          WP_APP_PASSWORD: 'module-order',
          AUTH_USERNAME: 'module-order',
          AUTH_PASSWORD: 'module-order',
        },
      },
    )
    expect(output.trim()).toBe('loaded')
  })
})
