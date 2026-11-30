// GET /facets (plugin-api.md §5.3, server-api.md §7.4).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { UsageResponseSchema } from '../../../shared/library-api.schema.ts'
import type { Facets } from '../../../shared/library-api.ts'
import { anonymous, type Client, editor, PLUGIN } from './support/http.ts'
import {
  collection,
  drainMaintenance,
  ensureMediaIndexReady,
  expectError,
  facets,
  folderTree,
  hydrate,
  ids,
  info,
  parse,
  type Query,
  type Row,
  toRows,
} from './support/library.ts'
import {
  asAuthor,
  authorAvailable,
  resetVariant,
  SKIP_REASON,
  setVariant,
  variantsAvailable,
  WP_EVAL_SKIP_REASON,
  wpEval,
  wpEvalAvailable,
  wpEvalJson,
} from './support/variants.ts'

/** Counts of /collection rows, computed on the test side. */
async function expectedCounts(query: Query) {
  const rows = toRows((await collection(query)).rows)
  const items = await hydrate(rows.map((row) => row.id))
  const kinds = rows.map((row) => row.kind)
  return {
    total: rows.length,
    bytes: rows.reduce(
      (sum, row) => sum + (items.get(row.id)?.wpu.filesize ?? 0),
      0,
    ),
    types: {
      image: kinds.filter((kind) => kind <= 1).length,
      video: kinds.filter((kind) => kind === 2).length,
      audio: kinds.filter((kind) => kind === 3).length,
      document: kinds.filter((kind) => kind >= 4).length,
    },
    missingAlt: rows.filter(
      (row) =>
        row.kind <= 1 && (items.get(row.id)?.alt_text ?? '').trim() === '',
    ).length,
  }
}

describe('GET /facets', () => {
  const queries: Query[] = [
    {},
    { type: 'image' },
    { alt: 'missing' },
    { folder: 0 },
    { folder: 0, alt: 'missing' },
    { orient: 'landscape', size: 'gt1' },
    { q: 'a' },
    { month: '2024-05' },
  ]

  for (const query of queries) {
    it(`describes exactly the collection for ${JSON.stringify(query)}`, async () => {
      const body = await facets(query)
      const expected = await expectedCounts(query)
      expect(body.view).toMatchObject(expected)
      expect(body.view.editable).toBe(body.view.total)
      expect(body.query).toEqual((await collection(query)).query)
    })
  }

  it('describes the folder alone (no other filter) in `folder` and `months`', async () => {
    const tree = await folderTree()
    const folderId = tree.folders[0]?.id ?? 0
    const filtered = await facets({
      folder: folderId,
      type: 'image',
      alt: 'missing',
    })
    const plain = await facets({ folder: folderId })
    expect(filtered.folder).toEqual(plain.view)
    expect(plain.folder).toEqual(plain.view)
    expect(plain.view.total).toBe(tree.folders[0]?.count)
    const monthTotal = plain.months.reduce((sum, month) => sum + month.count, 0)
    expect(monthTotal).toBe(plain.folder.total)
    const months = plain.months.map((month) => month.month)
    expect([...months].sort().reverse()).toEqual(months)
  })

  it('counts every month of All files, newest first', async () => {
    const body = await facets()
    expect(body.months.reduce((sum, month) => sum + month.count, 0)).toBe(
      body.folder.total,
    )
    for (const month of body.months.slice(0, 3)) {
      expect((await collection({ month: month.month })).total).toBe(month.count)
    }
  })

  it('describes the Trash in view and folder, with no months', async () => {
    const body = await facets({ folder: 'trash' })
    expect(body.months).toEqual([])
    expect(body.folder).toEqual(body.view)
    expect(body.view.total).toBe((await collection({ folder: 'trash' })).total)
  })

  it('reports usage as incomplete and every item unused while the usage index is a stub', async () => {
    const { features } = await info()
    const body = await facets()
    expect(body.indexComplete).toBe(true)
    if (!features.includes('usage')) {
      expect(body.usageComplete).toBe(false)
      expect(body.view.unused).toBe(body.view.total)
    } else {
      expect(body.view.unused).toBeLessThanOrEqual(body.view.total)
    }
  })

  it('accepts and ignores sort; validates like /collection', async () => {
    const sorted = await facets({ sort: 'title-asc' })
    expect(sorted.view).toEqual((await facets()).view)
    expectError(
      await editor.get(`${PLUGIN}/facets`, { type: 'photo' }),
      400,
      'wpu_invalid_param',
    )
    expectError(
      await editor.get(`${PLUGIN}/facets`, { folder: 999999 }),
      404,
      'wpu_folder_not_found',
    )
    expectError(await anonymous.get(`${PLUGIN}/facets`), 403, 'wpu_forbidden')
  })

  it.skipIf(!authorAvailable)(
    'counts an Author’s own items as editable',
    async () => {
      await asAuthor(async (author) => {
        const { user } = await info(author)
        const body = await facets({}, author)
        const rows = toRows((await collection({}, author)).rows)
        const items = await hydrate(
          rows.map((row) => row.id),
          author,
        )
        const own = rows.filter(
          (row) => items.get(row.id)?.author === user.id,
        ).length
        expect(body.view.total).toBe(rows.length)
        expect(body.view.editable).toBe(own)
      })
    },
  )
})

