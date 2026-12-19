import { createHash } from 'node:crypto'
import { PluginImageOpResponseSchema } from '../../shared/library-api.schema.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  authorLogin,
  type Credentials,
  editorLogin,
  fileForm,
  type Json,
  makePng,
  plugin,
  rest,
  send,
  upload,
} from '../support/plugin-api.ts'

// The companion plugin's image operations (edit, undo, restore, regenerate, replace) on real
// files: dimensions are read from the bytes served at the item's URL, and Undo and Restore
// must bring back byte-identical files at the same URL.

// Uploads and image operations wait for WordPress to make every sub-size.
test.describe.configure({ mode: 'default', timeout: 120_000 })

/** Every attachment the file uploads, deleted when it is done. */
const created: number[] = []

test.afterAll(async () => {
  for (const id of created.splice(0)) {
    await rest('DELETE', `/wp/v2/media/${id}?force=true`)
  }
})

async function download(url: string): Promise<Buffer> {
  const response = await send(
    `${url}${url.includes('?') ? '&' : '?'}nocache=${Date.now()}`,
  )
  expect(response.status).toBe(200)
  return response.bytes
}

/** The status a file URL answers. */
async function served(url: string): Promise<number> {
  return (await send(url)).status
}

/** Uploads a file that the file deletes when it is done. */
async function owned(
  name: string,
  bytes: Buffer,
  mime: string,
  as?: Credentials,
): Promise<Json> {
  const item = await upload(name, bytes, mime, as)
  created.push(item.id)
  return item
}

const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex')

/** Width and height from a PNG's IHDR or a JPEG's SOF marker. */
function dimensions(bytes: Buffer): { width: number; height: number } {
  if (bytes.subarray(1, 4).toString('ascii') === 'PNG') {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  let offset = 2
  while (offset < bytes.length) {
    const marker = bytes[offset + 1] ?? 0
    const length = bytes.readUInt16BE(offset + 2)
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      return {
        height: bytes.readUInt16BE(offset + 5),
        width: bytes.readUInt16BE(offset + 7),
      }
    }
    offset += 2 + length
  }
  throw new Error('Not a PNG or JPEG')
}

async function media(id: number): Promise<Json> {
  const reply = await rest('GET', `/wp/v2/media/${id}?context=edit`)
  expect(reply.status).toBe(200)
  return reply.body
}

const modifiedAt = async (id: number) => `${(await media(id)).modified_gmt}Z`

async function operation(
  id: number,
  route: string,
  body: Record<string, unknown> = {},
  as: Credentials = editorLogin,
) {
  const expectedModified = await modifiedAt(id)
  return plugin('POST', `/media/${id}/${route}`, {
    body: { expectedModified, ...body },
    as,
  })
}

async function replaceWith(
  id: number,
  name: string,
  bytes: Buffer,
  mime: string,
  expected?: string,
) {
  const form = fileForm(name, bytes, mime)
  form.append('expectedModified', expected ?? (await modifiedAt(id)))
  return plugin('POST', `/media/${id}/replace`, { form })
}

/** A JPEG from the seed, uploaded again so the tests own their copy. */
async function jpegCopy(name: string, minWidth = 800): Promise<Json> {
  const list = await rest(
    'GET',
    '/wp/v2/media?mime_type=image/jpeg&per_page=100&_fields=source_url,media_details',
  )
  const source = list.body.find(
    (item: Json) =>
      !item.media_details.original_image &&
      item.media_details.width >= minWidth,
  )
  return owned(name, await download(source.source_url), 'image/jpeg')
}

/** The unscaled original of a seeded `-scaled` image, larger than the 2560 px threshold. */
async function bigJpeg(): Promise<Buffer | null> {
  const list = await rest(
    'GET',
    '/wp/v2/media?mime_type=image/jpeg&per_page=100&_fields=source_url,media_details',
  )
  const scaled = list.body.find(
    (item: Json) =>
      item.media_details.original_image &&
      Math.max(item.media_details.width, item.media_details.height) === 2560,
  )
  if (!scaled) return null
  const folder = scaled.source_url.slice(
    0,
    scaled.source_url.lastIndexOf('/') + 1,
  )
  return download(folder + scaled.media_details.original_image)
}

