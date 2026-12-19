import { UsageResponseSchema } from '../../shared/library-api.schema.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  authorLogin,
  Created,
  type Credentials,
  editorLogin,
  fileForm,
  type Json,
  makePng,
  PLUGIN,
  plugin,
  rest,
  send,
  setVariant,
  wpEvalJson,
  wpUrl,
} from '../support/plugin-api.ts'

// The companion plugin's GET|POST /usage and the usage index behind it. Hooks keep the index
// current, so most checks need no backfill; `complete` and the Visual Portfolio rescan need
// POST /maintenance/step.

// Uploads wait for WordPress to make every sub-size.
test.describe.configure({ mode: 'default', timeout: 120_000 })

const scratch = new Created()
test.afterAll(() => scratch.remove())

/** Runs the maintenance step until nothing is left. */
async function driveMaintenance(): Promise<void> {
  for (let step = 0; step < 200; step++) {
    const reply = await plugin('POST', '/maintenance/step', {
      body: { budgetMs: 5000 },
    })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    if (!reply.body.more && !reply.body.locked) return
  }
  throw new Error('Maintenance did not finish')
}

async function usageOf(
  ids: number[],
  as: Credentials | null = editorLogin,
): Promise<Map<number, Json>> {
  const reply = await plugin('GET', `/usage?ids=${ids.join(',')}`, { as })
  expect(reply.status).toBe(200)
  UsageResponseSchema.parse(reply.body)
  return new Map(reply.body.items.map((item: Json) => [item.id, item]))
}

function contextsIn(item: Json, postId: number | null): string[] {
  return item.refs.find((ref: Json) => ref.postId === postId)?.contexts ?? []
}

const imageBlock = (media: Json) =>
  `<!-- wp:image {"id":${media.id},"sizeSlug":"large"} -->\n<figure class="wp-block-image size-large"><img src="${media.source_url}" alt="" class="wp-image-${media.id}"/></figure>\n<!-- /wp:image -->`

