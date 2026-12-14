#!/usr/bin/env node
// Fails when a file names the process that built the code instead of what the code does:
// decision ids, plan or contract paragraph numbers, track and milestone ids, waves, spikes,
// handoffs and change requests. A comment states its reason itself; an API document is named by
// path and heading. Architecture decision records are fine to cite ("ADR 0007",
// `docs/adr/0007-some-slug.md`): they are durable docs.
//
// Usage: node scripts/check-process-references.mjs [<path>...]
// Without paths it checks every tracked file, plus untracked files git doesn't ignore. With
// paths it checks those files and the files under those directories. Run by `npm run check`.
// Each finding prints as `path:line: pattern: text`; the exit code is 1 when there are any.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PATTERNS = [
  { id: 'decision id', regex: /\bD[0-9]{1,3}[a-z]?\b/ },
  { id: 'paragraph sign', regex: /§/ },
  { id: 'change request', regex: /\bCR-[0-9]/ },
  // Lower case or capitalised only: `WAVE` is the audio file magic, not a process word.
  {
    id: 'process word',
    regex: /\b(?:[Ww]aves?|[Mm]ilestones?|[Ss]pikes?|[Hh]andoffs?)\b/,
  },
  { id: 'milestone id', regex: /\bM[0-5]\b/ },
  // `B3` and spike ids (`C2`, `X5`), and the lower-case forms (`a1`, `a1-perf`, `p2-replace`,
  // `b3.spec.ts`); never a percent-encoded byte (`%A9`).
  {
    id: 'track id',
    regex:
      /(?<!%)\b[ABCFHPSX][0-9]\b|\b[abp][0-9]\b|\b[abcfhmps][0-9]-[a-z]|\b[abcfhmps][0-9]\.(?:spec|ts)\b/,
  },
]

// A file or directory name that starts with a track or milestone id (`a1-perf.spec.ts`,
// `m4-breadcrumb.ts`, `p2.ts`), or names a spike.
const PROCESS_NAME_SEGMENT = /^[abcdfhmps][0-9](?:[-._]|$)|spike/i

// Never checked: lockfiles and other generated output, and binaries (also caught by content).
const SKIPPED_PATHS = [
  /(?:^|\/)package-lock\.json$/,
  /(?:^|\/)composer\.lock$/,
  /\.(?:png|jpe?g|gif|webp|avif|heic|ico|zip|pdf|mp3|mp4|woff2?|ttf)$/i,
  /^docs\/media-manager\//, // Temporary process docs: remove this line when the folder is deleted.
]

// Docs that still cite the temporary process docs, skipped only when no paths are given, so a
// run on them still reports what is left. Remove this list once they are rewritten.
const PENDING_REWRITE = [
  'CLAUDE.md',
  'docs/plugin-api.md',
  'docs/server-api.md',
  'plugin/CHANGELOG.md',
]

