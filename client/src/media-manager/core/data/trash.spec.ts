import { QueryObserver } from '@tanstack/react-query'
import { HttpResponse, http, type RequestHandler } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  CollectionQuery,
  FolderTree,
  LibraryItemTile,
} from '../../../../../shared/library-api'
import { handlers } from '../../mocks/handlers'
import { mockFetch } from '../../mocks/node'
import type { BulkProgress } from './bulk'
import {
  allIds,
  type CollectionSnapshot,
  collectionQueryOptions,
  positionOf,
} from './collection'
import { folderTreeQueryOptions } from './folderTree'
import { setHttpDeps } from './http'
import { itemChunkQueryOptions, updateCachedItems } from './items'
import { libraryKeys } from './keys'
import { DEFAULT_COLLECTION_QUERY, normaliseCollectionQuery } from './params'
import { type DataTestContext, startDataTest } from './test-utils'
import {
  deleteItemsPermanently,
  restoreItems,
  trashItems,
  trashSummaryQueryOptions,
} from './trash'

// The three removals (move to the Trash, delete for good, restore) against
// the fake, with requests held or answered by MSW handlers in front of it:
// the optimistic change, the rollback of a failed or partial run, and the
// chunks of 100 (D24).

let test: DataTestContext
let restoreFetch: (() => void) | null = null

afterEach(() => {
  restoreFetch?.()
  restoreFetch = null
  test?.stop()
})

const ALL = DEFAULT_COLLECTION_QUERY
const TRASH = normaliseCollectionQuery({ folder: 'trash' })
const FOLDER_6 = normaliseCollectionQuery({ folder: '6' })

const DELETE_URL = '*/api/library/items/delete'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/**
 * The fake behind `overrides` (MSW handlers, first match wins); requests to
 * `hold` wait for `release()`. Every request is recorded in `test.requests`.
 */
function network(
  options: { overrides?: RequestHandler[]; hold?: string } = {},
) {
  const fake = mockFetch([...(options.overrides ?? []), ...handlers])
  const seen = deferred()
  const gate = deferred()
  restoreFetch = setHttpDeps({
    fetch: async (input, init) => {
      test.requests.push(`${init?.method ?? 'GET'} ${input}`)
      if (options.hold && String(input).includes(options.hold)) {
        seen.resolve()
        await gate.promise
      }
      return fake(input, init)
    },
  })
  return { seen: seen.promise, release: () => gate.resolve() }
}

function requestsTo(path: string): string[] {
  return test.requests.filter((line) => line.includes(`api/library/${path}`))
}

async function load(query: CollectionQuery): Promise<CollectionSnapshot> {
  return test.queryClient.fetchQuery(collectionQueryOptions(query))
}

function cachedCollection(query: CollectionQuery): CollectionSnapshot {
  const snapshot = test.queryClient.getQueryData<CollectionSnapshot>(
    libraryKeys.collection(query),
  )
  if (!snapshot) throw new Error('collection not cached')
  return snapshot
}

function contains(query: CollectionQuery, id: number): boolean {
  return positionOf(cachedCollection(query), id) !== -1
}

function cachedTree(): FolderTree {
  const tree = test.queryClient.getQueryData<FolderTree>(libraryKeys.folders())
  if (!tree) throw new Error('tree not cached')
  return tree
}

function folderCount(id: number): number {
  return cachedTree().folders.find((folder) => folder.id === id)?.count ?? -1
}

function tile(id: number): LibraryItemTile | null | undefined {
  return test.queryClient.getQueryData<LibraryItemTile | null>(
    libraryKeys.item('tile', id),
  )
}

async function loadTiles(ids: readonly number[]): Promise<void> {
  await test.queryClient.fetchQuery(
    itemChunkQueryOptions(test.queryClient, 'tile', ids),
  )
}

/** Two items of folder 6, with All files, folder 6, the Trash and the tree cached. */
async function setUp(scenario: string): Promise<number[]> {
  test = startDataTest(scenario)
  await load(ALL)
  await load(TRASH)
  const inSix = await load(FOLDER_6)
  await test.queryClient.fetchQuery(folderTreeQueryOptions())
  const ids = allIds(inSix).slice(0, 2)
  expect(ids).toHaveLength(2)
  await loadTiles(ids)
  return ids
}