test.describe('GET|POST /usage', () => {
  const media: Json[] = []
  let post: number

  test.beforeAll(async () => {
    for (let index = 0; index < 5; index++) {
      media.push(
        await scratch.upload(
          `test-usage-${index}.png`,
          makePng(400, 300),
          'image/png',
        ),
      )
    }
    const [a, b, c, d] = media
    const subSizeUrl = c.media_details.sizes?.medium?.source_url ?? c.source_url
    const content = [
      imageBlock(a),
      `<!-- wp:gallery {"linkTo":"none"} -->\n<figure class="wp-block-gallery has-nested-images">${imageBlock(b)}</figure>\n<!-- /wp:gallery -->`,
      `<!-- wp:paragraph -->\n<p>A link to <a href="${subSizeUrl}">a sub-size</a>.</p>\n<!-- /wp:paragraph -->`,
      `<!-- wp:shortcode -->\n[gallery ids="${d.id}"]\n<!-- /wp:shortcode -->`,
    ].join('\n\n')
    const created = await scratch.rest('POST', '/wp/v2/posts', {
      body: {
        title: 'Test usage post',
        status: 'publish',
        content,
        featured_media: a.id,
      },
    })
    expect(created.status).toBe(201)
    post = created.body.id
  })

  test('finds each context, one ref per post with all its contexts', async () => {
    const [a, b, c, d, unused] = media
    const usage = await usageOf([a.id, b.id, c.id, d.id, unused.id, 999999])
    expect(contextsIn(usage.get(a.id), post)).toEqual([
      'featured',
      'image-block',
    ])
    expect(contextsIn(usage.get(b.id), post)).toEqual(['gallery-block'])
    expect(contextsIn(usage.get(c.id), post)).toEqual(['content'])
    expect(contextsIn(usage.get(d.id), post)).toEqual(['shortcode-gallery'])
    expect(usage.get(unused.id)).toEqual({
      id: unused.id,
      count: 0,
      unreadable: 0,
      refs: [],
    })
    expect(usage.get(999999)).toEqual({
      id: 999999,
      count: 0,
      unreadable: 0,
      refs: [],
    })

    const ref = usage.get(a.id).refs[0]
    expect(ref).toMatchObject({
      postId: post,
      postType: 'post',
      postTypeLabel: 'Post',
      title: 'Test usage post',
      status: 'publish',
    })
    expect(ref.editUrl).toContain(`post=${post}`)
    expect(ref.viewUrl).toBeTruthy()
  })

  test('answers POST like GET, and keeps the request order', async () => {
    const ids = [media[3].id, media[0].id]
    const get = await plugin('GET', `/usage?ids=${ids.join(',')}`)
    const post = await plugin('POST', '/usage', { body: { ids } })
    expect(post.status).toBe(200)
    expect(post.body).toEqual(get.body)
    expect(post.body.items.map((item: Json) => item.id)).toEqual(ids)
  })

  test('reads a JSON object body whatever its content type', async () => {
    const ids = [media[3].id, media[0].id]
    const json = await plugin('POST', '/usage', { body: { ids } })
    const plain = await send(wpUrl(`/wp-json${PLUGIN}/usage`), {
      method: 'POST',
      as: editorLogin,
      headers: { 'Content-Type': 'text/plain' },
      raw: JSON.stringify({ ids }),
    })
    expect(json.status).toBe(200)
    expect(plain.status).toBe(200)
    expect(plain.body).toEqual(json.body)
  })

  test('follows post edits, and moves rev only when usage changed', async () => {
    const [a, b] = media
    const before = await plugin('GET', `/usage?ids=${a.id}`)
    await rest('POST', `/wp/v2/posts/${post}`, {
      body: { title: 'Test usage post (renamed)' },
    })
    const renamed = await plugin('GET', `/usage?ids=${a.id}`)
    expect(renamed.body.rev).toBe(before.body.rev)

    await rest('POST', `/wp/v2/posts/${post}`, {
      body: { content: imageBlock(a) },
    })
    const after = await usageOf([a.id, b.id])
    expect(contextsIn(after.get(a.id), post)).toEqual([
      'featured',
      'image-block',
    ])
    expect(after.get(b.id).count).toBe(0)
    const changed = await plugin('GET', `/usage?ids=${a.id}`)
    expect(changed.body.rev).not.toBe(before.body.rev)
  })

  test('drops the refs of a trashed post', async () => {
    const extra = await scratch.rest('POST', '/wp/v2/posts', {
      body: {
        title: 'Test trashed user',
        status: 'publish',
        content: imageBlock(media[4]),
      },
    })
    expect((await usageOf([media[4].id])).get(media[4].id).count).toBe(1)
    await rest('DELETE', `/wp/v2/posts/${extra.body.id}`)
    expect((await usageOf([media[4].id])).get(media[4].id).count).toBe(0)
  })

  test('lists site-level uses first, as postType "site"', async () => {
    const list = await rest('GET', '/wp/v2/media?per_page=100&_fields=id')
    const usage = await usageOf(list.body.map((item: Json) => item.id))
    const site = [...usage.values()]
      .flatMap((item: Json) => item.refs)
      .filter((ref: Json) => ref.postType === 'site')
    if (site.length === 0) return // The seed sets a logo and an icon; another stack may not.
    for (const ref of site) {
      expect(ref).toMatchObject({ postId: null, postTypeLabel: 'Site' })
      expect([
        'Site logo',
        'Site icon',
        'Visual Portfolio placeholder image',
      ]).toContain(ref.title)
    }
    for (const item of usage.values()) {
      const firstPostRef = item.refs.findIndex(
        (ref: Json) => ref.postId !== null,
      )
      const lastSiteRef = item.refs.findLastIndex(
        (ref: Json) => ref.postId === null,
      )
      if (firstPostRef >= 0 && lastSiteRef >= 0)
        expect(lastSiteRef).toBeLessThan(firstPostRef)
    }
  })

  for (const [label, query] of [
    ['no ids', ''],
    ['a zero id', '?ids=0'],
    ['junk', '?ids=1,abc'],
  ]) {
    test(`rejects ${label} with 400 wpu_invalid_param`, async () => {
      const reply = await plugin('GET', `/usage${query}`)
      expect(reply.status).toBe(400)
      expect(reply.body.code).toBe('wpu_invalid_param')
    })
  }

  test('reads ids like every other route: integers only, duplicates answered once', async () => {
    const item = await scratch.upload(
      'test-usage-ids.png',
      makePng(20, 20),
      'image/png',
    )
    const get = await plugin('GET', `/usage?ids=${item.id},${item.id}`)
    expect(get.status).toBe(200)
    expect(get.body.items.map((entry: Json) => entry.id)).toEqual([item.id])
    const post = await plugin('POST', '/usage', {
      body: { ids: [item.id, item.id] },
    })
    expect(post.body.items.map((entry: Json) => entry.id)).toEqual([item.id])
    const float = await send(wpUrl(`/wp-json${PLUGIN}/usage`), {
      method: 'POST',
      as: editorLogin,
      raw: `{"ids":[${item.id}.0]}`,
    })
    expect(float.status).toBe(400)
    expect(float.body).toMatchObject({
      code: 'wpu_invalid_param',
      data: { param: 'ids' },
    })
    await plugin('POST', '/media/delete', { body: { ids: [item.id] } })
  })

  test('rejects more than 100 ids with wpu_too_many_items', async () => {
    const reply = await plugin('POST', '/usage', {
      body: { ids: Array.from({ length: 101 }, (_, i) => i + 1) },
    })
    expect(reply.body).toMatchObject({
      code: 'wpu_too_many_items',
      data: { max: 100 },
    })
  })

  test('reports complete once the maintenance step has scanned everything', async () => {
    await driveMaintenance()
    const reply = await plugin('GET', `/usage?ids=${media[0].id}`)
    expect(reply.body.complete).toBe(true)
  })

  test.describe('as the Author', () => {
    test('only counts another user’s private post', async () => {
      const image = await scratch.upload(
        'test-usage-private.png',
        makePng(64, 64),
        'image/png',
      )
      const created = await scratch.rest('POST', '/wp/v2/posts', {
        body: {
          title: 'Test private user',
          status: 'private',
          content: imageBlock(image),
        },
      })
      expect(created.status).toBe(201)
      const asEditor = await usageOf([image.id])
      expect(asEditor.get(image.id).refs[0].title).toBe('Test private user')
      const asAuthor = await usageOf([image.id], authorLogin)
      expect(asAuthor.get(image.id)).toEqual({
        id: image.id,
        count: 1,
        unreadable: 1,
        refs: [],
      })
    })
  })
})

