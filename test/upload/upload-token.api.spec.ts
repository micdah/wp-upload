import { randomUUID } from 'node:crypto'
import { PluginUploadTokenMatchSchema } from '../../shared/library-api.schema.ts'
import { UPLOAD_TOKEN_FIELD } from '../../shared/plugin-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  authorLogin,
  type Credentials,
  editorLogin,
  hasFeature,
  makePng,
  plugin,
  rest,
  send,
  wpEval,
  wpUrl,
} from '../support/plugin-api.ts'

// Upload tokens (feature `upload-token`): every `POST /wp/v2/media` from the app carries
// `meta[_wpu_upload_token]`, stored before the sub-sizes, and
// `GET /media/by-upload-token/{token}` finds exactly that item, also after PHP died making the
// sub-sizes.

// Uploads wait for WordPress to make every sub-size.
test.describe.configure({ mode: 'default', timeout: 180_000 })

const created: number[] = []

test.afterAll(async () => {
  for (const id of created) {
    await rest('DELETE', `/wp/v2/media/${id}?force=true`)
  }
})

/** `POST /wp/v2/media` as the app sends it: the token field, then the file. */
async function uploadWithToken(
  name: string,
  bytes: Buffer,
  mime: string,
  token: string,
  headers: Record<string, string> = {},
  as: Credentials = editorLogin,
) {
  const form = new FormData()
  form.append(UPLOAD_TOKEN_FIELD, token)
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), name)
  // A fatal-error page or a proxy's 502 comes back as text in `body`.
  return send(wpUrl('/wp-json/wp/v2/media'), {
    method: 'POST',
    as,
    headers,
    form,
  })
}

const lookup = (token: string, as?: Credentials | null) =>
  plugin('GET', `/media/by-upload-token/${token}`, { as })

/** Uploads a small PNG with this token; returns the new item's id (cleaned up afterwards). */
async function uploaded(
  name: string,
  token: string,
  as: Credentials = editorLogin,
): Promise<number> {
  const reply = await uploadWithToken(
    name,
    makePng(20, 20),
    'image/png',
    token,
    {},
    as,
  )
  expect(reply.status, JSON.stringify(reply.body)).toBe(201)
  const id = (reply.body as { id: number }).id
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
  expect(reply.status, JSON.stringify(reply.body)).toBe(200)
  return reply.body.meta?._wpu_upload_token
}

test.describe('upload tokens', () => {
  test.beforeAll(async () => {
    test.skip(
      !(await hasFeature('upload-token')),
      'the installed plugin has no upload tokens',
    )
  })

  test('finds the item an upload with the token created', async () => {
    const token = randomUUID()
    const reply = await uploadWithToken(
      'upload-token.png',
      makePng(40, 30),
      'image/png',
      token,
    )
    expect(reply.status, JSON.stringify(reply.body)).toBe(201)
    const id = (reply.body as { id: number }).id
    created.push(id)

    const found = await lookup(token)
    expect(found.status).toBe(200)
    expect(PluginUploadTokenMatchSchema.parse(found.body)).toEqual({
      id,
      status: 'inherit',
    })
  })

  test('answers 404 wpu_not_found for a token no item has', async () => {
    const reply = await lookup(randomUUID())
    expect(reply.status).toBe(404)
    expect(reply.body.code).toBe('wpu_not_found')
  })

  test('refuses a token that isn’t one when uploading, but the item is still created', async () => {
    const name = `upload-token-bad-${randomUUID().slice(0, 8)}`
    const reply = await uploadWithToken(
      `${name}.png`,
      makePng(8, 8),
      'image/png',
      'not a token!',
    )
    expect(reply.status).toBe(400)
    expect((reply.body as { code: string }).code).toMatch(/^rest_invalid_/)
    // Core validates meta after wp_insert_attachment().
    const orphans = await rest(
      'GET',
      `/wp/v2/media?search=${name}&context=edit&_fields=id&per_page=10`,
    )
    expect(orphans.status).toBe(200)
    const ids = (orphans.body as { id: number }[]).map((item) => item.id)
    created.push(...ids)
    expect(ids).toHaveLength(1)
  })

  test('shows the token only in edit-context responses', async () => {
    const token = randomUUID()
    const id = await uploaded('upload-token-shown.png', token)
    expect(await shownToken(id, '', null)).toBeUndefined()
    expect(await shownToken(id, '', editorLogin)).toBeUndefined()
    expect(await shownToken(id, '?context=edit', editorLogin)).toBe(token)
  })

  test('answers 409 wpu_upload_token_conflict when several of the user’s items carry the token', async () => {
    const token = randomUUID()
    await uploaded('upload-token-twice-1.png', token)
    await uploaded('upload-token-twice-2.png', token)
    const found = await lookup(token)
    expect(found.status).toBe(409)
    expect(found.body.code).toBe('wpu_upload_token_conflict')
  })

  test.describe('as an Author', () => {
    test('finds their own upload', async () => {
      const token = randomUUID()
      const id = await uploaded('upload-token-author.png', token, authorLogin)
      const found = await lookup(token, authorLogin)
      expect(found.status).toBe(200)
      expect(found.body).toEqual({ id, status: 'inherit' })
    })

    test('never finds, or is found by, another user’s item with a copied token', async () => {
      // The Author's older item, then the editor's upload, whose token the
      // Author copies onto the older item.
      const older = await uploaded(
        'upload-token-copier.png',
        randomUUID(),
        authorLogin,
      )
      const token = randomUUID()
      const id = await uploaded('upload-token-victim.png', token)
      const copied = await rest('POST', `/wp/v2/media/${older}`, {
        as: authorLogin,
        body: { meta: { _wpu_upload_token: token } },
      })
      expect(copied.status, JSON.stringify(copied.body)).toBe(200)

      const found = await lookup(token)
      expect(found.status).toBe(200)
      expect(found.body).toEqual({ id, status: 'inherit' })
      const theirs = await lookup(token, authorLogin)
      expect(theirs.body).toEqual({ id: older, status: 'inherit' })
    })
  })

  test.describe('when PHP dies making the sub-sizes', () => {
    test('keeps the token, so the item is found and post-process finishes it', async () => {
      // A 1600×1200 JPEG (several sub-sizes), made by Imagick in WordPress.
      const jpeg = Buffer.from(
        await wpEval(`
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
      const { id } = PluginUploadTokenMatchSchema.parse(found.body)
      created.push(id)
      const header = reply.headers.get('x-wp-upload-attachment-id')
      if (header !== null) expect(Number(header)).toBe(id)

      const before = await rest(
        'GET',
        `/wp/v2/media/${id}?context=edit&_fields=missing_image_sizes`,
      )
      expect(before.body.missing_image_sizes.length).toBeGreaterThan(0)

      let finished = await rest('POST', `/wp/v2/media/${id}/post-process`, {
        body: { action: 'create-image-subsizes' },
      })
      for (let attempt = 0; finished.status !== 200 && attempt < 5; attempt++) {
        finished = await rest('POST', `/wp/v2/media/${id}/post-process`, {
          body: { action: 'create-image-subsizes' },
        })
      }
      expect(finished.status).toBe(200)
      expect(finished.body.missing_image_sizes).toEqual([])
    })
  })
})
