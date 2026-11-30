// useCollection(), useItem(), useTargets(): the collection every view walks
// (interaction-spec §1: grid, filmstrip, ←/→ in detail, peek and Save & next
// all use the same ordered list).

import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/shallow'
import type {
  CollectionQuery,
  ItemView,
  LibraryItemFull,
  LibraryItemTile,
} from '../../../../../shared/library-api'
import { notifyCommandsChanged } from '../commands/registry'
import { useCollectionRows } from '../data/collection'
import { useItem as useDataItem } from '../data/items'
import { normaliseCollectionQuery } from '../data/params'
import { coreStore, useCore } from '../state'
import {
  hiddenSelectedCount,
  inspectorTargetIds,
  targetIds,
} from '../state/selection'
import { collectionQueryOf } from '../url/codec'
import { urlStore, useUrlState } from '../url/useUrlState'
import { type CollectionRows, EMPTY_ROWS, rowsOf } from './rows'

export interface CollectionView {
  status: 'pending' | 'error' | 'success'
  /** True while showing the previous query's rows (a new query is loading). */
  isPlaceholder: boolean
  /** The normalised query (the cache key; the server's echo). */
  query: CollectionQuery
  rev: string | null
  total: number
  rows: CollectionRows
  /** Ids in collection order (same as rows.ids). */
  ids: readonly number[]
  indexComplete: boolean
  error: unknown
}

let current: CollectionView | null = null

/**
 * The latest collection the app shows, for code outside React (commands
 * such as select-all and detail stepping). The shell keeps it current.
 */
export function getCurrentCollection(): CollectionView | null {
  return current
}

/** The collection for the URL's current folder, filters and sort. */
export function useCollection(): CollectionView {
  const query = useUrlState(collectionQueryKey)
  const parsed = useMemo(() => JSON.parse(query) as CollectionQuery, [query])
  // Keeps the previous rows while a new query loads (no blank grid between
  // folders); `isPlaceholder` says so, and commands wait for the real rows.
  const result = useCollectionRows(parsed, { keepPrevious: true })
  const data = result.data
  const rows = data ? rowsOf(data) : EMPTY_ROWS
  return useMemo(
    () => ({
      status: result.status,
      isPlaceholder: result.isPlaceholderData,
      query: parsed,
      rev: data?.rev ?? null,
      total: data?.total ?? 0,
      rows,
      ids: rows.ids,
      indexComplete: data?.indexComplete ?? true,
      error: result.error,
    }),
    [result.status, result.isPlaceholderData, result.error, parsed, data, rows],
  )
}

/**
 * A stable string key for the URL's collection query (selector-safe). The
 * data layer's normaliser makes it, so it matches the query cache key: in
 * the Trash the URL may keep its filters (Back restores them), but they
 * don't change the request (server-api.md §6).
 */
function collectionQueryKey(
  state: Parameters<typeof collectionQueryOf>[0],
): string {
  return JSON.stringify(normaliseCollectionQuery(collectionQueryOf(state)))
}

/**
 * Publishes the collection for getCurrentCollection(). Mount once (the shell
 * does). Commands read it in `available()` (select all, ←/→ in detail), so
 * they are told to re-check: on a deep link into detail, the collection
 * arrives after the buttons first rendered.
 */
export function useTrackCurrentCollection(): CollectionView {
  const view = useCollection()
  useEffect(() => {
    current = view
    notifyCommandsChanged()
  }, [view])
  return view
}

export interface ItemResult<V extends ItemView> {
  item: (V extends 'full' ? LibraryItemFull : LibraryItemTile) | null
  status: 'pending' | 'error' | 'success'
  /** The item is gone (deleted, or not visible to this user). */
  missing: boolean
}

/**
 * One item. The data layer's per-id cache answers it: a tile the grid
 * hydrated (or a full item the inspector loaded) comes from cache without a
 * request. Features import this one, not core/data's.
 */
export function useItem<V extends ItemView = 'tile'>(
  id: number | null,
  view?: V,
): ItemResult<V> {
  const result = useDataItem(id, (view ?? 'tile') as V)
  return {
    item: (result.data ?? null) as ItemResult<V>['item'],
    status: id === null ? 'success' : result.status,
    missing: result.status === 'success' && result.data === null,
  }
}

export interface Targets {
  /** The selection in collection order (then hidden ones), or the focused item. */
  ids: number[]
  source: 'selection' | 'focus' | 'none'
  /** Selected ids the current filters hide. */
  hidden: number
}

/**
 * What "current item" commands act on (M, Delete, A, E, the More menu),
 * outside React: in grid mode the selection, else the focused item; in
 * detail mode always the item on stage (D73), never a selection you can't
 * see. Bulk actions (the selection bar) are grid-mode only.
 */
export function currentItemTargets(): number[] {
  return inspectorTargetIds(
    coreStore.getState(),
    current?.ids ?? [],
    urlStore().get().item,
  )
}

/** What actions and the inspector apply to (interaction-spec §1 "Targets"). */
export function useTargets(): Targets {
  const { ids: order } = useCollection()
  const selection = useCore(
    useShallow((state) => ({
      selection: state.selection,
      anchor: state.anchor,
      focus: state.focus,
    })),
  )
  return useMemo(() => {
    const ids = targetIds(selection, order)
    const source =
      selection.selection.size > 0
        ? 'selection'
        : selection.focus === null
          ? 'none'
          : 'focus'
    return { ids, source, hidden: hiddenSelectedCount(selection, order) }
  }, [selection, order])
}

/**
 * What the inspector shows (D52, D68). In grid mode the same as useTargets(); in
 * detail mode always the item on stage, also with several selected (batch
 * editing stays a grid-mode feature), so the panel follows ←/→.
 */
export function useInspectorTargets(): Targets {
  const targets = useTargets()
  const detailItem = useUrlState((state) => state.item)
  return useMemo(() => {
    if (detailItem === null) {
      return targets
    }
    // The item on stage is the focus (core sync, D68); it is the selection
    // only when the user selected exactly it.
    const selected = targets.source === 'selection' && targets.ids.length === 1
    return {
      ids: [detailItem],
      source: selected && targets.ids[0] === detailItem ? 'selection' : 'focus',
      hidden: 0,
    }
  }, [targets, detailItem])
}
