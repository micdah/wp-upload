// node --test 'scripts/*.test.mjs' (run by `dev/run test unit`).

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ALLOWLIST,
  findProcessReferences,
  formatFinding,
  isSkippedPath,
} from './check-process-references.mjs'

const GUARD = join(
  dirname(fileURLToPath(import.meta.url)),
  'check-process-references.mjs',
)

function patternsIn(path, text) {
  return findProcessReferences(path, text).map((finding) => finding.pattern)
}

describe('process references in text', () => {
  const caught = [
    ['decision id', '// Undo outlives its toast (D109).'],
    ['decision id', '// The old page goes (D1c).'],
    ['decision id', 'see D12 and D30'],
    ['paragraph sign', '// as plan §7.15 says'],
    ['change request', '// CR-6 moved the output'],
    ['process word', '// lifted from the spike'],
    ['process word', '// Spikes only: a fake store'],
    ['process word', "describe('inspector, wave A', () => {"],
    ['process word', '// built in milestone four'],
    ['process word', '// see the handoff'],
    ['milestone id', '// the M0 scaffold'],
    ['milestone id', '(M4-wave-B, "Overlaps")'],
    ['track id', '// Track B3 owns this'],
    ['track id', '(H4 grant)'],
    ['track id', '// spike C2'],
    ['track id', "test.describe('A1 grid')"],
    ['track id', 'WPU_PERF=1 runs a1-perf alone'],
    ['track id', "const title = 'p2-replace-source'"],
    ['track id', "import { steps } from '../support/b3.ts'"],
    ['track id', 'mock/a1.spec.ts'],
    ['track id', '"a grid file maps to client, a1 + slice"'],
    ['track id', '`X5: include= of 100 tiles`'],
  ]
  for (const [pattern, line] of caught) {
    it(`catches ${pattern}: ${line}`, () => {
      assert.ok(patternsIn('client/src/example.ts', line).includes(pattern))
    })
  }

  const passed = [
    'See ADR 0007 for why.',
    'ADRs 0003 and 0010 record the reasoning.',
    'docs/adr/0014-some-slug.md',
    'See docs/plugin-api.md, "Replace".',
    "const magic = 'WAVE'",
    'a waveform of the audio',
    "filename*=UTF-8''caf%C3%A9.jpg",
    '<Title order={1}>Library</Title> and an h1 heading',
    '3D and 2D views',
    'Ctrl/Cmd+Z',
    'const slice = rows.slice(0, 10)',
  ]
  for (const line of passed) {
    it(`passes: ${line}`, () => {
      assert.deepEqual(patternsIn('client/src/example.ts', line), [])
    })
  }

  it('reports the line number and the trimmed text', () => {
    const [finding] = findProcessReferences(
      'server/src/a.ts',
      'const a = 1\n  // see D42\n',
    )
    assert.equal(
      formatFinding(finding),
      'server/src/a.ts:2: decision id: // see D42',
    )
  })
})

describe('process names in paths', () => {
  const caught = [
    'e2e/mock/a1-perf.spec.ts',
    'e2e/mock/m4-feel-downloads.spec.ts',
    'e2e/support/b3.ts',
    'plugin/tests/contract/support/p2.ts',
    'client/src/media-manager/mocks/spikes/collection-payload.ts',
    'client/src/media-manager/test/spike-helpers.ts',
  ]
  for (const path of caught) {
    it(`catches ${path}`, () => {
      assert.ok(patternsIn(path, '').includes('process name'))
    })
  }

  const passed = [
    'e2e/mock/grid.perf.spec.ts',
    'e2e/support/trash.ts',
    'docs/adr/0014-some-slug.md',
  ]
  for (const path of passed) {
    it(`passes ${path}`, () => {
      assert.deepEqual(patternsIn(path, ''), [])
    })
  }
})

describe('the allowlist', () => {
  const allowed = [
    [
      'scripts/check-process-references.mjs',
      '// decision ids (D12), § and the M0 forms',
    ],
    ['scripts/check-process-references.test.mjs', "['decision id', 'see D12']"],
    [
      'client/src/media-manager/mocks/routes/files.ts',
      '`<path d="M0 90 L1 2 Z" />`',
    ],
    ['dev/fixtures/sample.svg', '<path d="M0 0 A1 1 0 0 1 2 2"/>'],
    ['client/src/media-manager/test/keyboard.ts', "  F5: 'F5',"],
    [
      'client/src/media-manager/test/keyboard.ts',
      "  { code: 'Backquote', key: '§', shift: true },",
    ],
    [
      'client/src/media-manager/mocks/fake/data/media.json',
      '      "lens": "XF 23mm F1.4 R LM WR",',
    ],
    ['shared/fixtures/items.ts', "      lens: 'FE 24-70mm F2.8 GM II',"],
    [
      '.claude/skills/issue/SKILL.md',
      'gh issue view <N> --json number,title,milestone,url',
    ],
  ]
  for (const [path, line] of allowed) {
    it(`passes ${path}: ${line}`, () => {
      assert.deepEqual(patternsIn(path, line), [])
    })
  }

  it('gives every entry a reason', () => {
    for (const entry of ALLOWLIST) {
      assert.ok(entry.reason.length > 10)
    }
  })

  it('keeps an entry to its lines and patterns', () => {
    assert.ok(
      patternsIn(
        'client/src/media-manager/mocks/routes/files.ts',
        '// the M0 scaffold',
      ).length > 0,
    )
    assert.ok(
      patternsIn('client/src/media-manager/test/keyboard.ts', '// F5 and D12')
        .length > 0,
    )
  })
})