test.describe('Visual Portfolio usage', () => {
  let active = false
  const media: Json[] = []
  let post: number

  test.beforeAll(async () => {
    active = (await rest('GET', '/wp/v2/types/vp_lists')).status !== 404
    for (let index = 0; index < 3; index++) {
      media.push(
        await scratch.upload(
          `test-vp-${index}.png`,
          makePng(64, 64),
          'image/png',
        ),
      )
    }
    const [a, b, c] = media
    const block = {
      block_id: 'vptest01',
      content_source: 'images',
      images: [
        { id: a.id, imgUrl: a.source_url },
        { imgUrl: 'https://example.com/external.jpg' },
      ],
    }
    const loop = {
      block_id: 'vptest02',
      queryType: 'images',
      imagesQuery: { images: [{ id: b.id }, { id: c.id }] },
    }
    const content = [
      `<!-- wp:visual-portfolio/block ${JSON.stringify(block)} /-->`,
      `<!-- wp:visual-portfolio/loop ${JSON.stringify(loop)} -->\n<div class="wp-block-visual-portfolio-loop"></div>\n<!-- /wp:visual-portfolio/loop -->`,
    ].join('\n\n')
    const created = await scratch.rest('POST', '/wp/v2/posts', {
      body: { title: 'Test VP post', status: 'publish', content },
    })
    post = created.body.id
  })

  test('reads the block’s images and the Gallery Loop’s imagesQuery while Visual Portfolio is active', async () => {
    const usage = await usageOf(media.map((item) => item.id))
    for (const item of media) {
      expect(contextsIn(usage.get(item.id), post)).toEqual(
        active ? ['visual-portfolio'] : [],
      )
    }
  })

  test('reports saved layouts on the layout and on the posts that embed them', async () => {
    if (!active) return
    const list = await rest('GET', '/wp/v2/media?per_page=100&_fields=id')
    const usage = await usageOf(list.body.map((item: Json) => item.id))
    const byPost = new Map<number, Set<number>>()
    const layoutImages = new Set<number>()
    for (const item of usage.values()) {
      for (const ref of item.refs) {
        if (!ref.contexts.includes('visual-portfolio')) continue
        if (ref.postType === 'vp_lists') layoutImages.add(item.id)
        if (!byPost.has(ref.postId)) byPost.set(ref.postId, new Set())
        byPost.get(ref.postId)?.add(item.id)
      }
    }
    const embeds = await rest(
      'GET',
      '/wp/v2/posts?search=saved%20layouts&_fields=id,title',
    )
    if (layoutImages.size === 0 || embeds.body.length === 0) return // No seeded saved layouts.
    for (const embed of embeds.body) {
      expect([...(byPost.get(embed.id) ?? [])].sort()).toEqual(
        [...layoutImages].sort(),
      )
    }
  })

  test('drops and restores the context when Visual Portfolio is switched off and on', async () => {
    if (!active) return
    await toggleVisualPortfolio(false)
    try {
      const off = await usageOf([media[0].id])
      expect(contextsIn(off.get(media[0].id), post)).toEqual([])
    } finally {
      await toggleVisualPortfolio(true)
    }
    await driveMaintenance()
    const on = await usageOf([media[0].id])
    expect(contextsIn(on.get(media[0].id), post)).toEqual(['visual-portfolio'])
  })
})

