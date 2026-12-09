import { mkdir, writeFile } from 'node:fs/promises'
import {
  dims,
  imageBytes,
  openEditorOn,
  panel,
  tiles,
  toastWith,
} from '../support/b1.ts'
import {
  expectDone,
  pickFiles,
  png,
  trayRow,
  uploadRecords,
} from '../support/b2-upload.ts'
import { expect, test } from '../support/fixtures.ts'

// The mock build sends multipart bodies as bytes, not FormData (iPad Safari
// gave the mock's service worker an empty FormData body; client/src/
// media-manager/mocks/multipartBytes.ts). Upload and the editor's replace
// must still arrive whole through the worker in Chromium, read by the mock's
// own parser. b2-upload-sw.webkit.spec.ts checks the same upload in WebKit.

/** Spring campaign: a FileBird folder of the prototype's tree. */
const SPRING = 7
/** portrait-cornelia-bu-chse-337.jpg, 1572 × 1179. */
const PORTRAIT = 1003
const PORTRAIT_TITLE = 'portrait-cornelia-bu-chse-337'

test('disk-backed files upload into a folder as bytes', async ({
  page,
}, testInfo) => {
  const files = [png('bytes-1 Blåbær 日本.png'), png('bytes-2 naïve “q”.png')]
  await mkdir(testInfo.outputPath('files'), { recursive: true })
  const paths: string[] = []
  for (const file of files) {
    const path = testInfo.outputPath('files', file.name)
    await writeFile(path, file.buffer)
    paths.push(path)
  }

  await page.goto(`./?view=library&folder=${SPRING}`)
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
  await pickFiles(page, paths)
  for (const file of files) {
    await expect(trayRow(page, file.name)).toBeVisible()
  }
  await expectDone(page, files.length)

  const received = (await uploadRecords(page))
    .filter((record) => record.route === 'upload')
    .map(({ send, path, files, error }) => ({
      send,
      path,
      error,
      files: files.map(({ name, size, type }) => ({ name, size, type })),
    }))
    .sort((a, b) =>
      (a.files[0]?.name ?? '').localeCompare(b.files[0]?.name ?? ''),
    )
  expect(received).toEqual(
    files.map((file) => ({
      send: 'bytes',
      path: 'parser',
      error: null,
      files: [{ name: file.name, size: file.buffer.length, type: 'image/png' }],
    })),
  )
})

test('the editor’s replace sends its file as bytes', async ({ page }) => {
  await page.goto('./?view=library&q=portrait-cornelia&mock-job-speed=0.1')
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  await openEditorOn(page, PORTRAIT)

  const jpeg = await imageBytes(page, 'image/jpeg', 640, 480)
  await panel(page)
    .getByTestId('replace-input')
    .setInputFiles({ name: 'new.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  const confirm = page.getByRole('dialog', {
    name: `Replace “${PORTRAIT_TITLE}”?`,
  })
  await confirm.getByRole('button', { name: 'Replace file' }).click()
  await expect(
    toastWith(page, 'File replaced — thumbnails regenerated'),
  ).toBeVisible({ timeout: 15_000 })
  await expect(dims(page)).toHaveText('640 × 480')

  const [record] = (await uploadRecords(page)).filter((candidate) =>
    candidate.route.endsWith('replace'),
  )
  expect(record).toMatchObject({
    send: 'bytes',
    path: 'parser',
    error: null,
    files: [{ name: 'new.jpg', size: jpeg.length, type: 'image/jpeg' }],
  })
})
