// One test summary for a GitHub Actions run's page, from the JUnit reports every suite writes
// (Vitest, node:test and Playwright). Only Node's own modules, so CI's summary job needs no
// `npm ci`.
//
// Usage: node scripts/test-summary.mjs "<label>=<junit.xml>" ...
// Prints Markdown; CI appends it to $GITHUB_STEP_SUMMARY. A missing file shows as "no report".

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** @typedef {'passed' | 'failed' | 'skipped'} Outcome */
/** @typedef {{ file: string, name: string, outcome: Outcome, seconds: number, message?: string }} TestCase */
/** @typedef {{ cases: TestCase[], seconds: number }} TestRun */
/** @typedef {{ label: string, run: TestRun | null }} Suite */

const ICONS = { passed: '✅', failed: '❌', skipped: '⏭️' }
const SLOWEST = 5
const ERROR_LINES = 20
const ERROR_LINE_CHARACTERS = 300
const SHOWN_FAILURES = 50
// GitHub drops a step summary over 1 MiB, so the page stays below it: the full list goes first,
// and failures, error lines and, as a last resort, the page itself are cut.
export const SUMMARY_BYTES_LIMIT = 900_000
// node:test leaves `>` unescaped in attribute values, so tags are matched attribute by attribute.
const ATTRIBUTES = String.raw`((?:\s+[\w:-]+="[^"]*")*)\s*`
const TESTCASE_PATTERN = new RegExp(
  `<testcase\\b${ATTRIBUTES}(?:\\/>|>([\\s\\S]*?)<\\/testcase>)`,
  'g',
)
const FAILURE_PATTERN = new RegExp(
  `<(failure|error)\\b${ATTRIBUTES}(?:\\/>|>([\\s\\S]*?)<\\/\\1>)`,
)

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (entity, code) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(code.slice(2), 16))
    }
    if (code.startsWith('#')) {
      return String.fromCodePoint(Number.parseInt(code.slice(1), 10))
    }
    return ENTITIES[code] ?? entity
  })
}

function attributes(tag) {
  const found = {}
  for (const [, key, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) {
    found[key] = decode(value)
  }
  return found
}

function bodyText(body) {
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(body)
  const text = cdata?.[1] ?? decode(body)
  // Terminal colour codes some runners leave in their messages.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matches ANSI escapes
  return text.replace(/\u001b\[[0-9;]*m/g, '').trim()
}

function relativePath(path, root) {
  const prefix = root.endsWith('/') ? root : `${root}/`
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

/** @returns {TestCase} */
function testCase(tag, body, root) {
  const attrs = attributes(tag)
  const failure = FAILURE_PATTERN.exec(body)
  /** @type {Outcome} */
  let outcome = 'passed'
  let message
  if (failure !== null) {
    outcome = 'failed'
    message =
      bodyText(failure[3] ?? '') || attributes(failure[2] ?? '').message || ''
  } else if (/<skipped\b/.test(body)) {
    outcome = 'skipped'
  }
  return {
    file: relativePath(attrs.file ?? attrs.classname ?? '', root),
    name: attrs.name ?? '',
    outcome,
    seconds: Number.parseFloat(attrs.time ?? '0') || 0,
    ...(message === undefined ? {} : { message }),
  }
}

/**
 * Reads a JUnit XML report.
 * @returns {TestRun}
 */
export function parseJUnit(xml, root) {
  const cases = []
  for (const match of xml.matchAll(TESTCASE_PATTERN)) {
    cases.push(testCase(match[1] ?? '', match[2] ?? '', root))
  }
  // The root's total time; node:test's root has none, and an inner suite's would undercount.
  const total =
    /<testsuites\b[^>]*?\stime="([^"]*)"/.exec(xml) ??
    /^\s*(?:<\?xml[^>]*>\s*)?<testsuite\b[^>]*?\stime="([^"]*)"/.exec(xml)
  const summed = cases.reduce((sum, test) => sum + test.seconds, 0)
  const seconds = total?.[1] === undefined ? summed : Number(total[1])
  return { cases, seconds: Number.isFinite(seconds) ? seconds : summed }
}

function count(run, outcome) {
  return run.cases.filter((test) => test.outcome === outcome).length
}

export function duration(seconds) {
  if (seconds < 60) {
    return `${seconds.toFixed(1)} s`
  }
  const minutes = Math.floor(seconds / 60)
  return `${minutes} min ${Math.round(seconds - minutes * 60)} s`
}

/** Keeps text from breaking a Markdown table cell. */
function cell(text) {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

/** GitHub renders HTML in a summary; a test name such as `<Title>` must show as text. */
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
}

function testTitle(test) {
  const title = test.file === '' ? test.name : `${test.file} › ${test.name}`
  return escapeHtml(title)
}

function totals(suites) {
  const rows = suites.map((suite) => {
    if (suite.run === null) {
      return `| ⚠️ ${cell(suite.label)} | – | – | – | no report |`
    }
    const failed = count(suite.run, 'failed')
    const icon = failed > 0 ? ICONS.failed : ICONS.passed
    return `| ${icon} ${cell(suite.label)} | ${count(suite.run, 'passed')} | ${failed} | ${count(suite.run, 'skipped')} | ${duration(suite.run.seconds)} |`
  })
  return [
    '| Suite | Passed | Failed | Skipped | Time |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows,
  ].join('\n')
}

