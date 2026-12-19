// Which release build-oldest.mjs builds: the oldest `plugin-v*` tag whose WPU_API meets the
// server's PLUGIN_API_REQUIRED.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  compareTags,
  oldestSupportedTag,
  parsePluginApi,
  parseRequiredApi,
} from './build-oldest.mjs'

const releases = [
  { tag: 'plugin-v0.9.0', api: '0.9' },
  { tag: 'plugin-v1.0.0', api: '1.0' },
  // Text order puts 1.10.0 before 1.9.0.
  { tag: 'plugin-v1.10.0', api: '1.2' },
  { tag: 'plugin-v1.9.0', api: '1.1' },
]

test('no release yet: none qualifies', () => {
  assert.equal(oldestSupportedTag([], { major: 1, minMinor: 0 }), null)
})

test('a release of an older major does not count', () => {
  assert.equal(
    oldestSupportedTag(releases.slice(0, 1), { major: 1, minMinor: 0 }),
    null,
  )
})

test('minMinor 0: the oldest release of the major', () => {
  assert.equal(
    oldestSupportedTag(releases, { major: 1, minMinor: 0 }),
    'plugin-v1.0.0',
  )
})

test('minMinor 1: the oldest release with that minor or later', () => {
  assert.equal(
    oldestSupportedTag(releases, { major: 1, minMinor: 1 }),
    'plugin-v1.9.0',
  )
})

test('minMinor 2: tags compare as versions, not text', () => {
  assert.equal(
    oldestSupportedTag(releases, { major: 1, minMinor: 2 }),
    'plugin-v1.10.0',
  )
  assert.ok(compareTags('plugin-v1.9.0', 'plugin-v1.10.0') < 0)
})

test('no release meets the level: none qualifies', () => {
  assert.equal(oldestSupportedTag(releases, { major: 1, minMinor: 3 }), null)
})

test('a new major: none qualifies', () => {
  assert.equal(oldestSupportedTag(releases, { major: 2, minMinor: 0 }), null)
})

test('a tag without an API level is skipped', () => {
  const withoutApi = [{ tag: 'plugin-v0.1.0', api: null }, ...releases]
  assert.equal(
    oldestSupportedTag(withoutApi, { major: 1, minMinor: 0 }),
    'plugin-v1.0.0',
  )
})

test('WPU_PLUGIN_OLDEST_REF overrides the derivation', () => {
  assert.equal(
    oldestSupportedTag(releases, { major: 1, minMinor: 2 }, 'plugin-v1.0.0'),
    'plugin-v1.0.0',
  )
})

test('reads WPU_API from a plugin entry file', () => {
  assert.equal(
    parsePluginApi(
      "<?php\nconst WPU_VERSION = '1.0.0';\nconst WPU_API = '1.2';\n",
    ),
    '1.2',
  )
  assert.equal(parsePluginApi('<?php\n'), null)
})

test("reads the server's PLUGIN_API_REQUIRED", () => {
  const source = readFileSync(
    new URL('../../server/src/routes/library/bootstrap.ts', import.meta.url),
    'utf8',
  )
  const required = parseRequiredApi(source)
  assert.ok(Number.isInteger(required.major) && required.major >= 1)
  assert.ok(Number.isInteger(required.minMinor))
  assert.throws(() => parseRequiredApi('export const OTHER = 1'))
})
