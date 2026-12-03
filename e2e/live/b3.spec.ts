import { crc32, deflateSync } from 'node:zlib'
import type { APIRequestContext, Page } from '@playwright/test'
import { COLOR_SCHEMES } from '../support/axe.ts'
import {
  deletePermanentlyFlow,
  LIBRARY,
  mediaTiles,
  tileById,
  trashAndRestoreFlow,
} from '../support/b3.ts'
import { stackEnv } from '../support/env.ts'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'

// Track B3 against the production image under /wp-upload/, logged in, on the
// stack's WordPress: a permanent delete with MEDIA_TRASH off, and Trash plus
// Restore with the dev stack's `trash=on` variant.
//
// The tests only delete images they upload themselves (straight to
// WordPress's REST API as the app user, so each upload has its id at once).
// afterEach deletes whatever they uploaded for good and switches the variant
// back off, whatever state a failure left. The app server caches the
// plugin's /info (where `site.trash` comes from) for 30 s per library rev, so
// after a switch the tests wait until bootstrap reports it before loading
// the app.

/** Slack for bootstrap's /info cache (30 s) after a variant switch. */
const VARIANT_SETTLE_MS = 45_000

function basicAuth(): string {
  const { appUser, appPassword } = stackEnv()
  return `Basic ${Buffer.from(`${appUser}:${appPassword}`).toString('base64')}`
}

function wpRoute(path: string): string {
  return `${stackEnv().wordpressUrl}/wp-json/${path}`
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/** A small solid-colour RGB PNG, so WordPress makes a real image item. */
function solidPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // RGB
  const red = Math.floor(Math.random() * 256)
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) {
    row.set([red, 120, 200], 1 + x * 3)
  }
  const pixels = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/** A unique, searchable name (one search term: no separators). */
function uniqueName(): string {
  return `bthree${Math.random().toString(36).slice(2, 10)}`
}

/** Uploads a test image as the app user; returns its attachment id. */
async function uploadImage(
  request: APIRequestContext,
  name: string,
): Promise<number> {
  const response = await request.post(wpRoute('wp/v2/media'), {
    headers: {
      Authorization: basicAuth(),
      'Content-Type': 'image/png',
      'Content-Disposition': `attachment; filename="${name}.png"`,
    },
    data: solidPng(96, 64),
  })
  expect(response.status(), 'upload a test image to WordPress').toBe(201)
  const body = (await response.json()) as { id: number }
  return body.id
}

/** Deletes an uploaded image for good (also from the Trash); gone is fine. */
async function deleteImage(
  request: APIRequestContext,
  id: number,
): Promise<void> {
  const response = await request.delete(
    wpRoute(`wp/v2/media/${id}?force=true`),
    { headers: { Authorization: basicAuth() } },
  )
  expect([200, 404, 410], `clean up test image ${id}`).toContain(
    response.status(),
  )
}

/** WordPress's own view of an attachment: its status, or null when gone. */
async function wpStatus(
  request: APIRequestContext,
  id: number,
): Promise<string | null> {
  const response = await request.get(
    wpRoute(`wp/v2/media/${id}?context=edit`),
    { headers: { Authorization: basicAuth() } },
  )
  if (response.status() === 404) return null
  expect(response.ok(), `read test image ${id}`).toBe(true)
  return ((await response.json()) as { status: string }).status
}

/** Switches MEDIA_TRASH through the dev stack's variant route. */
async function setTrashVariant(
  request: APIRequestContext,
  value: 'on' | 'off',
): Promise<void> {
  const response = await request.post(wpRoute('wpu-dev/v1/variant'), {
    headers: { Authorization: basicAuth() },
    data: { trash: value },
  })
  expect(response.ok(), `switch the trash variant ${value}`).toBe(true)
}

/** Waits until the app's bootstrap reports MEDIA_TRASH as `enabled`. */
async function expectAppTrash(page: Page, enabled: boolean): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await page.request.get('api/library/bootstrap')
        if (!response.ok()) return null
        const body = (await response.json()) as {
          site: { trash: { enabled: boolean } } | null
        }
        return body.site?.trash.enabled ?? null
      },
      {
        message: `bootstrap reports the Trash ${enabled ? 'on' : 'off'}`,
        timeout: VARIANT_SETTLE_MS,
        intervals: [500, 1000, 2000],
      },
    )
    .toBe(enabled)
}

/** The library searched for one uploaded image, its tile hydrated. */
async function openUpload(page: Page, name: string, id: number) {
  await page.goto(`${LIBRARY}&q=${name}`)
  await expect(tileById(page, id)).toBeVisible({ timeout: 20_000 })
  await expect(mediaTiles(page)).toHaveCount(1)
  await expect(tileById(page, id)).toHaveAttribute('aria-label', `${name}.png`)
}

for (const colorScheme of COLOR_SCHEMES) {
  test.describe(`delete and Trash (${colorScheme})`, () => {
    test.use({ colorScheme })
    // Uploads, a variant switch and its settling take longer than the default.
    test.describe.configure({ timeout: 120_000 })

    let uploaded: number[] = []

    test.beforeEach(async ({ page }) => {
      uploaded = []
      await logIn(page)
    })

    test.afterEach(async ({ request }) => {
      for (const id of uploaded) {
        await deleteImage(request, id)
      }
      await setTrashVariant(request, 'off')
    })

    test('with the Trash off, Delete asks first and deletes for good', async ({
      page,
      request,
    }, testInfo) => {
      await setTrashVariant(request, 'off')
      const name = uniqueName()
      const id = await uploadImage(request, name)
      uploaded.push(id)
      await expectAppTrash(page, false)

      await openUpload(page, name, id)
      const usage = await deletePermanentlyFlow(page, testInfo, {
        colorScheme,
        id,
      })
      expect(usage).toMatch(/^Not used in any post or page we know of\./)
      expect(await wpStatus(request, id)).toBeNull()
    })

    test('with the Trash on, Delete moves to the Trash, and Restore brings it back', async ({
      page,
      request,
    }, testInfo) => {
      await setTrashVariant(request, 'on')
      const name = uniqueName()
      // The upload also moves the library rev on, which refreshes /info.
      const id = await uploadImage(request, name)
      uploaded.push(id)
      await expectAppTrash(page, true)

      await openUpload(page, name, id)
      await trashAndRestoreFlow(page, testInfo, { colorScheme, id })
      await expect.poll(() => wpStatus(request, id)).toBe('inherit')
    })
  })
}
