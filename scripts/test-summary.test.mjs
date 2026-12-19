// node --test 'scripts/*.test.mjs' (run by `npm run test:scripts`).

import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  duration,
  parseJUnit,
  readSuites,
  renderSummary,
} from './test-summary.mjs'

const vitest = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="3" failures="1" errors="0" time="0.5">
  <testsuite name="src/a.spec.ts" tests="3" time="0.4">
    <testcase classname="src/a.spec.ts" name="group &gt; passes" time="0.1">
    </testcase>
    <testcase classname="src/a.spec.ts" name="group &gt; fails" time="0.2">
      <failure message="expected 1 to be 2" type="AssertionError">
AssertionError: expected 1 to be 2 &lt;- here
      </failure>
    </testcase>
    <testcase classname="src/a.spec.ts" name="is skipped" time="0">
      <skipped/>
    </testcase>
  </testsuite>
</testsuites>`

const playwright = `<testsuites id="" name="" tests="1" failures="1" skipped="0" errors="0" time="12.5">
<testsuite name="folders/folders.spec.ts" timestamp="" hostname="browser" tests="1" time="9">
<testcase name="moves media" classname="folders/folders.spec.ts" time="9">
<failure message="folders.spec.ts:3:1 moves media" type="FAILURE">
<![CDATA[  Error: expect(locator).toBeVisible() failed\u001b[2m <- dim\u001b[22m]]>
</failure>
</testcase>
</testsuite>
</testsuites>`

const nodeTest = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
\t<testsuite name="guard" time="0.010" disabled="0" errors="0" tests="1" failures="0" skipped="0" hostname="h">
\t\t<testcase name="finds a track id" time="0.002" classname="test"/>
\t</testsuite>
\t<testcase name="pins the image version" time="0.001" classname="test" file="/repo/scripts/a.test.mjs"/>
</testsuites>`

function test(name, outcome, seconds, message) {
  return {
    file: 'folders/folders.spec.ts',
    name,
    outcome,
    seconds,
    ...(message === undefined ? {} : { message }),
  }
}

const passing = {
  label: 'Server',
  run: {
    seconds: 1.25,
    cases: [test('a', 'passed', 0.1), test('b | c', 'skipped', 0)],
  },
}

describe('parseJUnit', () => {
  it('reads Vitest reports', () => {
    const run = parseJUnit(vitest, '/repo')
    assert.equal(run.seconds, 0.5)
    assert.deepEqual(
      run.cases.map((testCase) => [testCase.name, testCase.outcome]),
      [
        ['group > passes', 'passed'],
        ['group > fails', 'failed'],
        ['is skipped', 'skipped'],
      ],
    )
    assert.equal(run.cases[0]?.file, 'src/a.spec.ts')
    assert.equal(
      run.cases[1]?.message,
      'AssertionError: expected 1 to be 2 <- here',
    )
  })

  it('reads Playwright reports, without terminal colour codes', () => {
    const run = parseJUnit(playwright, '/repo')
    assert.equal(run.seconds, 12.5)
    assert.equal(run.cases[0]?.outcome, 'failed')
    assert.equal(
      run.cases[0]?.message,
      'Error: expect(locator).toBeVisible() failed <- dim',
    )
  })

  it('reads node:test reports, with file paths relative to the repository', () => {
    const run = parseJUnit(nodeTest, '/repo')
    assert.deepEqual(
      run.cases.map((testCase) => testCase.name),
      ['finds a track id', 'pins the image version'],
    )
    assert.equal(run.cases[1]?.file, 'scripts/a.test.mjs')
    // No total on the root: the tests' sum, not the first suite's time.
    assert.equal(run.seconds, 0.003)
  })

  it('reads attribute values holding `>`, which node:test leaves unescaped', () => {
    const xml = `<testsuites>
<testcase name="maps a -> b" time="1" classname="x > y"/>
<testcase name="fails" time="2" classname="test"><failure type="testCodeFailure" message="1 > 2">boom</failure></testcase>
<testcase name="top level -> x" time="3" classname="test"/>
</testsuites>`
    const run = parseJUnit(xml, '/repo')
    assert.deepEqual(
      run.cases.map((testCase) => [testCase.name, testCase.outcome]),
      [
        ['maps a -> b', 'passed'],
        ['fails', 'failed'],
        ['top level -> x', 'passed'],
      ],
    )
    assert.equal(run.cases[1]?.message, 'boom')
  })

  it('falls back to the sum of the tests without a total time', () => {
    const xml =
      '<testsuites><testcase name="a" time="1"/><testcase name="b" time="2"/></testsuites>'
    assert.equal(parseJUnit(xml, '/repo').seconds, 3)
  })
})

describe('renderSummary', () => {
  it('totals each suite', () => {
    const summary = renderSummary([passing])
    assert.ok(summary.includes('| ✅ Server | 1 | 0 | 1 | 1.3 s |'))
    assert.ok(!summary.includes('### Failed tests'))
  })

  it('marks a suite that left no report', () => {
    const summary = renderSummary([{ label: 'Integration API 1/2', run: null }])
    assert.ok(
      summary.includes('| ⚠️ Integration API 1/2 | – | – | – | no report |'),
    )
  })

  it('shows each failure with its error', () => {
    const failing = {
      label: 'Integration browser 1/2',
      run: {
        seconds: 3,
        cases: [test('breaks', 'failed', 3, 'Error: boom\n  at line 1')],
      },
    }
    const summary = renderSummary([failing])
    assert.ok(
      summary.includes('| ❌ Integration browser 1/2 | 0 | 1 | 0 | 3.0 s |'),
    )
    assert.ok(
      summary.includes(
        '**Integration browser 1/2:** folders/folders.spec.ts › breaks\n\n```\nError: boom\n  at line 1\n```',
      ),
    )
  })

  it('keeps a long error short and its backticks fenced', () => {
    const message = Array.from(
      { length: 30 },
      (_, line) => `line ${line} \`\`\``,
    ).join('\n')
    const summary = renderSummary([
      {
        label: 'Server',
        run: { seconds: 1, cases: [test('long', 'failed', 1, message)] },
      },
    ])
    assert.ok(summary.includes('````\nline 0 ```'))
    assert.ok(
      summary.includes('line 19 ```\n… 10 more lines in the job log\n````'),
    )
    assert.ok(!summary.includes('line 20 '))
  })

  it('lists the slowest tests first, at most five', () => {
    const run = {
      seconds: 20,
      cases: [1, 7, 3, 9, 2, 5].map((seconds) =>
        test(`takes ${seconds}`, 'passed', seconds),
      ),
    }
    const summary = renderSummary([{ label: 'Integration', run }])
    const slowest = summary.slice(summary.indexOf('### Slowest tests'))
    assert.ok(slowest.indexOf('takes 9') < slowest.indexOf('takes 7'))
    assert.ok(
      !slowest.slice(0, slowest.indexOf('<details>')).includes('takes 1 '),
    )
  })

  it('lists every test in a collapsed section, escaping table cells', () => {
    const summary = renderSummary([passing])
    assert.ok(summary.includes('<summary>All 2 tests</summary>'))
    assert.ok(
      summary.includes('| ⏭️ | folders/folders.spec.ts › b \\| c | 0.0 s |'),
    )
  })

  it('shows at most 50 failures, and cuts very long error lines', () => {
    const cases = Array.from({ length: 60 }, (_, index) =>
      test(`breaks ${index}`, 'failed', 1, `${'x'.repeat(400)}\nsecond line`),
    )
    const summary = renderSummary([
      { label: 'Integration', run: { seconds: 60, cases } },
    ])
    assert.ok(summary.includes('breaks 49\n'))
    assert.ok(!summary.includes('breaks 50\n'))
    assert.ok(summary.includes('… 10 more failed tests'))
    assert.ok(summary.includes(`${'x'.repeat(300)} …\nsecond line`))
  })

  it('shows HTML in test names as text', () => {
    const summary = renderSummary([
      {
        label: 'Server',
        run: {
          seconds: 1,
          cases: [test('renders <Title> & more', 'failed', 1, 'boom')],
        },
      },
    ])
    assert.ok(summary.includes('renders &lt;Title> &amp; more'))
    assert.ok(!summary.includes('<Title>'))
  })

  it('cuts a page that is still too large, and says so', () => {
    const cases = Array.from({ length: 50 }, (_, index) =>
      test(`breaks ${index} ü`, 'failed', 1, 'ü'.repeat(250)),
    )
    const summary = renderSummary(
      [{ label: 'Integration', run: { seconds: 1, cases } }],
      2_000,
    )
    assert.ok(Buffer.byteLength(summary) <= 2_001)
    assert.ok(summary.includes('The summary was cut here'))
    assert.ok(!summary.includes('\uFFFD'))
  })

  it('leaves out the list of every test when the page would grow too large', () => {
    const summary = renderSummary([passing], 450)
    assert.ok(summary.includes('| ✅ Server | 1 | 0 | 1 | 1.3 s |'))
    assert.ok(!summary.includes('<details>'))
    assert.ok(summary.includes('the `junit-*` artifacts hold it'))
  })
})

describe('readSuites', () => {
  it('reads each labelled report, and marks a missing one', () => {
    const directory = mkdtempSync(join(tmpdir(), 'test-summary-'))
    const report = join(directory, 'server.xml')
    writeFileSync(report, vitest)
    const suites = readSuites(
      [`Server=${report}`, `Client=${join(directory, 'missing.xml')}`],
      '/repo',
    )
    assert.equal(suites[0]?.run?.cases.length, 3)
    assert.deepEqual(suites[1], { label: 'Client', run: null })
  })

  it('refuses an argument without a label', () => {
    assert.throws(
      () => readSuites(['report.xml'], '/repo'),
      /Expected "<label>=<junit.xml>"/,
    )
  })
})

describe('duration', () => {
  it('uses seconds below a minute, then minutes', () => {
    assert.equal(duration(0.04), '0.0 s')
    assert.equal(duration(59.9), '59.9 s')
    assert.equal(duration(125), '2 min 5 s')
  })
})