describe.skipIf(!variantsAvailable)(
  `GET /facets without FileBird (${SKIP_REASON})`,
  () => {
    afterAll(() => resetVariant())

    it('answers 409 for folder filters, and works for All files', async () => {
      setVariant({ filebird: 'off' })
      expectError(
        await editor.get(`${PLUGIN}/facets`, { folder: 0 }),
        409,
        'wpu_filebird_inactive',
      )
      expect((await facets()).view.total).toBeGreaterThan(0)
    })
  },
)

// D67: faceted counts for the filter controls (feature `facets-controls`).

const TYPES = ['image', 'video', 'audio', 'document'] as const
const SIZES = ['gt1', 'gt5'] as const
const ORIENTS = ['landscape', 'portrait', 'square'] as const

function without(query: Query, param: string): Query {
  const { [param]: _dropped, ...rest } = query
  return rest
}

async function totalFor(query: Query, user: Client): Promise<number> {
  return (await collection(query, user)).total
}

/** Each dimension as the /collection total of the query with that dimension's filter swapped. */
async function expectedControls(query: Query, user: Client = editor) {
  const counted = async <K extends string>(
    param: string,
    values: readonly K[],
  ): Promise<Record<K, number>> => {
    const counts = {} as Record<K, number>
    for (const value of values) {
      counts[value] = await totalFor(
        { ...without(query, param), [param]: value },
        user,
      )
    }
    return counts
  }
  // The folder's months are a superset of the months of any filtered view.
  const candidates = (await facets({ folder: query.folder ?? 'all' }, user))
    .months
  const months: { month: string; count: number }[] = []
  for (const { month } of candidates) {
    const count = await totalFor({ ...without(query, 'month'), month }, user)
    if (count > 0) months.push({ month, count })
  }
  return {
    types: await counted('type', TYPES),
    missingAlt: await totalFor(
      { ...without(query, 'alt'), alt: 'missing' },
      user,
    ),
    months,
    sizes: await counted('size', SIZES),
    orients: await counted('orient', ORIENTS),
  }
}

function orientOf(row: Row): string | null {
  if (row.width <= 0 || row.height <= 0) return null
  if (row.width * 10 > row.height * 11) return 'landscape'
  if (row.width * 10 < row.height * 9) return 'portrait'
  return 'square'
}

// An older plugin (the `oldest` install, once a release predates D67) has neither.
const controlsAvailable =
  (await editor.get(`${PLUGIN}/info`)).body?.features?.includes(
    'facets-controls',
  ) === true

