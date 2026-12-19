// The `tests` image (dev/tests.Dockerfile) ships the browsers of one Playwright version. Every
// workspace that runs Playwright must pin that same version, or it would look for browsers
// the image doesn't have.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)

function read(path) {
  return readFileSync(new URL(path, root), 'utf8')
}

function imagePlaywrightVersion() {
  const match = read('dev/tests.Dockerfile').match(
    /mcr\.microsoft\.com\/playwright:v([\d.]+)-/,
  )
  assert.ok(match, 'dev/tests.Dockerfile names a Playwright image')
  return match[1]
}

const pins = [
  ['test/package.json', '@playwright/test'],
  ['client/package.json', 'playwright'],
]

for (const [file, name] of pins) {
  test(`${file} pins ${name} to the tests image's Playwright version`, () => {
    const { devDependencies = {}, dependencies = {} } = JSON.parse(read(file))
    const pinned = devDependencies[name] ?? dependencies[name]
    assert.equal(pinned, imagePlaywrightVersion())
  })
}