test.describe('[gallery] without ids', () => {
  let post: number
  let other: number
  const images: Json[] = []

  /** Uploads a PNG attached to `parent` (core REST's `post` field). */
  async function uploadAttached(name: string, parent: number): Promise<Json> {
    const form = fileForm(name, makePng(32, 32), 'image/png')
    form.append('post', String(parent))
    const reply = await scratch.rest('POST', '/wp/v2/media', { form })
    expect(reply.status).toBe(201)
    return reply.body
  }

  const galleryOf = async (id: number, source: number) =>
    contextsIn((await usageOf([id])).get(id), source)

  test.beforeAll(async () => {
    // A classic post (no blocks) with an id-less gallery, and a block post whose
    // gallery shows the first post's attached images minus one.
    const created = await scratch.rest('POST', '/wp/v2/posts', {
      body: {
        title: 'Test attached gallery',
        status: 'publish',
        content: 'Our photos:\n\n[gallery columns="2"]',
      },
    })
    expect(created.status).toBe(201)
    post = created.body.id
    images.push(await uploadAttached('test-attached-0.png', post))
    images.push(await uploadAttached('test-attached-1.png', post))
    const elsewhere = await scratch.rest('POST', '/wp/v2/posts', {
      body: {
        title: 'Test gallery of another post',
        status: 'draft',
        content: `<!-- wp:shortcode -->\n[gallery id="${post}" exclude="${images[1].id}"]\n<!-- /wp:shortcode -->`,
      },
    })
    expect(elsewhere.status).toBe(201)
    other = elsewhere.body.id
  })

  test('counts the images attached to the post as shortcode-gallery, also from [gallery id=N]', async () => {
    const [shown, excluded] = images
    expect(await galleryOf(shown.id, post)).toEqual(['shortcode-gallery'])
    expect(await galleryOf(excluded.id, post)).toEqual(['shortcode-gallery'])
    expect(await galleryOf(shown.id, other)).toEqual(['shortcode-gallery'])
    expect(await galleryOf(excluded.id, other)).toEqual([])
  })

  test('follows detach and attach through core REST and /media/batch', async () => {
    const [shown] = images
    const detached = await rest('POST', `/wp/v2/media/${shown.id}`, {
      body: { post: 0 },
    })
    expect(detached.status).toBe(200)
    expect(await galleryOf(shown.id, post)).toEqual([])
    expect(await galleryOf(shown.id, other)).toEqual([])

    const attached = await plugin('POST', '/media/batch', {
      body: { items: [{ id: shown.id, set: { post } }] },
    })
    expect(attached.status).toBe(200)
    expect(attached.body.results[0].ok).toBe(true)
    expect(await galleryOf(shown.id, post)).toEqual(['shortcode-gallery'])
    expect(await galleryOf(shown.id, other)).toEqual(['shortcode-gallery'])
  })

  test('follows wp-admin’s Attach and Detach (wp_media_attach_action)', async () => {
    const [shown] = images
    // What wp_media_attach_action() does: SQL, then the action per item.
    const move = (parent: number, action: string, hookParent: number) =>
      wpEvalJson(`
          global $wpdb;
          $wpdb->update( $wpdb->posts, array( 'post_parent' => ${parent} ), array( 'ID' => ${shown.id} ) );
          do_action( 'wp_media_attach_action', '${action}', ${shown.id}, ${hookParent} );
          clean_attachment_cache( ${shown.id} );
          echo 'true';
        `)
    await move(0, 'detach', post)
    expect(await galleryOf(shown.id, post)).toEqual([])
    await move(post, 'attach', post)
    expect(await galleryOf(shown.id, post)).toEqual(['shortcode-gallery'])
  })

  test('drops a trashed attached image from the gallery and brings it back on restore (trash=on)', async () => {
    const [shown] = images
    await setVariant({ trash: 'on' })
    try {
      const trashed = await plugin('POST', '/media/trash', {
        body: { ids: [shown.id] },
      })
      expect(trashed.status).toBe(200)
      expect(trashed.body.results[0].ok).toBe(true)
      expect(await galleryOf(shown.id, post)).toEqual([])
      expect(await galleryOf(shown.id, other)).toEqual([])

      const restored = await plugin('POST', '/trash/restore', {
        body: { ids: [shown.id] },
      })
      expect(restored.status).toBe(200)
      expect(restored.body.results[0].ok).toBe(true)
      expect(await galleryOf(shown.id, post)).toEqual(['shortcode-gallery'])
      expect(await galleryOf(shown.id, other)).toEqual(['shortcode-gallery'])
    } finally {
      await setVariant({ trash: 'off' })
    }
  })

  test('rescans once per request, and never for non-images (one gallery query for many events)', async () => {
    const [shown] = images
    const result = await wpEvalJson(`
        use WpUpload\\Companion\\Index\\UsageIndex;
        $queries = 0;
        add_filter( 'query', function ( $sql ) use ( &$queries ) {
          if ( false !== strpos( $sql, '[gallery' ) ) {
            $queries++;
          }
          return $sql;
        } );
        $before = clone get_post( ${shown.id} );
        $after  = clone $before;
        $after->post_status = 'trash';
        // Three changes in one request (as /media/trash with three ids would make).
        for ( $i = 0; $i < 3; $i++ ) {
          UsageIndex::on_attachment_updated( ${shown.id}, $after, $before );
        }
        UsageIndex::flush_gallery_parents();
        $for_images = $queries;
        $queries    = 0;
        // The same change to a non-image: no [gallery] shows it.
        $before->post_mime_type = 'application/pdf';
        $after->post_mime_type  = 'application/pdf';
        UsageIndex::on_attachment_updated( ${shown.id}, $after, $before );
        UsageIndex::flush_gallery_parents();
        echo wp_json_encode( array( $for_images, $queries ) );
      `)
    expect(result).toEqual([1, 0])
    // Nothing really changed, so the rescans found the same usage.
    expect(await galleryOf(shown.id, post)).toEqual(['shortcode-gallery'])
  })

  test('adds a new upload attached to the post at once', async () => {
    const late = await uploadAttached('test-attached-late.png', post)
    expect(await galleryOf(late.id, post)).toEqual(['shortcode-gallery'])
    await rest('DELETE', `/wp/v2/media/${late.id}?force=true`)
  })
})