describe('trashItems', () => {
  it('removes the items from every view but the Trash at once, and patches `trash`', async () => {
    const ids = await setUp('trash')
    const all = cachedCollection(ALL).total
    const trash = cachedCollection(TRASH).total
    const countAll = cachedTree().counts.all
    const countSix = folderCount(6)
    const held = network({ hold: 'items/delete' })

    const run = trashItems(test.queryClient, ids, 30)
    await held.seen
    // Before the server answers.
    for (const id of ids) {
      expect(contains(ALL, id)).toBe(false)
      expect(contains(FOLDER_6, id)).toBe(false)
      expect(tile(id)?.trash).toEqual({
        trashedAt: expect.any(String),
        daysLeft: 30,
      })
    }
    expect(cachedCollection(ALL).total).toBe(all - 2)
    expect(cachedCollection(TRASH).total).toBe(trash)
    expect(cachedTree().counts.all).toBe(countAll - 2)
    expect(folderCount(6)).toBe(countSix - 2)

    held.release()
    const outcome = await run
    expect(outcome).toEqual({ done: ids, failed: [], unsent: [], error: null })
    for (const id of ids) {
      expect(test.mock.library.item(id)?.status).toBe('trash')
      expect(contains(ALL, id)).toBe(false)
      expect(tile(id)?.trash).not.toBeNull()
    }
    expect(folderCount(6)).toBe(countSix - 2)
  })

  it('without purge days, the optimistic `daysLeft` is null', async () => {
    const ids = await setUp('trash')
    const held = network({ hold: 'items/delete' })
    const run = trashItems(test.queryClient, ids.slice(0, 1), 0)
    await held.seen
    expect(tile(ids[0] as number)?.trash?.daysLeft).toBeNull()
    held.release()
    await run
  })

  it('a failed request puts everything back', async () => {
    const ids = await setUp('trash')
    const all = cachedCollection(ALL).total
    const countAll = cachedTree().counts.all
    const countSix = folderCount(6)
    network({
      overrides: [
        http.post(DELETE_URL, () =>
          HttpResponse.json(
            { code: 'internal_error', message: 'Something went wrong.' },
            { status: 500 },
          ),
        ),
      ],
    })

    const outcome = await trashItems(test.queryClient, ids, 30)
    expect(outcome.done).toEqual([])
    expect(outcome.unsent).toEqual(ids)
    expect(outcome.error).toMatchObject({ status: 500 })
    for (const id of ids) {
      expect(contains(ALL, id)).toBe(true)
      expect(contains(FOLDER_6, id)).toBe(true)
      expect(tile(id)?.trash).toBeNull()
      expect(test.mock.library.item(id)?.status).not.toBe('trash')
    }
    expect(cachedCollection(ALL).total).toBe(all)
    expect(cachedTree().counts.all).toBe(countAll)
    expect(folderCount(6)).toBe(countSix)
  })

  it('a partial run (an Author’s foreign item) keeps only the done ones removed', async () => {
    test = startDataTest('author,trash')
    await load(ALL)
    await test.queryClient.fetchQuery(folderTreeQueryOptions())
    // 1000 is Site Admin's, 1090 the Author's own (bulk.spec.ts).
    const viewer = test.mock.library.viewer.id
    expect(test.mock.library.item(1000)?.authorId).not.toBe(viewer)
    expect(test.mock.library.item(1090)?.authorId).toBe(viewer)
    await loadTiles([1000, 1090])
    const countAll = cachedTree().counts.all

    const outcome = await trashItems(test.queryClient, [1000, 1090], 30)
    expect(outcome.done).toEqual([1090])
    expect(outcome.failed).toEqual([
      expect.objectContaining({
        id: 1000,
        ok: false,
        error: expect.objectContaining({ code: 'wpu_forbidden' }),
      }),
    ])
    expect(outcome.unsent).toEqual([])
    expect(contains(ALL, 1000)).toBe(true)
    expect(tile(1000)?.trash).toBeNull()
    expect(contains(ALL, 1090)).toBe(false)
    expect(tile(1090)?.trash).not.toBeNull()
    expect(cachedTree().counts.all).toBe(countAll - 1)
  })

  it('sends 100 ids per request with progress (D24)', async () => {
    test = startDataTest('large,trash', { settings: { largeCount: 250 } })
    const ids = allIds(await load(ALL))
    expect(ids).toHaveLength(250)
    network()
    const progress: BulkProgress[] = []
    const outcome = await trashItems(test.queryClient, ids, 30, {
      onProgress: (step) => progress.push(step),
    })
    expect(requestsTo('items/delete')).toHaveLength(3)
    expect(progress.map((step) => step.done)).toEqual([0, 100, 200, 250])
    expect(progress.at(-1)).toMatchObject({ chunk: 3, chunks: 3, total: 250 })
    expect(outcome.done).toEqual(ids)
    expect(cachedCollection(ALL).total).toBe(0)
  })

  it('items of later chunks stay out of a view that refetches between chunks', async () => {
    test = startDataTest('large,trash', { settings: { largeCount: 250 } })
    const ids = allIds(await load(ALL))
    network()
    // An active view refetches after every chunk's rev.
    const observer = new QueryObserver(
      test.queryClient,
      collectionQueryOptions(ALL),
    )
    // The refetched snapshot is stripped in the same notification batch, so
    // React renders the stripped one: every non-empty result is followed at
    // once by an empty one.
    const totals: number[] = []
    let refetches = 0
    const unsubscribe = observer.subscribe((result) => {
      if (result.data) totals.push(result.data.total)
      if (result.isFetching) refetches += 1
    })
    await trashItems(test.queryClient, ids, 30)
    await test.queryClient.refetchQueries({
      queryKey: libraryKeys.collection(ALL),
    })
    unsubscribe()
    expect(refetches).toBeGreaterThan(0)
    expect(
      totals.every((total, index) => total === 0 || totals[index + 1] === 0),
    ).toBe(true)
    expect(cachedCollection(ALL).total).toBe(0)
  })

  it('a chunk that fails half-way leaves the earlier chunks done and the rest back in place', async () => {
    test = startDataTest('large,trash', { settings: { largeCount: 250 } })
    const ids = allIds(await load(ALL))
    let requests = 0
    network({
      overrides: [
        http.post(DELETE_URL, () => {
          requests += 1
          return requests === 2
            ? HttpResponse.json(
                { code: 'internal_error', message: 'Something went wrong.' },
                { status: 500 },
              )
            : undefined
        }),
      ],
    })
    const outcome = await trashItems(test.queryClient, ids, 30)
    expect(requests).toBe(2)
    expect(outcome.done).toEqual(ids.slice(0, 100))
    expect(outcome.unsent).toEqual(ids.slice(100))
    expect(outcome.error).toMatchObject({ status: 500 })
    expect(cachedCollection(ALL).total).toBe(150)
    expect(contains(ALL, ids[0] as number)).toBe(false)
    expect(contains(ALL, ids[100] as number)).toBe(true)
    expect(test.mock.library.item(ids[0] as number)?.status).toBe('trash')
    expect(test.mock.library.item(ids[100] as number)?.status).not.toBe('trash')
  })
})