it('answers controls exactly when it advertises facets-controls', async () => {
  const { features } = await info()
  const queries: Query[] = [{}, { folder: 'trash' }, { q: 'a', type: 'image' }]
  for (const query of queries) {
    expect('controls' in (await facets(query))).toBe(
      features.includes('facets-controls'),
    )
  }
})

describe.skipIf(!controlsAvailable)('GET /facets controls (D67)', () => {
  let month = ''

  beforeAll(async () => {
    month = (await facets()).months[0]?.month ?? ''
  })

  it('has a month to filter by', () => {
    expect(month).not.toBe('')
  })

  it('equals the view counts and the folder months without filters', async () => {
    const body = await facets({ folder: 0 })
    expect(body.controls?.types).toEqual(body.view.types)
    expect(body.controls?.missingAlt).toBe(body.view.missingAlt)
    expect(body.controls?.months).toEqual(body.months)
  })

  const variants: [string, () => Query][] = [
    ['no filter', () => ({})],
    ['type', () => ({ type: 'image' })],
    ['missing alt', () => ({ alt: 'missing' })],
    ['size', () => ({ size: 'gt1' })],
    ['orientation', () => ({ orient: 'portrait' })],
    ['month', () => ({ month })],
    [
      'Uncategorized, type and missing alt',
      () => ({ folder: 0, type: 'image', alt: 'missing' }),
    ],
    ['search and size', () => ({ q: 'a', size: 'gt1' })],
    ['search and type', () => ({ q: 'a', type: 'video' })],
    [
      'month, orientation and type',
      () => ({ month, orient: 'landscape', type: 'image' }),
    ],
    [
      'every filter',
      () => ({
        q: 'a',
        type: 'image',
        alt: 'missing',
        size: 'gt1',
        orient: 'landscape',
        month,
      }),
    ],
  ]
  for (const [name, variant] of variants) {
    it(`counts every dimension like /collection: ${name}`, async () => {
      const query = variant()
      expect((await facets(query)).controls).toEqual(
        await expectedControls(query),
      )
    })
  }

  it('counts within one folder', async () => {
    const tree = await folderTree()
    const query = {
      folder: tree.folders[0]?.id ?? 0,
      type: 'image',
      size: 'gt1',
    }
    expect((await facets(query)).controls).toEqual(
      await expectedControls(query),
    )
  })

  it.skipIf(!authorAvailable)(
    'counts only what an Author may see',
    async () => {
      await asAuthor(async (author) => {
        const queries: Query[] = [
          {},
          { type: 'image', alt: 'missing' },
          { folder: 0, orient: 'landscape', size: 'gt1' },
        ]
        for (const query of queries) {
          expect(
            (await facets(query, author)).controls,
            JSON.stringify(query),
          ).toEqual(await expectedControls(query, author))
        }
      })
    },
  )

  it('describes the Trash, with no months', async () => {
    const body = await facets({ folder: 'trash', type: 'image' })
    const rows = toRows((await collection({ folder: 'trash' })).rows)
    const items = await hydrate(
      rows.map((row) => row.id),
      editor,
      'trash',
    )
    const filesize = (row: Row) => items.get(row.id)?.wpu.filesize ?? 0
    expect(body.controls).toEqual({
      types: body.view.types,
      missingAlt: body.view.missingAlt,
      months: [],
      sizes: {
        gt1: rows.filter((row) => filesize(row) > 1_000_000).length,
        gt5: rows.filter((row) => filesize(row) > 5_000_000).length,
      },
      orients: Object.fromEntries(
        ORIENTS.map((orient) => [
          orient,
          rows.filter((row) => orientOf(row) === orient).length,
        ]),
      ),
    })
  })
})

