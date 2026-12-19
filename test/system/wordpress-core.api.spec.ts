import { expect, apiTest as test } from '../support/fixtures.ts'
import { useStackEnv } from '../support/server-in-process.ts'
import {
  createPost,
  deleteMedia,
  deletePost,
  uniqueName,
  uploadImage,
  wp,
  wpJson,
  wpRoute,
} from '../support/wordpress.ts'

// What the server relies on from WordPress core itself, asked the way the
// server asks (server/src/lib/library/normalise/items.ts, pluginClient.ts),
// as the app user (an Editor). The server's mapping of the error answers is
// covered by server/src/lib/library/errors.spec.ts.

useStackEnv()
const { MEDIA_FIELDS } = await import(
  '../../server/src/lib/library/normalise/items.ts'
)

type Media = Record<string, unknown> & {
  id: number
  post?: number
  media_details?: { sizes?: Record<string, unknown> }
  _links?: Record<string, { href: string; post_type?: string }[]>
}

/** The server's hydration query (`fetchMedia`). */
function hydrationQuery(ids: number[], view: 'tile' | 'full'): string {
  return new URLSearchParams({
    include: ids.join(','),
    per_page: String(ids.length),
    orderby: 'include',
    status: 'inherit,private,trash',
    context: 'view',
    _fields: MEDIA_FIELDS[view].join(','),
  }).toString()
}

test('include= hydrates 100 ids in any status, with only the asked fields', async ({
  request,
}) => {
  const listed = await wpJson<{ id: number }[]>(
    request,
    'app',
    'GET',
    'wp/v2/media?per_page=100&orderby=id&order=desc&_fields=id',
  )
  const ids = listed.map((entry) => entry.id)
  expect(ids.length).toBe(100)

  const media = await wpJson<Media[]>(
    request,
    'app',
    'GET',
    `wp/v2/media?${hydrationQuery([...ids].reverse(), 'tile')}`,
  )
  expect(media.map((entry) => entry.id).sort()).toEqual([...ids].sort())
  const allowed = new Set(MEDIA_FIELDS.tile.map((f) => f.split('.')[0]))
  for (const entry of media) {
    for (const key of Object.keys(entry)) expect(allowed).toContain(key)
    // WordPress 7.0+ reports the original upload's name.
    expect(typeof entry.filename).toBe('string')
    expect(entry.date_gmt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/)
  }
})

test('the tile view carries the sizes WordPress generated', async ({
  request,
}) => {
  // Its own upload, big enough for sub-sizes: other specs' leftovers in the
  // library may be too small for any.
  const id = await uploadImage(
    request,
    'app',
    uniqueName('tilesizes'),
    800,
    600,
  )
  try {
    const [entry] = await wpJson<Media[]>(
      request,
      'app',
      'GET',
      `wp/v2/media?${hydrationQuery([id], 'tile')}`,
    )
    const sizes = entry?.media_details?.sizes ?? {}
    expect(Object.keys(sizes)).toEqual(
      expect.arrayContaining(['thumbnail', 'medium', 'full']),
    )
    for (const [name, size] of Object.entries(sizes)) {
      expect(size, name).toMatchObject({
        source_url: expect.any(String),
        width: expect.any(Number),
        height: expect.any(Number),
      })
    }
  } finally {
    await deleteMedia(request, id)
  }
})

test('attached items link to their parent, which an Editor may read and edit', async ({
  request,
}) => {
  const all = await wpJson<{ id: number; post: number }[]>(
    request,
    'app',
    'GET',
    'wp/v2/media?per_page=100&_fields=id,post',
  )
  const attached = all.filter((entry) => entry.post > 0).slice(0, 5)
  expect(attached.length).toBeGreaterThan(0)

  const media = await wpJson<Media[]>(
    request,
    'app',
    'GET',
    `wp/v2/media?${hydrationQuery(
      attached.map((entry) => entry.id),
      'full',
    )}`,
  )
  for (const entry of media) {
    const link = entry._links?.['wp:attached-to']?.[0]
    expect(link?.href, `item ${entry.id}`).toMatch(
      /\/wp-json\/wp\/v2\/[a-z_-]+\/\d+$/,
    )
    expect(link?.post_type).toBeTruthy()
    const route = new URL(link?.href ?? '').pathname.replace('/wp-json/', '')
    const parent = await wpJson<{
      id: number
      status: string
      _links: { self: { targetHints?: { allow?: string[] } }[] }
    }>(
      request,
      'app',
      'GET',
      `${route}?context=view&_fields=id,type,status,link,title,_links`,
    )
    expect(parent.id).toBe(entry.post)
    // The server reads "may edit" from the self link's allowed methods.
    expect(parent._links.self[0]?.targetHints?.allow).toContain('PUT')
  }
})

test('another user’s draft answers an Author 403, which the server shows as "unreadable"', async ({
  request,
}) => {
  const postId = await createPost(request, 'app', {
    title: 'Parent an Author can’t read',
    status: 'draft',
  })
  try {
    const route = `wp/v2/posts/${postId}?context=view&_fields=id,type,status,link,title,_links`
    const asEditor = await wpJson<{ status: string }>(
      request,
      'app',
      'GET',
      route,
    )
    expect(asEditor.status).toBe('draft')
    expect((await wp(request, 'author', 'GET', route)).status()).toBe(403)
  } finally {
    await deletePost(request, postId)
  }
})

test('post types carry their singular labels', async ({ request }) => {
  const types = await wpJson<
    Record<string, { labels?: { singular_name?: string } }>
  >(request, 'app', 'GET', 'wp/v2/types?context=edit')
  expect(types.post?.labels?.singular_name).toBe('Post')
  expect(types.page?.labels?.singular_name).toBe('Page')
})

test('WordPress answers a rejected Application Password with 401', async ({
  request,
}) => {
  const response = await request.get(wpRoute('wp/v2/users/me'), {
    headers: {
      Authorization: `Basic ${Buffer.from('nobody:wrong').toString('base64')}`,
    },
  })
  expect(response.status()).toBe(401)
})

test('WordPress answers an unknown plugin route with 404 rest_no_route', async ({
  request,
}) => {
  const response = await wp(request, 'app', 'GET', 'wp-upload/v1/no-such-route')
  expect(response.status()).toBe(404)
  expect((await response.json()).code).toBe('rest_no_route')
})

test('WordPress answers a bad parameter with 400 rest_invalid_param and the parameter', async ({
  request,
}) => {
  const response = await wp(request, 'app', 'GET', 'wp/v2/media?per_page=1000')
  expect(response.status()).toBe(400)
  const body = await response.json()
  expect(body.code).toBe('rest_invalid_param')
  expect(body.data.params).toMatchObject({ per_page: expect.any(String) })
})