describe('deleteItemsPermanently', () => {
  it('removes the items from every view, marks them missing, and lowers folder counts', async () => {
    const ids = await setUp('normal')
    const countAll = cachedTree().counts.all
    const countSix = folderCount(6)
    const held = network({ hold: 'items/delete' })

    const run = deleteItemsPermanently(test.queryClient, ids)
    await held.seen
    for (const id of ids) {
      expect(contains(ALL, id)).toBe(false)
      expect(contains(FOLDER_6, id)).toBe(false)
      expect(tile(id)).toBeNull()
      expect(
        test.queryClient.getQueryData(libraryKeys.item('full', id)),
      ).toBeNull()
    }
    expect(cachedTree().counts.all).toBe(countAll - 2)
    expect(folderCount(6)).toBe(countSix - 2)

    held.release()
    const outcome = await run
    expect(outcome.done).toEqual(ids)
    for (const id of ids) {
      expect(test.mock.library.item(id)).toBeUndefined()
      expect(tile(id)).toBeNull()
    }
  })

  it('from the Trash, the items leave only the Trash and folder counts stay', async () => {
    test = startDataTest('trash')
    await load(ALL)
    await load(TRASH)
    await test.queryClient.fetchQuery(folderTreeQueryOptions())
    await loadTiles([1017, 1026])
    const tree = structuredClone(cachedTree())
    const all = cachedCollection(ALL).total
    expect(contains(TRASH, 1017)).toBe(true)

    const outcome = await deleteItemsPermanently(test.queryClient, [1017], {
      fromTrash: true,
    })
    expect(outcome.done).toEqual([1017])
    expect(contains(TRASH, 1017)).toBe(false)
    expect(contains(TRASH, 1026)).toBe(true)
    expect(tile(1017)).toBeNull()
    expect(tile(1026)?.trash).not.toBeNull()
    expect(cachedCollection(ALL).total).toBe(all)
    expect(cachedTree().counts).toEqual(tree.counts)
    expect(cachedTree().folders).toEqual(tree.folders)
    expect(test.mock.library.item(1017)).toBeUndefined()
  })

  it('a failed request puts the items back', async () => {
    const ids = await setUp('normal')
    const before = tile(ids[0] as number)
    network({
      overrides: [
        http.post(DELETE_URL, () =>
          HttpResponse.json(
            { code: 'internal_error', message: 'Something went wrong.' },
            { status: 500 },
          ),
        ),
      ],
    })
    const outcome = await deleteItemsPermanently(test.queryClient, ids)
    expect(outcome.done).toEqual([])
    expect(outcome.error).toMatchObject({ status: 500 })
    expect(tile(ids[0] as number)).toEqual(before)
    for (const id of ids) {
      expect(contains(ALL, id)).toBe(true)
      expect(test.mock.library.item(id)).toBeDefined()
    }
  })
})