describe.skipIf(!variantsAvailable || !controlsAvailable)(
  `GET /facets controls with trashed items (${SKIP_REASON})`,
  () => {
    afterAll(() => resetVariant())

    it('counts trashed items in the Trash only', async () => {
      setVariant({ trash: 'on' })
      const [first, second] = await ids({ type: 'image', orient: 'landscape' })
      const before = await facets({ type: 'image' })
      try {
        expect((await editor.del(`/wp/v2/media/${first}`)).status).toBe(200)
        expect((await editor.del(`/wp/v2/media/${second}`)).status).toBe(200)
        const trash = await facets({ folder: 'trash', orient: 'portrait' })
        expect(trash.controls?.types.image).toBeGreaterThanOrEqual(2)
        expect(trash.controls?.orients.landscape).toBeGreaterThanOrEqual(2)
        expect(trash.controls?.months).toEqual([])
        const after = await facets({ type: 'image' })
        expect(after.controls?.orients.landscape).toBe(
          (before.controls?.orients.landscape ?? 0) - 2,
        )
        expect(after.controls).toEqual(
          await expectedControls({ type: 'image' }),
        )
      } finally {
        await editor.post(`${PLUGIN}/trash/restore`, { ids: [first, second] })
      }
    })
  },
)

/** Sets (or, for null, removes) the attachment metadata `filesize` the index reads. */
function setFilesizes(sizes: Record<number, number | null>): void {
  wpEval(
    `foreach ( json_decode( '${JSON.stringify(sizes)}', true ) as $id => $size ) {
      $meta = wp_get_attachment_metadata( (int) $id );
      if ( null === $size ) { unset( $meta['filesize'] ); } else { $meta['filesize'] = $size; }
      wp_update_attachment_metadata( (int) $id, $meta );
    }`,
  )
}

describe.skipIf(!wpEvalAvailable || !controlsAvailable)(
  `GET /facets controls with large files (${WP_EVAL_SKIP_REASON})`,
  () => {
    it('counts the size dimension like /collection', async () => {
      // The small seed has no file above 1 MB.
      const [landscape = 0, other = 0, third = 0] = await ids({
        type: 'image',
        orient: 'landscape',
      })
      const chosen = [landscape, other, third]
      const original = wpEvalJson(
        `echo wp_json_encode( array_map( function ( $id ) { $meta = wp_get_attachment_metadata( $id ); return $meta['filesize'] ?? null; }, array( ${chosen.join(', ')} ) ) );`,
      ) as (number | null)[]
      setFilesizes({
        [landscape]: 2_000_000,
        [other]: 2_000_000,
        [third]: 6_000_000,
      })
      try {
        const plain = await facets()
        expect(plain.controls?.sizes).toEqual({ gt1: 3, gt5: 1 })
        const queries: Query[] = [
          { size: 'gt1' },
          { size: 'gt5', type: 'image' },
          { size: 'gt1', orient: 'landscape', alt: 'missing' },
          { size: 'gt1', type: 'video' },
        ]
        for (const query of queries) {
          expect((await facets(query)).controls, JSON.stringify(query)).toEqual(
            await expectedControls(query),
          )
        }
      } finally {
        setFilesizes(
          Object.fromEntries(
            chosen.map((id, index) => [id, original[index] ?? null]),
          ),
        )
      }
      expect((await facets()).controls?.sizes).toEqual({ gt1: 0, gt5: 0 })
    })
  },
)

// `editable` and `unused` are sums over the same groups as the rest: they must follow the
// filters (view) or ignore them (folder), never the other row set.

/** Ids among `itemIds` that /usage reports with `count: 0`. */
async function unusedAmong(itemIds: number[], user: Client): Promise<number> {
  let unused = 0
  for (let start = 0; start < itemIds.length; start += 100) {
    const reply = await user.post(`${PLUGIN}/usage`, {
      ids: itemIds.slice(start, start + 100),
    })
    expect(reply.status, JSON.stringify(reply.body).slice(0, 500)).toBe(200)
    const body = parse(UsageResponseSchema, reply.body)
    expect(body.complete).toBe(true)
    unused += body.items.filter((item) => item.count === 0).length
  }
  return unused
}

async function ownAmong(itemIds: number[], user: Client): Promise<number> {
  const userId = (await info(user)).user.id
  const items = await hydrate(itemIds, user)
  return itemIds.filter((id) => items.get(id)?.author === userId).length
}

