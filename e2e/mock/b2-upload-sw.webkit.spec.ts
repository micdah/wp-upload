import { mkdir, writeFile } from 'node:fs/promises'
import { devices } from '@playwright/test'
import {
  expectDone,
  pickFiles,
  png,
  trayRow,
  uploadRecords,
} from '../support/b2-upload.ts'
import { expect, test } from '../support/fixtures.ts'

// Uploads in WebKit through the mock's real service worker path (mock-sw.js →
// MSW's worker → the page's handlers), with files read from disk the way the
// iPad's picker and Photos drops hand them over (the other upload specs build
// Files in memory): several at once, a large one and non-ASCII names. Every
// body must reach the mock whole, and every file must come out of it.
// On a real iPad every upload failed as "not valid multipart data": the
// worker got a 0-byte body for FormData, so the mock build sends bytes
// (client/src/media-manager/mocks/multipartBytes.ts).

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

const BIG_BYTES = 8 * 1024 * 1024

test('several disk-backed files upload at once through the worker', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000)
  const big = png('sw-3 big.png')
  const files = [
    png('sw-1 Blåbær 日本.png'),
    png('sw-2 naïve “quoted”.png'),
    { ...big, buffer: Buffer.concat([big.buffer, Buffer.alloc(BIG_BYTES)]) },
    png('sw-4.png'),
    png('sw-5.png'),
  ]
  await mkdir(testInfo.outputPath('files'), { recursive: true })
  const paths: string[] = []
  for (const file of files) {
    const path = testInfo.outputPath('files', file.name)
    await writeFile(path, file.buffer)
    paths.push(path)
  }

  await page.goto('./?view=library')
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
  await pickFiles(page, paths)
  for (const file of files) {
    await expect(trayRow(page, file.name)).toBeVisible()
  }
  await expectDone(page, files.length, 40_000)

  const received = (await uploadRecords(page))
    .filter((record) => record.route === 'upload')
    .map((record) => ({
      send: record.send,
      path: record.path,
      files: record.files.map(({ name, size }) => ({ name, size })),
    }))
    .sort((a, b) =>
      (a.files[0]?.name ?? '').localeCompare(b.files[0]?.name ?? ''),
    )
  expect(received.map((record) => record.files)).toEqual(
    files.map((file) => [{ name: file.name, size: file.buffer.length }]),
  )
  // The mock's own parser reads them all (WebKit's formData() would make
  // a file part with a non-ASCII name an empty text field).
  expect(received.map((record) => record.path)).toEqual(
    files.map(() => 'parser'),
  )
  expect(received.map((record) => record.send)).toEqual(
    files.map(() => 'bytes'),
  )
})
