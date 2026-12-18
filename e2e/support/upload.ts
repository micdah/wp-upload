import { crc32, deflateSync } from 'node:zlib'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { expect } from './fixtures.ts'

// Upload helpers shared by the mock, WebKit and live specs: real
// PNG files of any size, a file drop dispatched on the page, the picker,
// and the tray's parts.

export interface UploadFile {
  name: string
  mimeType: string
  buffer: Buffer
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const sum = Buffer.alloc(4)
  sum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, sum])
}

/** A real PNG (one flat colour), so browsers and the fake read its size. */
export function png(name: string, width = 60, height = 40): UploadFile {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolour
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) row.set([124, 92, 255], 1 + x * 3)
  const pixels = Buffer.concat(Array.from({ length: height }, () => row))
  const buffer = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return { name, mimeType: 'image/png', buffer }
}

export function file(name: string, mimeType: string, size = 16): UploadFile {
  return { name, mimeType, buffer: Buffer.alloc(size, 1) }
}

type Serialised = { name: string; mimeType: string; base64: string }

function serialise(files: UploadFile[]): Serialised[] {
  return files.map(({ name, mimeType, buffer }) => ({
    name,
    mimeType,
    base64: buffer.toString('base64'),
  }))
}

/**
 * Drags files over the page (dragover only): the drop overlay should
 * show, and hide once the dragovers stop.
 */
export async function dragFilesOver(
  page: Page,
  files: UploadFile[],
): Promise<void> {
  await page.evaluate((serialised) => {
    const transfer = new DataTransfer()
    for (const item of serialised) {
      const bytes = Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0))
      transfer.items.add(new File([bytes], item.name, { type: item.mimeType }))
    }
    document.body.dispatchEvent(
      new DragEvent('dragover', {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    )
  }, serialise(files))
}

/** Drops files on the page, as a drag from the desktop does. */
export async function dropFiles(
  page: Page,
  files: UploadFile[],
): Promise<void> {
  await page.evaluate((serialised) => {
    const transfer = new DataTransfer()
    for (const item of serialised) {
      const bytes = Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0))
      transfer.items.add(new File([bytes], item.name, { type: item.mimeType }))
    }
    for (const type of ['dragover', 'drop']) {
      document.body.dispatchEvent(
        new DragEvent(type, {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      )
    }
  }, serialise(files))
}

/**
 * Picks files with the native picker the Upload button opens: in-memory
 * files, or paths, which the browser reads from disk. Relies on the
 * fixtures' file-chooser interception being on before `open` runs.
 */
export async function pickFiles(
  page: Page,
  files: UploadFile[] | string[],
  open: () => Promise<void> = () => uploadButton(page).click(),
): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await open()
  await (await chooser).setFiles(files)
}

export function uploadButton(page: Page): Locator {
  return page.getByRole('banner').getByRole('button', { name: 'Upload' })
}

export function tray(page: Page): Locator {
  return page.getByRole('region', { name: 'Uploads' })
}

export function trayRow(page: Page, name: string): Locator {
  return tray(page).getByRole('listitem').filter({ hasText: name })
}

export function pendingTiles(page: Page): Locator {
  return page.locator('[data-mm-pending]')
}

/**
 * Removes every upload job from the server's list, so the next test's page
 * doesn't reconnect to them: the tests of a live shard share one server.
 */
export async function forgetServerUploads(
  request: APIRequestContext,
): Promise<void> {
  const response = await request.get('api/library/upload/jobs')
  expect(response.ok(), 'list the server’s uploads').toBe(true)
  const { jobs } = (await response.json()) as { jobs: { id: string }[] }
  for (const job of jobs) {
    const removed = await request.delete(`api/library/upload/jobs/${job.id}`)
    // 404: it expired meanwhile.
    expect([204, 404]).toContain(removed.status())
  }
}

export async function expectDone(
  page: Page,
  uploaded: number,
  timeout = 20_000,
): Promise<void> {
  await expect(tray(page)).toContainText(`Done · ${uploaded} uploaded`, {
    timeout,
  })
  await expect(pendingTiles(page)).toHaveCount(0)
}

/** A multipart request the mock read (client/src/media-manager/mocks/uploadLog.ts). */
export interface UploadRecord {
  route: string
  send: 'bytes' | 'form'
  path: string
  bytes: number
  files: { name: string; size: number; type: string }[]
  error: string | null
}

/** The multipart requests the mock has read, newest first. */
export async function uploadRecords(page: Page): Promise<UploadRecord[]> {
  const records = await page.evaluate(() =>
    (
      window as unknown as {
        __wpuMock?: { uploads(): UploadRecord[] }
      }
    ).__wpuMock?.uploads(),
  )
  return records ?? []
}