describe('GET /facets editable and unused with filters', () => {
  it.skipIf(!authorAvailable)(
    'counts an Author’s own items in the view and the folder',
    async () => {
      await asAuthor(async (author) => {
        const tree = await folderTree(author)
        const folderId =
          tree.folders.find((folder) => folder.count > 0)?.id ?? 0
        const queries: Query[] = [
          { type: 'image', alt: 'missing' },
          { folder: 0, type: 'image', orient: 'landscape' },
          { folder: folderId, type: 'image' },
        ]
        for (const query of queries) {
          const body = await facets(query, author)
          const viewIds = await ids(query, author)
          const folderIds = await ids({ folder: query.folder ?? 'all' }, author)
          expect(body.view.total, JSON.stringify(query)).toBe(viewIds.length)
          expect(body.view.editable, JSON.stringify(query)).toBe(
            await ownAmong(viewIds, author),
          )
          expect(body.folder.editable, JSON.stringify(query)).toBe(
            await ownAmong(folderIds, author),
          )
        }
        // The Author owns some but not all items, and the filters narrow the view.
        const all = await facets({ type: 'image', alt: 'missing' }, author)
        expect(all.folder.editable).toBeGreaterThan(0)
        expect(all.folder.editable).toBeLessThan(all.folder.total)
        expect(all.view.total).toBeLessThan(all.folder.total)
      })
    },
  )

  it('counts unused items like /usage, in the view and the folder', async (context) => {
    if (!(await info()).features.includes('usage')) {
      context.skip()
    }
    await drainMaintenance()
    const queries: Query[] = [
      { type: 'image' },
      { folder: 0, alt: 'missing' },
      { q: 'a', orient: 'landscape' },
    ]
    for (const query of queries) {
      const body = await facets(query)
      expect(body.usageComplete).toBe(true)
      const viewIds = await ids(query)
      const folderIds = await ids({ folder: query.folder ?? 'all' })
      expect(body.view.unused, JSON.stringify(query)).toBe(
        await unusedAmong(viewIds, editor),
      )
      expect(body.folder.unused, JSON.stringify(query)).toBe(
        await unusedAmong(folderIds, editor),
      )
    }
    // Some items are used, and the filter narrows the view.
    const images = await facets({ type: 'image' })
    expect(images.folder.unused).toBeLessThan(images.folder.total)
    expect(images.view.total).toBeLessThan(images.folder.total)
  })

  it.skipIf(!authorAvailable)(
    'counts unused items an Author may see',
    async (context) => {
      if (!(await info()).features.includes('usage')) {
        context.skip()
      }
      await drainMaintenance()
      await asAuthor(async (author) => {
        const query: Query = { type: 'image', alt: 'missing' }
        const body = await facets(query, author)
        expect(body.view.unused).toBe(
          await unusedAmong(await ids(query, author), author),
        )
        expect(body.folder.unused).toBe(
          await unusedAmong(await ids({}, author), author),
        )
      })
    },
  )
})

describe.skipIf(!wpEvalAvailable)(
  `GET /facets while the index is stale (${WP_EVAL_SKIP_REASON})`,
  () => {
    it('answers the same counts from wp_posts', async () => {
      const month = (await facets()).months[0]?.month ?? '2024-05'
      const queries: Query[] = [
        {},
        { folder: 0, type: 'image', alt: 'missing' },
        { q: 'a', size: 'gt1', orient: 'landscape' },
        { month, type: 'document' },
      ]
      const counts = ({ rev: _rev, indexComplete: _index, ...rest }: Facets) =>
        rest
      const before = []
      for (const query of queries) before.push(counts(await facets(query)))
      wpEval('WpUpload\\Companion\\Index\\MediaIndex::mark_stale();')
      try {
        for (const [index, query] of queries.entries()) {
          const during = await facets(query)
          expect(during.indexComplete).toBe(false)
          expect(counts(during)).toEqual(before[index])
        }
      } finally {
        await ensureMediaIndexReady()
      }
    })
  },
)
