// The Trash and deleting media (track B3, system.md §2): the Trash summary,
// and the three removals as optimistic, chunked runs (D24) over core's bulk
// helpers: move to the Trash, delete permanently, restore.
//
// Each run removes the items from the views they leave at once, patches the
// per-id cache so detail steps on by itself (trashed, restored or missing;
// A2-handoff §5), records the write (D64), and puts back what didn't reach
// the server. A partial run rolls everything back and re-applies what was
// done; the rollback's refetch lets the server's state win.

import { type QueryClient, queryOptions } from '@tanstack/react-query'
import {
  type CollectionQuery,
  type ItemFailure,
  LIMITS,
  type TrashState,
} from '../../../../../shared/library-api'
import { libraryApi } from './api'
import {
  type BulkOptions,
  type BulkOutcome,
  bulkDelete,
  bulkRestore,
} from './bulk'
import { type CollectionSnapshot, withoutIds } from './collection'
import { updateCachedItems } from './items'
import { beginItemWrite } from './itemWrites'
import { LIBRARY_ROOT, libraryKeys } from './keys'
import {
  combineRollbacks,
  optimisticRemove,
  optimisticRestore,
  optimisticTargets,
  patchItems,
  type Rollback,
  snapshotQueries,
} from './optimistic'

/** `GET trash`: the Trash row's count and the purge notice (rev-dependent). */
export function trashSummaryQueryOptions() {
  return queryOptions({
    queryKey: libraryKeys.trash(),
    queryFn: ({ signal }) => libraryApi.trash({ signal }),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export interface RemovalOutcome {
  /** ids the server trashed, deleted or restored, in request order */
  done: number[]
  /** per-item refusals (`wpu_forbidden`, `wpu_not_found`, …) */
  failed: ItemFailure[]
  /** ids never answered: a chunk failed or the run was aborted */
  unsent: number[]
  /** the error that stopped the run, if any */
  error: unknown
}

function summarise(
  ids: readonly number[],
  outcome: BulkOutcome<{ id: number; ok: boolean }>,
): RemovalOutcome {
  const done: number[] = []
  const failed: ItemFailure[] = []
  const answered = new Set<number>()
  for (const result of outcome.results) {
    answered.add(result.id)
    if (result.ok) {
      done.push(result.id)
    } else {
      failed.push(result as ItemFailure)
    }
  }
  return {
    done,
    failed,
    unsent: ids.filter((id) => !answered.has(id)),
    error: outcome.error,
  }
}

/** Stops reads that would overwrite the optimistic state (optimistic.ts). */
async function cancelFor(
  queryClient: QueryClient,
  ids: readonly number[],
): Promise<void> {
  await Promise.all([
    queryClient.cancelQueries(optimisticTargets.collections(() => true)),
    queryClient.cancelQueries(optimisticTargets.folders()),
    ...optimisticTargets
      .items(ids)
      .map((filters) => queryClient.cancelQueries(filters)),
  ])
}

/**
 * Keeps the ids a run hasn't reached yet out of the collections they leave
 * (D24): each chunk's response refetches every collection, and the server
 * still lists the later chunks' items until their turn. Returns the release.
 */
function holdRemoved(
  queryClient: QueryClient,
  ids: readonly number[],
  leaves: (query: CollectionQuery) => boolean,
  done: () => number,
): () => void {
  if (ids.length <= LIMITS.deleteIds) return () => {}
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return
    const key = event.query.queryKey
    if (key[0] !== LIBRARY_ROOT || key[1] !== 'collection') return
    if (!leaves(key[2] as CollectionQuery)) return
    const snapshot = event.query.state.data as CollectionSnapshot | undefined
    if (!snapshot) return
    const kept = withoutIds(snapshot, new Set(ids.slice(done())))
    if (kept !== snapshot) queryClient.setQueryData(key, kept)
  })
}

/** Applies `apply` to all ids, runs the request, and on a partial or failed
 * run rolls back and re-applies it to what was done only.
 */
async function runRemoval(
  queryClient: QueryClient,
  ids: readonly number[],
  removal: {
    apply: (ids: readonly number[]) => Rollback
    /** the collections the items leave */
    leaves: (query: CollectionQuery) => boolean
    run: (options: BulkOptions) => Promise<RemovalOutcome>
    writes: boolean
  },
  options: BulkOptions,
): Promise<RemovalOutcome> {
  await cancelFor(queryClient, ids)
  const endWrite = removal.writes ? beginItemWrite(queryClient, ids) : () => {}
  const rollback = removal.apply(ids)
  let done = 0
  const release = holdRemoved(queryClient, ids, removal.leaves, () => done)
  let outcome: RemovalOutcome
  try {
    outcome = await removal.run({
      ...options,
      onProgress: (progress) => {
        done = progress.done
        options.onProgress?.(progress)
      },
    })
  } catch (error) {
    release()
    endWrite()
    rollback()
    throw error
  }
  release()
  endWrite()
  if (outcome.done.length < ids.length) {
    rollback()
    if (outcome.done.length > 0) {
      removal.apply(outcome.done)
    }
  }
  return outcome
}

/** Sets the per-id entries to null (missing), with their rollback. */
function markMissing(queryClient: QueryClient, ids: readonly number[]) {
  const rollback = snapshotQueries(queryClient, optimisticTargets.items(ids))
  for (const id of ids) {
    queryClient.setQueryData(libraryKeys.item('tile', id), null)
    queryClient.setQueryData(libraryKeys.item('full', id), null)
  }
  return rollback
}

/**
 * Moves items to the Trash (`items/delete`, mode `trash`), 100 per request.
 * `days` is the site's EMPTY_TRASH_DAYS, for the optimistic `daysLeft`.
 */
export function trashItems(
  queryClient: QueryClient,
  ids: readonly number[],
  days: number,
  options: BulkOptions = {},
): Promise<RemovalOutcome> {
  const trash: TrashState = {
    trashedAt: new Date().toISOString(),
    daysLeft: days > 0 ? days : null,
  }
  return runRemoval(
    queryClient,
    ids,
    {
      apply: (some) =>
        combineRollbacks([
          optimisticRemove(queryClient, some),
          patchItems(queryClient, some, { trash }),
        ]),
      leaves: (query) => query.folder !== 'trash',
      run: async (bulk) =>
        summarise(ids, await bulkDelete(queryClient, ids, 'trash', bulk)),
      writes: true,
    },
    options,
  )
}

/**
 * Deletes items for good (`items/delete`, mode `delete`). `fromTrash`: they
 * leave only the Trash view, and folder counts stay.
 */
export function deleteItemsPermanently(
  queryClient: QueryClient,
  ids: readonly number[],
  options: BulkOptions & { fromTrash?: boolean } = {},
): Promise<RemovalOutcome> {
  return runRemoval(
    queryClient,
    ids,
    {
      apply: (some) =>
        combineRollbacks([
          optimisticRemove(queryClient, some, { fromTrash: options.fromTrash }),
          markMissing(queryClient, some),
        ]),
      leaves: (query) =>
        options.fromTrash ? query.folder === 'trash' : query.folder !== 'trash',
      run: async (bulk) =>
        summarise(ids, await bulkDelete(queryClient, ids, 'delete', bulk)),
      writes: false,
    },
    options,
  )
}

/**
 * Restores items from the Trash (`trash/restore`): they leave the Trash
 * view and go back to their folders (the response says which).
 */
export async function restoreItems(
  queryClient: QueryClient,
  ids: readonly number[],
  options: BulkOptions = {},
): Promise<RemovalOutcome> {
  const folders = new Map<number, number | null>()
  const outcome = await runRemoval(
    queryClient,
    ids,
    {
      apply: (some) =>
        combineRollbacks([
          optimisticRestore(queryClient, some),
          patchItems(queryClient, some, { trash: null }),
        ]),
      leaves: (query) => query.folder === 'trash',
      run: async (options) => {
        const bulk = await bulkRestore(queryClient, ids, options)
        for (const result of bulk.results) {
          if (result.ok) {
            folders.set(result.id, result.folder)
          }
        }
        return summarise(ids, bulk)
      },
      writes: true,
    },
    options,
  )
  for (const [id, folder] of folders) {
    if (folder !== null) {
      updateCachedItems(queryClient, [id], (item) => ({ ...item, folder }))
    }
  }
  return outcome
}
