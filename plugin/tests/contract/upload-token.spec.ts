// Contract tests for upload tokens (plugin-api.md §5.22, feature `upload-token`, D92): every
// `POST /wp/v2/media` from the app carries `meta[_wpu_upload_token]`, stored before the
// sub-sizes, and `GET /media/by-upload-token/{token}` finds exactly that item, also after PHP
// died making the sub-sizes.

import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { PluginUploadTokenMatchSchema } from '../../../shared/library-api.schema.ts'
import { UPLOAD_TOKEN_FIELD } from '../../../shared/plugin-api.ts'
import { fetchOnce } from './support/http.ts'
import {
  author,
  type Credentials,
  editor,
  makePng,
  plugin,
  rest,
  wpUrl,
} from './support/rest.ts'
import {
  WP_EVAL_SKIP_REASON,
  wpEval,
  wpEvalAvailable,
} from './support/variants.ts'

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 })

const ready = wpUrl !== '' && editor.user !== ''
const features: string[] = ready
  ? ((await plugin('GET', '/info')).json?.features ?? [])
  : []
const hasUploadToken = features.includes('upload-token')

const created: number[] = []

afterAll(async () => {
  for (const id of created) {
    await rest('DELETE', `/wp/v2/media/${id}?force=true`)
  }
})

function basic(as: Credentials): string {
  return `Basic ${Buffer.from(`${as.user}:${as.password}`).toString('base64')}`
}

/** `POST /wp/v2/media` as the app sends it: the token field, then the file. */
async function uploadWithToken(
  name: string,
  bytes: Buffer,
  mime: string,
  token: string,
  headers: Record<string, string> = {},
  as: Credentials = editor,
) {
  const form = new FormData()
  form.append(UPLOAD_TOKEN_FIELD, token)
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), name)
  const response = await fetchOnce(`${wpUrl}/wp-json/wp/v2/media`, {
    method: 'POST',
    headers: { Authorization: basic(as), ...headers },
    body: form,
  })
  const text = await response.text()
  let json: unknown = text
  try {
    json = JSON.parse(text)
  } catch {
    // A fatal-error page or a proxy's 502.
  }
  return { status: response.status, headers: response.headers, json }
}

const lookup = (token: string, as?: Credentials | null) =>
  plugin('GET', `/media/by-upload-token/${token}`, { as })

/** Uploads a small PNG with this token; returns the new item's id (cleaned up afterwards). */
async function uploaded(
  name: string,
  token: string,
  as: Credentials = editor,
): Promise<number> {
  const reply = await uploadWithToken(
    name,
    makePng(20, 20),
    'image/png',
    token,
    {},
    as,
  )
  expect(reply.status, JSON.stringify(reply.json)).toBe(201)
  const id = (reply.json as { id: number }).id
  created.push(id)
  return id
}

/** The token as a media response shows it (undefined when it isn't shown). */
async function shownToken(
  id: number,
  query: string,
  as: Credentials | null,
): Promise<unknown> {
  const reply = await rest('GET', `/wp/v2/media/${id}${query}`, { as })
  expect(reply.status, JSON.stringify(reply.json)).toBe(200)
  return reply.json.meta?._wpu_upload_token
}