test.describe('image operations', () => {
  let item: Json
  let originalBytes: Buffer
  let originalSize: { width: number; height: number }

  test.beforeAll(async () => {
    item = await jpegCopy('test-edit.jpg')
    originalBytes = await download(item.source_url)
    originalSize = dimensions(originalBytes)
  })

  test('rotates in place: same URL, new pixels, swapped dimensions and sub-sizes', async () => {
    const reply = await operation(item.id, 'edit', {
      ops: [{ op: 'rotate', angle: 90 }],
      applyTo: 'all',
    })
    expect(reply.status).toBe(200)
    PluginImageOpResponseSchema.parse(reply.body)
    expect(reply.body).toMatchObject({
      id: item.id,
      width: originalSize.height,
      height: originalSize.width,
      mime: 'image/jpeg',
      urlChanged: false,
      edited: true,
      undoable: true,
      restorable: true,
    })
    expect(reply.body.sizesRegenerated).toBeGreaterThan(0)

    const after = await media(item.id)
    expect(after.source_url).toBe(item.source_url)
    expect(`${after.modified_gmt}Z`).toBe(reply.body.modifiedAt)
    const bytes = await download(item.source_url)
    expect(sha256(bytes)).not.toBe(sha256(originalBytes))
    expect(dimensions(bytes)).toEqual({
      width: originalSize.height,
      height: originalSize.width,
    })
    const medium = after.media_details.sizes.medium
    expect(medium.width < medium.height).toBe(
      originalSize.height < originalSize.width,
    )
    expect(dimensions(await download(medium.source_url))).toEqual({
      width: medium.width,
      height: medium.height,
    })
  })

  test('refuses a stale expectedModified with 409 wpu_stale', async () => {
    const current = await modifiedAt(item.id)
    const reply = await plugin('POST', `/media/${item.id}/edit`, {
      body: {
        ops: [{ op: 'flipH' }],
        applyTo: 'all',
        expectedModified: '2000-01-01T00:00:00Z',
      },
    })
    expect(reply.status).toBe(409)
    expect(reply.body).toMatchObject({
      code: 'wpu_stale',
      data: { modifiedAt: current },
    })
  })

  test('undoes back to the byte-identical original', async () => {
    const reply = await operation(item.id, 'edit/undo')
    expect(reply.status).toBe(200)
    expect(reply.body).toMatchObject({
      width: originalSize.width,
      height: originalSize.height,
      edited: false,
      undoable: false,
      restorable: false,
    })
    expect(sha256(await download(item.source_url))).toBe(sha256(originalBytes))
    const nothing = await operation(item.id, 'edit/undo')
    expect(nothing.status).toBe(409)
    expect(nothing.body.code).toBe('wpu_nothing_to_undo')
    const notEdited = await operation(item.id, 'restore')
    expect(notEdited.status).toBe(409)
    expect(notEdited.body.code).toBe('wpu_not_edited')
  })

  test('applies rotate, crop and scale in order, then restores the original after several edits', async () => {
    const recipe = {
      ops: [
        { op: 'rotate', angle: 270 },
        { op: 'crop', x: 10, y: 20, width: 400, height: 300 },
        { op: 'flipV' },
      ],
      scale: { width: 200, height: 150 },
      applyTo: 'all',
    }
    const edited = await operation(item.id, 'edit', recipe)
    expect(edited.status).toBe(200)
    expect(edited.body).toMatchObject({ width: 200, height: 150 })
    expect(dimensions(await download(item.source_url))).toEqual({
      width: 200,
      height: 150,
    })

    const second = await operation(item.id, 'edit', {
      ops: [{ op: 'rotate', angle: 180 }],
      applyTo: 'all',
    })
    expect(second.body).toMatchObject({
      width: 200,
      height: 150,
      undoable: true,
    })

    const undone = await operation(item.id, 'edit/undo')
    expect(undone.body).toMatchObject({
      width: 200,
      height: 150,
      undoable: true,
      restorable: true,
    })

    const restored = await operation(item.id, 'restore')
    expect(restored.status).toBe(200)
    expect(restored.body).toMatchObject({
      width: originalSize.width,
      height: originalSize.height,
      edited: false,
      restorable: false,
      urlChanged: false,
    })
    expect(sha256(await download(item.source_url))).toBe(sha256(originalBytes))
  })

  test('edits only the thumbnail with applyTo thumbnail, and everything else with nothumb', async () => {
    const thumbnailUrl = (await media(item.id)).media_details.sizes.thumbnail
      .source_url
    const thumbnailBefore = sha256(await download(thumbnailUrl))

    await operation(item.id, 'edit', {
      ops: [{ op: 'crop', x: 0, y: 0, width: 300, height: 100 }],
      applyTo: 'thumbnail',
    })
    expect(sha256(await download(item.source_url))).toBe(sha256(originalBytes))
    const thumbnail = (await media(item.id)).media_details.sizes.thumbnail
    expect(dimensions(await download(thumbnail.source_url))).toEqual({
      width: thumbnail.width,
      height: thumbnail.height,
    })
    expect(thumbnail.width / thumbnail.height).toBeCloseTo(3, 0)

    await operation(item.id, 'restore')
    expect(sha256(await download(thumbnailUrl))).toBe(thumbnailBefore)

    await operation(item.id, 'edit', {
      ops: [{ op: 'flipH' }],
      applyTo: 'nothumb',
    })
    expect(sha256(await download(thumbnailUrl))).toBe(thumbnailBefore)
    expect(sha256(await download(item.source_url))).not.toBe(
      sha256(originalBytes),
    )
    await operation(item.id, 'restore')
  })

  for (const [label, recipe] of [
    [
      'a crop outside the image',
      { ops: [{ op: 'crop', x: 0, y: 0, width: 99999, height: 10 }] },
    ],
    ['nothing to do', { ops: [] }],
    [
      'a scale that isn’t proportional',
      { ops: [], scale: { width: 100, height: 10 } },
    ],
    [
      'a scale larger than the image',
      { ops: [], scale: { width: 99999, height: 99999 } },
    ],
  ] as const) {
    test(`refuses ${label} with 400 wpu_invalid_edit`, async () => {
      const reply = await operation(item.id, 'edit', {
        applyTo: 'all',
        ...recipe,
      })
      expect(reply.status).toBe(400)
      expect(reply.body.code).toBe('wpu_invalid_edit')
      expect(typeof reply.body.data.reason).toBe('string')
    })
  }

  for (const [label, recipe, param] of [
    [
      'an unknown angle',
      { ops: [{ op: 'rotate', angle: 45 }], applyTo: 'all' },
      'ops[0].angle',
    ],
    [
      'an unknown op field',
      { ops: [{ op: 'flipH', axis: 1 }], applyTo: 'all' },
      'ops[0].axis',
    ],
    [
      'an unknown applyTo',
      { ops: [{ op: 'flipH' }], applyTo: 'some' },
      'applyTo',
    ],
    [
      'more than 20 ops',
      {
        ops: Array.from({ length: 21 }, () => ({ op: 'flipH' })),
        applyTo: 'all',
      },
      'ops',
    ],
  ] as const) {
    test(`refuses ${label} as a malformed request`, async () => {
      const reply = await operation(item.id, 'edit', recipe)
      expect(reply.status).toBe(400)
      expect(['wpu_invalid_param', 'wpu_too_many_items']).toContain(
        reply.body.code,
      )
      expect(reply.body.data.param).toBe(param)
    })
  }

  test('answers 404 for an unknown item, before anything else', async () => {
    const reply = await plugin('POST', '/media/999999/edit', { body: {} })
    expect(reply.status).toBe(404)
    expect(reply.body.code).toBe('wpu_not_found')
  })

  test('lets one of two concurrent edits run and refuses the other with 409', async () => {
    const expectedModified = await modifiedAt(item.id)
    const body = {
      ops: [{ op: 'rotate', angle: 90 }],
      applyTo: 'all',
      expectedModified,
    }
    const replies = await Promise.all([
      plugin('POST', `/media/${item.id}/edit`, { body }),
      plugin('POST', `/media/${item.id}/edit`, { body }),
    ])
    const statuses = replies.map((reply) => reply.status).sort()
    expect(statuses).toEqual([200, 409])
    const refused = replies.find((reply) => reply.status === 409)
    expect(['wpu_locked', 'wpu_stale']).toContain(refused?.body.code)
    await operation(item.id, 'restore')
  })

  test('regenerates every sub-size and keeps in-place edits', async () => {
    await operation(item.id, 'edit', { ops: [{ op: 'flipH' }], applyTo: 'all' })
    const editedBytes = sha256(await download(item.source_url))
    const reply = await plugin('POST', `/media/${item.id}/regenerate`, {
      body: {},
    })
    expect(reply.status).toBe(200)
    PluginImageOpResponseSchema.parse(reply.body)
    // REST adds a `full` entry to the stored sizes.
    const sizes = Object.keys(
      (await media(item.id)).media_details.sizes,
    ).filter((name) => name !== 'full')
    expect(reply.body.sizesRegenerated).toBe(sizes.length)
    expect(reply.body).toMatchObject({
      edited: true,
      undoable: true,
      urlChanged: false,
    })
    expect(sha256(await download(item.source_url))).toBe(editedBytes)
    await operation(item.id, 'restore')
    expect(sha256(await download(item.source_url))).toBe(sha256(originalBytes))
  })

  // Regression: regenerate wrote its outputs over the live sub-size
  // files in place, which changed the recorded original's thumbnail (a hard link).
  test('keeps the original thumbnail through nothumb edit, regenerate and restore', async () => {
    const sizes = async () => (await media(item.id)).media_details.sizes
    const thumbnailUrl = (await sizes()).thumbnail.source_url
    const before = sha256(await download(thumbnailUrl))
    await operation(item.id, 'edit', {
      ops: [{ op: 'flipH' }],
      applyTo: 'nothumb',
    })
    const regenerated = await plugin('POST', `/media/${item.id}/regenerate`, {
      body: {},
    })
    expect(regenerated.body).toMatchObject({ undoable: true, restorable: true })
    // Every size is served while and after it is rebuilt.
    for (const size of Object.values(await sizes()) as Json[]) {
      expect(await served(size.source_url)).toBe(200)
    }
    const restored = await operation(item.id, 'restore')
    expect(restored.status).toBe(200)
    expect(sha256(await download(thumbnailUrl))).toBe(before)
    expect(sha256(await download(item.source_url))).toBe(sha256(originalBytes))
  })

  // Regression: a PDF regenerate discarded the old previews and
  // answered 200 even when no preview could be rendered.
  test('regenerates a PDF preview under the same names, or refuses with 415', async () => {
    const list = await rest(
      'GET',
      '/wp/v2/media?mime_type=application/pdf&per_page=1&_fields=id',
    )
    if (list.body.length === 0) return
    const id = list.body[0].id
    const first = await plugin('POST', `/media/${id}/regenerate`, { body: {} })
    if (first.status === 415) {
      expect(first.body).toMatchObject({
        code: 'wpu_unsupported_type',
        data: { mime: 'application/pdf' },
      })
      return
    }
    expect(first.status).toBe(200)
    const sizes = (await media(id)).media_details.sizes
    expect(sizes.full.source_url).toMatch(/-pdf\.jpg$/)
    expect(first.body.sizesRegenerated).toBe(Object.keys(sizes).length)
    const again = await plugin('POST', `/media/${id}/regenerate`, { body: {} })
    expect(again.status).toBe(200)
    const sizesAgain = (await media(id)).media_details.sizes
    expect(sizesAgain.full.source_url).toBe(sizes.full.source_url)
    for (const size of Object.values(sizesAgain) as Json[]) {
      expect(await served(size.source_url)).toBe(200)
    }
  })

  test('refuses to edit or regenerate types the image editor can’t handle (415)', async () => {
    const list = await rest(
      'GET',
      '/wp/v2/media?per_page=100&_fields=id,mime_type',
    )
    const video = list.body.find((entry: Json) =>
      entry.mime_type.startsWith('video/'),
    )
    if (!video) return
    const edit = await operation(video.id, 'edit', {
      ops: [{ op: 'flipH' }],
      applyTo: 'all',
    })
    expect(edit.status).toBe(415)
    expect(edit.body).toMatchObject({
      code: 'wpu_unsupported_type',
      data: { mime: video.mime_type },
    })
    const regenerate = await plugin('POST', `/media/${video.id}/regenerate`, {
      body: {},
    })
    expect(regenerate.status).toBe(415)
  })

  test.describe('replace', () => {
    test('swaps the file under the same URL and rebuilds the sizes', async () => {
      const target = await jpegCopy('test-replace.jpg')
      const replacement = await download(
        (await jpegCopy('test-replace-source.jpg', 400)).media_details.sizes
          .medium.source_url,
      )
      const reply = await replaceWith(
        target.id,
        'anything.jpg',
        replacement,
        'image/jpeg',
      )
      expect(reply.status).toBe(200)
      PluginImageOpResponseSchema.parse(reply.body)
      expect(reply.body).toMatchObject({
        urlChanged: false,
        edited: false,
        undoable: false,
        ...dimensions(replacement),
      })
      const after = await media(target.id)
      expect(after.source_url).toBe(target.source_url)
      expect(sha256(await download(target.source_url))).toBe(
        sha256(replacement),
      )
    })

    test('keeps old sub-size files whose dimensions no longer exist, until the item is deleted', async () => {
      const target = await jpegCopy('test-replace-aspect.jpg')
      const ratio = target.media_details.width / target.media_details.height
      const list = await rest(
        'GET',
        '/wp/v2/media?mime_type=image/jpeg&per_page=100&_fields=source_url,media_details',
      )
      const other = list.body.find(
        (item: Json) =>
          !item.media_details.original_image &&
          item.media_details.width >= 800 &&
          Math.abs(
            item.media_details.width / item.media_details.height - ratio,
          ) > 0.2,
      )
      expect(other, 'a seeded JPEG of another aspect ratio').toBeDefined()
      const folder = target.source_url.slice(
        0,
        target.source_url.lastIndexOf('/') + 1,
      )
      const subSizes = (item: Json) =>
        Object.entries(item.media_details.sizes as Record<string, Json>)
          .filter(([name]) => name !== 'full')
          .map(([, size]) => size.file as string)
      const before = subSizes(target)
      const originalBytes = await download(target.source_url)

      const reply = await replaceWith(
        target.id,
        'other-aspect.jpg',
        await download(other.source_url),
        'image/jpeg',
      )
      expect(reply.status).toBe(200)
      const after = await media(target.id)
      const current = new Set(subSizes(after))
      const kept = before.filter((file) => !current.has(file))
      expect(kept.length).toBeGreaterThan(0)
      for (const file of kept) {
        // Still served, so posts that embedded it keep an image ...
        expect(await served(`${folder}${file}?nocache=${Date.now()}`)).toBe(200)
      }
      // ... but never listed as a size of the item.
      const listed = JSON.stringify(after.media_details.sizes)
      for (const file of kept) expect(listed).not.toContain(file)

      // Replacing back to the first aspect ratio makes those names current sizes again.
      const back = await replaceWith(
        target.id,
        'back.jpg',
        originalBytes,
        'image/jpeg',
      )
      expect(back.status).toBe(200)
      const restored = new Set(subSizes(await media(target.id)))
      for (const file of kept) expect(restored.has(file)).toBe(true)

      // Deleting the item deletes every file, the kept ones included.
      const keptNow = subSizes(after).filter((file) => !restored.has(file))
      const deleted = await rest(
        'DELETE',
        `/wp/v2/media/${target.id}?force=true`,
      )
      expect(deleted.status).toBe(200)
      for (const file of [...keptNow, ...kept]) {
        expect(await served(`${folder}${file}?nocache=${Date.now()}`)).toBe(404)
      }
    })

    test('also keeps the sub-sizes from before an edit when an edited item is replaced', async () => {
      const target = await jpegCopy('test-replace-edited.jpg')
      const folder = target.source_url.slice(
        0,
        target.source_url.lastIndexOf('/') + 1,
      )
      const subSizes = (item: Json) =>
        Object.entries(item.media_details.sizes as Record<string, Json>)
          .filter(([name]) => name !== 'full')
          .map(([, size]) => size.file as string)
      const preEdit = subSizes(target)
      const replacement = await download(
        target.media_details.sizes.medium.source_url,
      )
      const side = Math.min(
        target.media_details.width,
        target.media_details.height,
      )
      // A square crop gives the sub-sizes other names; the undo stack keeps the old files.
      const edited = await operation(target.id, 'edit', {
        ops: [{ op: 'crop', x: 0, y: 0, width: side, height: side }],
        applyTo: 'all',
      })
      expect(edited.status).toBe(200)
      const afterEdit = new Set(subSizes(await media(target.id)))
      const replaced = await replaceWith(
        target.id,
        'after-edit.jpg',
        replacement,
        'image/jpeg',
      )
      expect(replaced.status).toBe(200)
      expect(replaced.body.undoable).toBe(false)
      const current = new Set(subSizes(await media(target.id)))
      const preEditOnly = preEdit.filter(
        (file) => !afterEdit.has(file) && !current.has(file),
      )
      expect(preEditOnly.length).toBeGreaterThan(0)
      for (const file of preEditOnly) {
        expect(await served(`${folder}${file}?nocache=${Date.now()}`)).toBe(200)
      }
      const deleted = await rest(
        'DELETE',
        `/wp/v2/media/${target.id}?force=true`,
      )
      expect(deleted.status).toBe(200)
      for (const file of preEditOnly) {
        expect(await served(`${folder}${file}?nocache=${Date.now()}`)).toBe(404)
      }
    })

    test('keeps a -scaled URL when the new image is under the threshold', async () => {
      const big = await bigJpeg()
      if (!big) return
      const target = await owned('test-replace-scaled.jpg', big, 'image/jpeg')
      expect(target.source_url).toMatch(/-scaled\.jpg$/)
      const small = await download(
        (await jpegCopy('test-replace-small.jpg')).source_url,
      )
      const reply = await replaceWith(
        target.id,
        'small.jpg',
        small,
        'image/jpeg',
      )
      expect(reply.status).toBe(200)
      expect(reply.body).toMatchObject({
        urlChanged: false,
        ...dimensions(small),
      })
      const after = await media(target.id)
      expect(after.source_url).toBe(target.source_url)
      expect(dimensions(await download(target.source_url))).toEqual(
        dimensions(small),
      )
      // No longer a scaled copy: the old unscaled original goes.
      expect(after.media_details.original_image).toBeUndefined()
    })

    test('scales an oversized replacement and keeps the URL of an unscaled item', async () => {
      const big = await bigJpeg()
      if (!big) return
      const target = await jpegCopy('test-replace-grow.jpg')
      const reply = await replaceWith(target.id, 'big.jpg', big, 'image/jpeg')
      expect(reply.status).toBe(200)
      expect(Math.max(reply.body.width, reply.body.height)).toBe(2560)
      const after = await media(target.id)
      expect(after.source_url).toBe(target.source_url)
      expect(after.media_details.original_image).toBeTruthy()
    })

    test('refuses another MIME type with 415 wpu_mime_mismatch', async () => {
      const reply = await replaceWith(
        item.id,
        'other.png',
        makePng(20, 20),
        'image/png',
      )
      expect(reply.status).toBe(415)
      expect(reply.body).toMatchObject({
        code: 'wpu_mime_mismatch',
        data: { mime: 'image/png', expected: 'image/jpeg' },
      })
    })

    test('needs a file (400) and a current expectedModified (409)', async () => {
      const form = new FormData()
      form.append('expectedModified', await modifiedAt(item.id))
      const noFile = await plugin('POST', `/media/${item.id}/replace`, { form })
      expect(noFile.status).toBe(400)
      expect(noFile.body.code).toBe('wpu_invalid_param')
      const stale = await replaceWith(
        item.id,
        'x.jpg',
        originalBytes,
        'image/jpeg',
        '2000-01-01T00:00:00Z',
      )
      expect(stale.status).toBe(409)
      expect(stale.body.code).toBe('wpu_stale')
    })
  })

  test.describe('as the Author', () => {
    test('can’t edit another user’s image (403) but can edit their own', async () => {
      const others = await operation(
        item.id,
        'edit',
        { ops: [{ op: 'flipH' }], applyTo: 'all' },
        authorLogin,
      )
      expect(others.status).toBe(403)
      expect(others.body.code).toBe('wpu_forbidden')
      const own = await owned(
        'test-author-edit.png',
        makePng(120, 80),
        'image/png',
        authorLogin,
      )
      const reply = await operation(
        own.id,
        'edit',
        { ops: [{ op: 'rotate', angle: 90 }], applyTo: 'all' },
        authorLogin,
      )
      expect(reply.status).toBe(200)
      expect(reply.body).toMatchObject({ width: 80, height: 120 })
      expect(dimensions(await download(own.source_url))).toEqual({
        width: 80,
        height: 120,
      })
    })
  })

  test('fills the edit keys of the wpu field', async () => {
    await operation(item.id, 'edit', { ops: [{ op: 'flipV' }], applyTo: 'all' })
    const reply = await rest('GET', `/wp/v2/media/${item.id}?_fields=id,wpu`)
    const field = reply.body.wpu
    expect(field).toMatchObject({
      edited: true,
      undoable: true,
      restorable: true,
      sizesPending: false,
    })
    expect(typeof field.editedAt).toBe('string')
    await operation(item.id, 'restore')
  })

  test('reports no pending sizes after editing a -scaled item below a size its original allows', async () => {
    // A 2560 px `-scaled` item cropped to 2000 px: core still measures the unscaled original,
    // for which `2048x2048` is possible, but the edited file is too small for it.
    // (Core never scales PNGs, so a generated image can't stand in for the seed's JPEG.)
    const big = await bigJpeg()
    if (!big) return
    const target = await owned('test-edit-scaled.jpg', big, 'image/jpeg')
    expect(target.media_details.original_image).toBeTruthy()
    const { width, height } = target.media_details
    const factor = 2000 / Math.max(width, height)
    const crop = {
      op: 'crop',
      x: 0,
      y: 0,
      width: Math.round(width * factor),
      height: Math.round(height * factor),
    }
    const edited = await operation(target.id, 'edit', {
      ops: [crop],
      applyTo: 'all',
    })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    expect(Math.max(edited.body.width, edited.body.height)).toBe(2000)

    const reply = await rest('GET', `/wp/v2/media/${target.id}?_fields=id,wpu`)
    const field = reply.body.wpu
    expect(field).toMatchObject({
      edited: true,
      undoable: true,
      restorable: true,
      sizesPending: false,
    })
  })
})
