#!/usr/bin/env node
// Fails on any high or critical npm advisory in the lockfile, production and dev
// dependencies alike: dev dependencies build the shipped client bundle and run in CI and on
// developers' machines.
//
// Usage: node scripts/audit-dependencies.mjs [--exceptions <file>] [--registry <url>]
// (`npm run audit:deps`, `dev/run test audit`, and the Media manager workflow's static job).
//
// The audit needs the npm registry. When the registry can't answer, the check fails with exit
// code 2 and says so: it never passes without having run.
//
// Exceptions: when an advisory has no fixed version yet (no update, no `overrides` entry can
// fix it), add it to scripts/audit-exceptions.json after reviewing that the vulnerable code
// path can't be reached here:
//
//   {
//     "exceptions": [
//       {
//         "advisory": "https://github.com/advisories/GHSA-xxxx-xxxx-xxxx",
//         "package": "some-package",
//         "reason": "Why the vulnerable path can't be reached here.",
//         "reviewed": "2026-12-09",
//         "expires": "2027-01-08"
//       }
//     ]
//   }
//
// An exception lasts at most 90 days from its review. Once it expires the check fails again,
// so it is reviewed again or the dependency updated. An exception whose advisory is no longer
// reported is flagged for removal.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BLOCKING_SEVERITIES = new Set(['high', 'critical'])
const MAX_EXCEPTION_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000
const EXIT_VULNERABLE = 1
const EXIT_NOT_RUN = 2

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

function optionValue(name) {
  const index = process.argv.indexOf(name)
  return index === -1 ? null : (process.argv[index + 1] ?? null)
}

function fail(code, lines) {
  for (const line of lines) console.error(line)
  process.exit(code)
}

/** Runs `npm audit --json`; npm exits non-zero whenever it finds anything, so read stdout anyway. */
function runAudit(registry) {
  const args = ['audit', '--json', '--include=prod', '--include=dev']
  if (registry) args.push(`--registry=${registry}`)
  try {
    return execFileSync('npm', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    if (typeof error.stdout === 'string' && error.stdout.trim() !== '') {
      return error.stdout
    }
    fail(EXIT_NOT_RUN, [
      'Dependency audit did not run: npm audit gave no report.',
      String(error.stderr || error.message).trim(),
    ])
  }
}

/** The report, or a clear failure when npm couldn't get one (registry down, offline). */
function parseReport(output) {
  let report
  try {
    report = JSON.parse(output)
  } catch {
    fail(EXIT_NOT_RUN, [
      'Dependency audit did not run: npm audit answered something other than JSON.',
      output.slice(0, 2000),
    ])
  }
  if (report.error || !report.vulnerabilities || !report.metadata) {
    const reason = report.error?.summary || report.message || 'no report'
    fail(EXIT_NOT_RUN, [
      `Dependency audit did not run: the npm registry couldn't answer (${reason}).`,
      'This is not a pass. Retry once the registry is reachable.',
    ])
  }
  return report
}

/** Every high or critical advisory, once each, with the packages it affects. */
function blockingAdvisories(report) {
  const byUrl = new Map()
  for (const vulnerability of Object.values(report.vulnerabilities)) {
    for (const via of vulnerability.via) {
      if (typeof via !== 'object' || !BLOCKING_SEVERITIES.has(via.severity)) {
        continue
      }
      const advisory = byUrl.get(via.url) ?? {
        url: via.url,
        title: via.title,
        severity: via.severity,
        package: via.name,
        range: via.range,
      }
      byUrl.set(via.url, advisory)
    }
  }
  return [...byUrl.values()]
}

function readExceptions(file) {
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8'))
  return Array.isArray(parsed.exceptions) ? parsed.exceptions : []
}

/** Problems with an exception's own fields; an invalid exception excuses nothing. */
function exceptionProblems(exception, now) {
  const problems = []
  for (const field of [
    'advisory',
    'package',
    'reason',
    'reviewed',
    'expires',
  ]) {
    if (
      typeof exception[field] !== 'string' ||
      exception[field].trim() === ''
    ) {
      problems.push(`missing "${field}"`)
    }
  }
  const reviewed = Date.parse(exception.reviewed)
  const expires = Date.parse(exception.expires)
  if (Number.isNaN(reviewed) || Number.isNaN(expires)) {
    problems.push('"reviewed" and "expires" must be dates (YYYY-MM-DD)')
    return problems
  }
  if (expires - reviewed > MAX_EXCEPTION_DAYS * DAY_MS) {
    problems.push(`lasts more than ${MAX_EXCEPTION_DAYS} days from its review`)
  }
  if (expires < now) {
    problems.push(`expired on ${exception.expires}: review it again or update`)
  }
  return problems
}

function main() {
  const exceptionsFile =
    optionValue('--exceptions') ??
    join(repoRoot, 'scripts/audit-exceptions.json')
  const report = parseReport(runAudit(optionValue('--registry')))
  const advisories = blockingAdvisories(report)
  const now = Date.now()

  const errors = []
  const accepted = new Map()
  for (const exception of readExceptions(exceptionsFile)) {
    const problems = exceptionProblems(exception, now)
    if (problems.length > 0) {
      errors.push(
        `Exception for ${exception.advisory ?? '?'}: ${problems.join('; ')}.`,
      )
    } else {
      accepted.set(exception.advisory, exception)
    }
  }

  const reported = new Set(advisories.map((advisory) => advisory.url))
  for (const url of accepted.keys()) {
    if (!reported.has(url)) {
      console.warn(`Exception for ${url} is no longer needed: remove it.`)
    }
  }

  for (const advisory of advisories) {
    const exception = accepted.get(advisory.url)
    if (exception) {
      console.warn(
        `Excepted until ${exception.expires}: ${advisory.severity} ${advisory.package} ${advisory.range}, ${advisory.title} (${advisory.url}).`,
      )
      continue
    }
    errors.push(
      `${advisory.severity} ${advisory.package} ${advisory.range}: ${advisory.title} (${advisory.url})`,
    )
  }

  const counts = report.metadata.vulnerabilities
  console.log(
    `npm audit: ${counts.critical} critical, ${counts.high} high, ${counts.moderate} moderate, ${counts.low} low across ${report.metadata.dependencies.total} dependencies.`,
  )
  if (errors.length > 0) {
    fail(EXIT_VULNERABLE, [
      'Dependency audit failed:',
      ...errors.map((line) => `  - ${line}`),
      'Update the dependency (or add an `overrides` entry), or, only when no fix exists, add a reviewed, time-limited exception as scripts/audit-dependencies.mjs describes.',
    ])
  }
  console.log('No high or critical advisory without a fix.')
}

main()