test.describe('rescans after a parser upgrade or a deferred rescan (complete stays honest)', () => {
  const complete = async () =>
    (await plugin('GET', '/usage?ids=1')).body.complete as boolean
  const outdatedRows = async () =>
    Number(
      await wpEvalJson(
        `global $wpdb; echo wp_json_encode( (int) $wpdb->get_var( 'SELECT COUNT(*) FROM ' . $wpdb->prefix . 'wpu_usage_sources WHERE row_version < ' . WpUpload\\Companion\\Index\\UsageIndex::ROW_VERSION ) );`,
      ),
    )

  test('is incomplete after an update with a new parser, until every post is rescanned', async () => {
    await driveMaintenance()
    expect(await complete()).toBe(true)
    // What an index built by the previous release (parser 2) looks like.
    await wpEvalJson(`
        $state = get_option( 'wpu_usage_index_state' );
        $state['parser'] = 2;
        update_option( 'wpu_usage_index_state', $state );
        global $wpdb;
        $wpdb->query( 'UPDATE ' . $wpdb->prefix . 'wpu_usage_sources SET row_version = 2' );
        echo 'true';
      `)
    expect(await complete()).toBe(false)
    expect(await outdatedRows()).toBeGreaterThan(0)
    await driveMaintenance()
    expect(await complete()).toBe(true)
    expect(await outdatedRows()).toBe(0)
  })

  test('is incomplete while posts left for the maintenance step wait', async () => {
    await driveMaintenance()
    // A rescan that deferred a post (row_version 0), then the /info consistency check.
    await wpEvalJson(`
        global $wpdb;
        $wpdb->query( 'UPDATE ' . $wpdb->prefix . 'wpu_usage_sources SET row_version = 0 WHERE source_id > 0 ORDER BY source_id LIMIT 1' );
        WpUpload\\Companion\\Index\\UsageIndex::check_consistency( false );
        echo 'true';
      `)
    expect(await complete()).toBe(false)
    await driveMaintenance()
    expect(await complete()).toBe(true)
    expect(await outdatedRows()).toBe(0)
  })
})