describe('restoreItems', () => {
  it('takes the items out of the Trash, clears `trash` and sets the returned folder', async () => {
    test = startDataTest('trash')
    await load(TRASH)
    await loadTiles([1017, 1026])
    expect(tile(1017)?.trash).not.toBeNull()
    const folder = test.mock.library.item(1017)?.folder
    // A stale folder in the cache: the response's wins.
    updateCachedItems(test.queryClient, [1017], (item) => ({
      ...item,
      folder: 999,
    }))
    const held = network({ hold: 'trash/restore' })

    const run = restoreItems(test.queryClient, [1017])
    await held.seen
    expect(contains(TRASH, 1017)).toBe(false)
    expect(contains(TRASH, 1026)).toBe(true)
    expect(tile(1017)?.trash).toBeNull()

    held.release()
    const outcome = await run
    expect(outcome.done).toEqual([1017])
    expect(tile(1017)?.folder).toBe(folder)
    expect(tile(1026)?.trash).not.toBeNull()
    expect(test.mock.library.item(1017)?.status).not.toBe('trash')
  })

  it('a failed request leaves the items in the Trash', async () => {
    test = startDataTest('trash')
    await load(TRASH)
    await loadTiles([1017])
    network({
      overrides: [
        http.post('*/api/library/trash/restore', () =>
          HttpResponse.json(
            { code: 'internal_error', message: 'Something went wrong.' },
            { status: 500 },
          ),
        ),
      ],
    })
    const outcome = await restoreItems(test.queryClient, [1017])
    expect(outcome.done).toEqual([])
    expect(outcome.error).toMatchObject({ status: 500 })
    expect(contains(TRASH, 1017)).toBe(true)
    expect(tile(1017)?.trash).not.toBeNull()
  })

  it('sends 100 ids per request with progress (D24)', async () => {
    test = startDataTest('large,trash', { settings: { largeCount: 150 } })
    const ids = allIds(await load(ALL))
    network()
    await trashItems(test.queryClient, ids, 30)
    test.requests.length = 0
    const progress: number[] = []
    const outcome = await restoreItems(test.queryClient, ids, {
      onProgress: (step) => progress.push(step.done),
    })
    expect(requestsTo('trash/restore')).toHaveLength(2)
    expect(progress).toEqual([0, 100, 150])
    expect(outcome.done).toEqual(ids)
  })
})

describe('trashSummaryQueryOptions', () => {
  it('reads the count and purge days of `GET trash`', async () => {
    test = startDataTest('trash')
    const summary = await test.queryClient.fetchQuery(
      trashSummaryQueryOptions(),
    )
    expect(summary).toMatchObject({ enabled: true, count: 2 })
    expect(summary.days).toBeGreaterThan(0)
  })
})