describe.skipIf(!ready || !hasUploadToken)(
  'upload tokens (upload-token)',
  () => {
    it('finds the item an upload with the token created', async () => {
      const token = randomUUID()
      const reply = await uploadWithToken(
        'upload-token.png',
        makePng(40, 30),
        'image/png',
        token,
      )
      expect(reply.status, JSON.stringify(reply.json)).toBe(201)
      const id = (reply.json as { id: number }).id
      created.push(id)

      const found = await lookup(token)
      expect(found.status).toBe(200)
      expect(PluginUploadTokenMatchSchema.parse(found.json)).toEqual({
        id,
        status: 'inherit',
      })
    })

    it('answers 404 wpu_not_found for a token no item has', async () => {
      const reply = await lookup(randomUUID())
      expect(reply.status).toBe(404)
      expect(reply.json.code).toBe('wpu_not_found')
    })

    it('refuses a token that isn’t one when uploading, but the item is still created', async () => {
      const name = `upload-token-bad-${randomUUID().slice(0, 8)}`
      const reply = await uploadWithToken(
        `${name}.png`,
        makePng(8, 8),
        'image/png',
        'not a token!',
      )
      expect(reply.status).toBe(400)
      expect((reply.json as { code: string }).code).toMatch(/^rest_invalid_/)
      // Core validates meta after wp_insert_attachment().
      const orphans = await rest(
        'GET',
        `/wp/v2/media?search=${name}&context=edit&_fields=id&per_page=10`,
      )
      expect(orphans.status).toBe(200)
      const ids = (orphans.json as { id: number }[]).map((item) => item.id)
      created.push(...ids)
      expect(ids).toHaveLength(1)
    })

    it('shows the token only in edit-context responses', async () => {
      const token = randomUUID()
      const id = await uploaded('upload-token-shown.png', token)
      expect(await shownToken(id, '', null)).toBeUndefined()
      expect(await shownToken(id, '', editor)).toBeUndefined()
      expect(await shownToken(id, '?context=edit', editor)).toBe(token)
    })

    it('answers 409 wpu_upload_token_conflict when several of the user’s items carry the token', async () => {
      const token = randomUUID()
      await uploaded('upload-token-twice-1.png', token)
      await uploaded('upload-token-twice-2.png', token)
      const found = await lookup(token)
      expect(found.status).toBe(409)
      expect(found.json.code).toBe('wpu_upload_token_conflict')
    })

    describe.skipIf(!author)('as an Author', () => {
      it('finds their own upload', async () => {
        const token = randomUUID()
        const id = await uploaded(
          'upload-token-author.png',
          token,
          author as Credentials,
        )
        const found = await lookup(token, author)
        expect(found.status).toBe(200)
        expect(found.json).toEqual({ id, status: 'inherit' })
      })

      it('never finds, or is found by, another user’s item with a copied token', async () => {
        // The Author's older item, then the editor's upload, whose token the
        // Author copies onto the older item.
        const older = await uploaded(
          'upload-token-copier.png',
          randomUUID(),
          author as Credentials,
        )
        const token = randomUUID()
        const id = await uploaded('upload-token-victim.png', token)
        const copied = await rest('POST', `/wp/v2/media/${older}`, {
          as: author,
          body: { meta: { _wpu_upload_token: token } },
        })
        expect(copied.status, JSON.stringify(copied.json)).toBe(200)

        const found = await lookup(token)
        expect(found.status).toBe(200)
        expect(found.json).toEqual({ id, status: 'inherit' })
        const theirs = await lookup(token, author)
        expect(theirs.json).toEqual({ id: older, status: 'inherit' })
      })
    })

    describe.skipIf(!wpEvalAvailable)(
      `when PHP dies making the sub-sizes (${WP_EVAL_SKIP_REASON})`,
      () => {
        it('keeps the token, so the item is found and post-process finishes it', async () => {
          // A 1600×1200 JPEG (several sub-sizes), made by Imagick in WordPress.
          const jpeg = Buffer.from(
            wpEval(`
              $im = new Imagick();
              $im->newPseudoImage( 1600, 1200, 'gradient:navy-orange' );
              $im->setImageFormat( 'jpeg' );
              echo base64_encode( $im->getImageBlob() );
            `),
            'base64',
          )
          const token = randomUUID()
          // The dev mu-plugin makes PHP hit its time limit while this request
          // makes the sub-sizes, as big photos do under load.
          const reply = await uploadWithToken(
            'upload-token-killed.jpg',
            jpeg,
            'image/jpeg',
            token,
            { 'X-WPU-Dev-Die-In-Subsizes': '1' },
          )
          expect([500, 502]).toContain(reply.status)

          const found = await lookup(token)
          expect(found.status).toBe(200)
          const { id } = PluginUploadTokenMatchSchema.parse(found.json)
          created.push(id)
          const header = reply.headers.get('x-wp-upload-attachment-id')
          if (header !== null) expect(Number(header)).toBe(id)

          const before = await rest(
            'GET',
            `/wp/v2/media/${id}?context=edit&_fields=missing_image_sizes`,
          )
          expect(before.json.missing_image_sizes.length).toBeGreaterThan(0)

          let finished = await rest('POST', `/wp/v2/media/${id}/post-process`, {
            body: { action: 'create-image-subsizes' },
          })
          for (
            let attempt = 0;
            finished.status !== 200 && attempt < 5;
            attempt++
          ) {
            finished = await rest('POST', `/wp/v2/media/${id}/post-process`, {
              body: { action: 'create-image-subsizes' },
            })
          }
          expect(finished.status).toBe(200)
          expect(finished.json.missing_image_sizes).toEqual([])
        })
      },
    )
  },
)