test.describe('Visual Portfolio’s placeholder image', () => {
  let placeholder = 0

  test.beforeAll(async () => {
    placeholder = Number(
      await wpEvalJson(
        "$general = get_option( 'vp_general' ); echo wp_json_encode( is_array( $general ) ? (int) ( $general['no_image'] ?? 0 ) : 0 );",
      ),
    )
  })

  test('is used by Visual Portfolio, as a site-level ref', async () => {
    if (placeholder <= 0) return // No Visual Portfolio on this stack.
    const item = (await usageOf([placeholder])).get(placeholder)
    expect(item.count).toBe(1)
    expect(item.refs[0]).toMatchObject({
      postId: null,
      postType: 'site',
      postTypeLabel: 'Site',
      title: 'Visual Portfolio placeholder image',
      viewUrl: null,
      contexts: ['visual-portfolio'],
    })
    // The app user is an Editor: no access to Visual Portfolio's settings.
    expect(item.refs[0].editUrl).toBeNull()
  })

  test('follows the option, and Visual Portfolio being switched off and on', async () => {
    if (placeholder <= 0) return
    const other = await scratch.upload(
      'test-vp-placeholder.png',
      makePng(16, 16),
      'image/png',
    )
    const setPlaceholder = (id: number) =>
      wpEvalJson(
        `$general = get_option( 'vp_general' ); $general['no_image'] = ${id}; update_option( 'vp_general', $general ); echo 'true';`,
      )
    try {
      await setPlaceholder(other.id)
      const swapped = await usageOf([placeholder, other.id])
      expect(swapped.get(placeholder).count).toBe(0)
      expect(contextsIn(swapped.get(other.id), null)).toEqual([
        'visual-portfolio',
      ])
    } finally {
      await setPlaceholder(placeholder)
    }
    expect((await usageOf([placeholder])).get(placeholder).count).toBe(1)

    await toggleVisualPortfolio(false)
    try {
      expect((await usageOf([placeholder])).get(placeholder).count).toBe(0)
    } finally {
      await toggleVisualPortfolio(true)
    }
    await driveMaintenance()
    expect((await usageOf([placeholder])).get(placeholder).count).toBe(1)
  })
})

/** The `vp` variant: hides Visual Portfolio without deactivating it. */
function toggleVisualPortfolio(on: boolean): Promise<void> {
  return setVariant({ vp: on ? 'on' : 'off' })
}
