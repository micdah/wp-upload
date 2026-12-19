#!/usr/bin/env node
// Builds the oldest supported release of the companion plugin and prints the built plugin
// directory, for the stack to install instead of the current build:
//
//   export WPU_PLUGIN_DIR=$(node plugin/scripts/build-oldest.mjs)
//   npm run stack:up && npm run test:integration -- --project=api
//
// Every dev/seed.sh run (test:integration starts with one) must see WPU_PLUGIN_DIR, or it puts
// the current build back.
//
// The oldest supported release is the oldest `plugin-v*` tag whose WPU_API meets the server's
// PLUGIN_API_REQUIRED (server/src/routes/library/bootstrap.ts), so raising minMinor raises it
// too. WPU_PLUGIN_OLDEST_REF names a ref to build instead. When no release qualifies, the
// current source is the oldest supported build. Needs the tags (a full clone in CI).
//
// The tag's `plugin/` is extracted to dev/.build/plugin-oldest/ and built with that tag's own
// build script. Progress goes to stderr; stdout carries only the directory, relative to the
// repo root.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUILD_ROOT = join(REPO_ROOT, 'dev', '.build', 'plugin-oldest')
const ENTRY_PATH = 'plugin/wp-upload-companion/wp-upload-companion.php'
const REQUIREMENT_PATH = 'server/src/routes/library/bootstrap.ts'
const DIST_PATH = 'plugin/dist/wp-upload-companion'

/** `{ major, minMinor }` from the server's `PLUGIN_API_REQUIRED` declaration. */
export function parseRequiredApi(source) {
  const declaration = source.match(/PLUGIN_API_REQUIRED\s*=\s*\{([^}]*)\}/)
  const major = declaration?.[1].match(/major:\s*(\d+)/)
  const minMinor = declaration?.[1].match(/minMinor:\s*(\d+)/)
  if (!major || !minMinor) {
    throw new Error(
      `Could not read PLUGIN_API_REQUIRED = { major, minMinor } from ${REQUIREMENT_PATH}.`,
    )
  }
  return { major: Number(major[1]), minMinor: Number(minMinor[1]) }
}

/** The `WPU_API` level (`'1.2'`) a plugin entry file declares, or null. */
export function parsePluginApi(source) {
  return source.match(/^const WPU_API\s*=\s*'(\d+\.\d+)'/m)?.[1] ?? null
}

/** Orders `plugin-v1.9.0` before `plugin-v1.10.0`, as version numbers, not text. */
export function compareTags(left, right) {
  const parts = (tag) => tag.replace(/^plugin-v/, '').split(/[.-]/)
  const leftParts = parts(left)
  const rightParts = parts(right)
  for (
    let index = 0;
    index < Math.max(leftParts.length, rightParts.length);
    index++
  ) {
    const difference =
      (Number(leftParts[index]) || 0) - (Number(rightParts[index]) || 0)
    if (difference !== 0) {
      return difference
    }
  }
  return 0
}

function meetsRequirement(api, required) {
  const [major, minor] = api.split('.').map(Number)
  return major === required.major && minor >= required.minMinor
}

/**
 * The oldest release (`{ tag, api }`, api null when the tag's entry file declares none) whose
 * API meets `required`, or null when none does. `override` wins when set.
 */
export function oldestSupportedTag(releases, required, override) {
  if (override) {
    return override
  }
  const supported = releases
    .filter(
      (release) =>
        release.api !== null && meetsRequirement(release.api, required),
    )
    .sort((left, right) => compareTags(left.tag, right.tag))
  return supported[0]?.tag ?? null
}

function git(args, options = {}) {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], {
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  })
}

// A tag without the entry file (before the plugin existed) has no API level.
function apiAtTag(tag) {
  try {
    const source = git(['show', `${tag}:${ENTRY_PATH}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return parsePluginApi(source)
  } catch {
    return null
  }
}

function releases() {
  const tags = git(['tag', '--list', 'plugin-v*'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
  return tags.map((tag) => ({ tag, api: apiAtTag(tag) }))
}

// Runs a build script with its output on stderr, so stdout stays the directory alone.
function runBuild(script) {
  execFileSync(process.execPath, [script], { stdio: ['ignore', 2, 2] })
}

// The tag's own build script, run in place: its imports (fflate) resolve from the repo's
// node_modules, because dev/.build is inside the repo.
function buildTag(ref) {
  rmSync(BUILD_ROOT, { recursive: true, force: true })
  mkdirSync(BUILD_ROOT, { recursive: true })
  const archive = git(['archive', '--format=tar', ref, 'plugin'])
  execFileSync('tar', ['-x', '-C', BUILD_ROOT], { input: archive })
  runBuild(join(BUILD_ROOT, 'plugin/scripts/build.mjs'))
  return join(BUILD_ROOT, DIST_PATH)
}

function main() {
  const required = parseRequiredApi(
    readFileSync(join(REPO_ROOT, REQUIREMENT_PATH), 'utf8'),
  )
  const ref = oldestSupportedTag(
    releases(),
    required,
    process.env.WPU_PLUGIN_OLDEST_REF,
  )
  let directory
  if (ref === null) {
    console.error(
      `No plugin-v* release meets API ${required.major}.${required.minMinor}: building the current source.`,
    )
    runBuild(join(REPO_ROOT, 'plugin/scripts/build.mjs'))
    directory = join(REPO_ROOT, DIST_PATH)
  } else {
    console.error(`Building the oldest supported plugin release: ${ref}`)
    directory = buildTag(ref)
  }
  if (!existsSync(join(directory, 'wp-upload-companion.php'))) {
    throw new Error(
      `The build didn't produce ${join(directory, 'wp-upload-companion.php')}.`,
    )
  }
  // Relative to the repo root, as dev/seed.sh takes WPU_PLUGIN_DIR.
  process.stdout.write(`${relative(REPO_ROOT, directory)}\n`)
}

if (import.meta.main) {
  main()
}