// Matches that are not process references. Each entry applies to the files its `path` matches,
// to the given patterns only, and (with `line`) only on lines that match it.
export const ALLOWLIST = [
  {
    reason: 'The guard and its tests spell out the patterns they look for.',
    path: /^scripts\/check-process-references(?:\.test)?\.mjs$/,
  },
  {
    reason: 'SVG path data: M is "move to", A an arc (`M0 0`, `A1 1 0 0 1`).',
    path: /\.(?:svg|tsx?)$/,
    patterns: ['milestone id', 'track id'],
    line: /\bd=['"{]|<path\b/,
  },
  {
    reason: 'F-keys, named in the list of keys a shortcut may never use.',
    path: /^client\/src\//,
    patterns: ['track id'],
    line: /['"]F[0-9]{1,2}['"]/,
  },
  {
    reason:
      "The key left of 1 on the Danish layout, in the keymap's test data.",
    path: /^client\/src\//,
    patterns: ['paragraph sign'],
    line: /key: '§'/,
  },
  {
    reason:
      'Camera lens names in the sample media, where an f-number reads as a track id.',
    path: /^(?:client\/src\/media-manager\/mocks\/fake\/data\/.*\.json|shared\/fixtures\/items\.ts)$/,
    patterns: ['track id'],
    line: /\blens"?: ['"]/,
  },
  {
    reason: 'A GitHub CLI field name.',
    path: /^\.claude\/skills\/issue\/SKILL\.md$/,
    patterns: ['process word'],
    line: /--json\b/,
  },
]

const BINARY_SNIFF_BYTES = 8000

export function isSkippedPath(path) {
  return SKIPPED_PATHS.some((skipped) => skipped.test(path))
}

function isAllowed(path, patternId, line) {
  return ALLOWLIST.some(
    (entry) =>
      entry.path.test(path) &&
      (!entry.patterns || entry.patterns.includes(patternId)) &&
      (!entry.line || entry.line.test(line)),
  )
}

// Findings in one file's name and text, as { path, line, pattern, text }.
export function findProcessReferences(path, text) {
  const findings = []
  const nameSegments = path.split('/')
  if (nameSegments.some((segment) => PROCESS_NAME_SEGMENT.test(segment))) {
    findings.push({ path, line: 0, pattern: 'process name', text: path })
  }
  const lines = text.split('\n')
  lines.forEach((line, index) => {
    for (const { id, regex } of PATTERNS) {
      if (regex.test(line) && !isAllowed(path, id, line)) {
        findings.push({ path, line: index + 1, pattern: id, text: line.trim() })
      }
    }
  })
  return findings
}

export function formatFinding({ path, line, pattern, text }) {
  return `${path}:${line}: ${pattern}: ${text}`
}

function gitFiles(repoRoot) {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
  return [...new Set(output.split('\0').filter(Boolean))]
}

// Repository-relative paths for the given arguments: a file, or every listed file under a
// directory.
function selectFiles(repoRoot, allFiles, args) {
  if (args.length === 0) {
    return allFiles
  }
  const selected = new Set()
  for (const arg of args) {
    if (!existsSync(arg)) {
      throw new Error(`No such file or directory: ${arg}`)
    }
    // Real paths on both sides, so a symlinked checkout or temp directory still matches.
    const target = relative(realpathSync(repoRoot), realpathSync(resolve(arg)))
      .split(sep)
      .join('/')
    if (statSync(arg).isDirectory()) {
      const prefix = target === '' ? '' : `${target}/`
      for (const file of allFiles) {
        if (file.startsWith(prefix)) {
          selected.add(file)
        }
      }
    } else {
      selected.add(target)
    }
  }
  return [...selected]
}

function readText(absolutePath) {
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
    return null
  }
  const bytes = readFileSync(absolutePath)
  if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
    return null
  }
  return bytes.toString('utf8')
}

export function checkRepository(repoRoot, args = []) {
  const files = selectFiles(repoRoot, gitFiles(repoRoot), args)
  const findings = []
  for (const path of files.sort()) {
    if (isSkippedPath(path)) {
      continue
    }
    const text = readText(join(repoRoot, path))
    if (text === null) {
      continue
    }
    const found = findProcessReferences(path, text)
    if (args.length === 0 && PENDING_REWRITE.includes(path)) {
      // Fails once the doc is clean, so the list can't outlive its purpose.
      if (found.length === 0) {
        findings.push({
          path,
          line: 0,
          pattern: 'pending rewrite done',
          text: 'remove it from PENDING_REWRITE',
        })
      }
      continue
    }
    findings.push(...found)
  }
  return findings
}

function main() {
  const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).trim()
  let findings
  try {
    findings = checkRepository(repoRoot, process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
  for (const finding of findings) {
    console.log(formatFinding(finding))
  }
  if (findings.length > 0) {
    console.error(
      `\n${findings.length} process reference(s). State the reason instead of citing the record; see scripts/check-process-references.mjs.`,
    )
    process.exit(1)
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main()
}