/** A fence longer than any backtick run in the text, so the text can't close it. */
function codeBlock(text) {
  const longest = Math.max(
    2,
    ...[...text.matchAll(/`+/g)].map((match) => match[0].length),
  )
  const fence = '`'.repeat(longest + 1)
  return `${fence}\n${text}\n${fence}`
}

function shortLine(line) {
  if (line.length <= ERROR_LINE_CHARACTERS) {
    return line
  }
  return `${line.slice(0, ERROR_LINE_CHARACTERS)} …`
}

function failures(suites) {
  const failed = suites.flatMap((suite) =>
    (suite.run?.cases ?? [])
      .filter((test) => test.outcome === 'failed')
      .map((test) => ({ suite: suite.label, test })),
  )
  if (failed.length === 0) {
    return ''
  }
  const sections = failed.slice(0, SHOWN_FAILURES).map(({ suite, test }) => {
    const lines = (test.message ?? '').split('\n')
    const shown = lines.slice(0, ERROR_LINES).map(shortLine)
    if (lines.length > ERROR_LINES) {
      shown.push(`… ${lines.length - ERROR_LINES} more lines in the job log`)
    }
    return `**${suite}:** ${testTitle(test)}\n\n${codeBlock(shown.join('\n'))}`
  })
  if (failed.length > SHOWN_FAILURES) {
    sections.push(
      `… ${failed.length - SHOWN_FAILURES} more failed tests; the \`junit-*\` artifacts hold them.`,
    )
  }
  return `### Failed tests\n\n${sections.join('\n\n')}`
}

function slowest(suites) {
  const top = suites
    .flatMap((suite) =>
      (suite.run?.cases ?? []).map((test) => ({ suite: suite.label, test })),
    )
    .sort((a, b) => b.test.seconds - a.test.seconds)
    .slice(0, SLOWEST)
  if (top.length === 0) {
    return ''
  }
  const rows = top.map(
    ({ suite, test }) =>
      `| ${cell(testTitle(test))} | ${cell(suite)} | ${duration(test.seconds)} |`,
  )
  return [
    '### Slowest tests',
    '',
    '| Test | Suite | Time |',
    '| --- | --- | ---: |',
    ...rows,
  ].join('\n')
}

function everyTest(suites) {
  const total = suites.reduce(
    (sum, suite) => sum + (suite.run?.cases.length ?? 0),
    0,
  )
  if (total === 0) {
    return ''
  }
  const tables = suites
    .filter((suite) => suite.run !== null && suite.run.cases.length > 0)
    .map((suite) => {
      const rows = suite.run.cases.map(
        (test) =>
          `| ${ICONS[test.outcome]} | ${cell(testTitle(test))} | ${duration(test.seconds)} |`,
      )
      return [
        `#### ${suite.label}`,
        '',
        '| | Test | Time |',
        '| --- | --- | ---: |',
        ...rows,
      ].join('\n')
    })
  return `<details>\n<summary>All ${total} tests</summary>\n\n${tables.join('\n\n')}\n\n</details>`
}

/**
 * The test summary shown on a GitHub Actions run's page.
 * @param {Suite[]} suites
 */
export function renderSummary(suites, bytesLimit = SUMMARY_BYTES_LIMIT) {
  const parts = ['## Tests', totals(suites), failures(suites), slowest(suites)]
  const list = everyTest(suites)
  const withList = [...parts, list].filter((part) => part !== '').join('\n\n')
  if (Buffer.byteLength(withList) <= bytesLimit) {
    return `${withList}\n`
  }
  const note =
    'The list of every test is too long for this page; the `junit-*` artifacts hold it.'
  const withoutList = [...parts, note]
    .filter((part) => part !== '')
    .join('\n\n')
  return `${cutToBytes(withoutList, bytesLimit)}\n`
}

/** The last resort: a page still too large is cut, with a note saying so. */
function cutToBytes(text, bytesLimit) {
  if (Buffer.byteLength(text) <= bytesLimit) {
    return text
  }
  const note =
    '\n\n… The summary was cut here; the `junit-*` artifacts hold every result.'
  const kept = Buffer.from(text).subarray(
    0,
    bytesLimit - Buffer.byteLength(note),
  )
  // A cut through a multi-byte character decodes to U+FFFD; drop it.
  return `${kept.toString('utf8').replace(/\uFFFD$/, '')}${note}`
}

/** Reads the `<label>=<junit.xml>` arguments. */
export function readSuites(argumentsList, root) {
  return argumentsList.map((argument) => {
    const separator = argument.lastIndexOf('=')
    if (separator < 1) {
      throw new Error(`Expected "<label>=<junit.xml>", got "${argument}"`)
    }
    const label = argument.slice(0, separator)
    const path = argument.slice(separator + 1)
    if (!existsSync(path)) {
      return { label, run: null }
    }
    return { label, run: parseJUnit(readFileSync(path, 'utf8'), root) }
  })
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.stdout.write(
    renderSummary(readSuites(process.argv.slice(2), process.cwd())),
  )
}