describe('skipped paths', () => {
  for (const path of [
    'package-lock.json',
    'plugin/composer.lock',
    'docs/screenshot.png',
    // Remove with the docs/media-manager/ skip line.
    'docs/media-manager/tracks/H7.md',
  ]) {
    it(`skips ${path}`, () => {
      assert.ok(isSkippedPath(path))
    })
  }

  it('checks the durable docs', () => {
    assert.ok(!isSkippedPath('docs/plugin-api.md'))
    assert.ok(!isSkippedPath('README.md'))
  })
})

describe('the command', () => {
  function makeRepository(files) {
    const root = mkdtempSync(join(tmpdir(), 'process-references-'))
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    execFileSync('git', ['init', '--quiet'], { cwd: root })
    execFileSync('git', ['add', '.'], { cwd: root })
    return root
  }

  function runGuard(root, args = []) {
    return spawnSync(process.execPath, [GUARD, ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  }

  it('exits 1 and prints path:line: pattern: text for each finding', (t) => {
    const root = makeRepository({
      'src/a.ts': 'export const a = 1 // see D42\n',
      'src/b.ts': 'export const b = 2\n',
      // Remove with the docs/media-manager/ skip line.
      'docs/media-manager/plan.md': 'D1 and §2\n',
    })
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const result = runGuard(root)
    assert.equal(result.status, 1)
    assert.equal(
      result.stdout,
      'src/a.ts:1: decision id: export const a = 1 // see D42\n',
    )
  })

  it('exits 0 when nothing is found, and checks only the given paths', (t) => {
    const root = makeRepository({
      'src/a.ts': 'export const a = 1 // see D42\n',
      'docs/adr/0001-example.md': '# Example\n\nSee ADR 0002.\n',
      'docs/notes.md': 'See ADR 0001.\n',
    })
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const result = runGuard(root, [join(root, 'docs')])
    assert.equal(result.status, 0, result.stdout)
    assert.equal(result.stdout, '')
    writeFileSync(join(root, 'docs/notes.md'), 'See D7.\n')
    const changed = runGuard(root, [join(root, 'docs')])
    assert.equal(changed.stdout, 'docs/notes.md:1: decision id: See D7.\n')
  })

  it('exits 2 on a path that does not exist', (t) => {
    const root = makeRepository({ 'a.ts': 'export {}\n' })
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const result = runGuard(root, [join(root, 'missing')])
    assert.equal(result.status, 2)
    assert.match(result.stderr, /No such file or directory/)
  })

  it('checks untracked files git does not ignore', (t) => {
    const root = makeRepository({ '.gitignore': 'ignored/\n' })
    t.after(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, 'ignored'))
    writeFileSync(join(root, 'ignored/x.ts'), '// D1\n')
    writeFileSync(join(root, 'new.ts'), '// a spike\n')
    const result = runGuard(root)
    assert.equal(result.stdout, 'new.ts:1: process word: // a spike\n')
  })

  it('skips the docs awaiting a rewrite only in a whole-repository run', (t) => {
    const root = makeRepository({ 'docs/plugin-api.md': '## Routes (§5)\n' })
    t.after(() => rmSync(root, { recursive: true, force: true }))
    assert.equal(runGuard(root).status, 0)
    writeFileSync(join(root, 'docs/plugin-api.md'), '## Routes\n')
    assert.equal(
      runGuard(root).stdout,
      'docs/plugin-api.md:0: pending rewrite done: remove it from PENDING_REWRITE\n',
    )
    writeFileSync(join(root, 'docs/plugin-api.md'), '## Routes (§5)\n')
    const named = runGuard(root, [join(root, 'docs/plugin-api.md')])
    assert.equal(
      named.stdout,
      'docs/plugin-api.md:1: paragraph sign: ## Routes (§5)\n',
    )
  })
})
