// Pending upload tiles: files the upload feature has taken but WordPress
// doesn't have yet. The grid lays them out before its first
// row, outside the collection, the selection and focus; their look (ring,
// progress, Retry) comes from the tile upload state under the same key.
//
// Rows are kept newest batch first, each batch in the order its files were
// picked. The upload feature writes; the grid reads with usePendingRows().

import { useMemo } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import {
  type FolderRef,
  type MediaKind,
  TYPE_FILTER_KINDS,
  type TypeFilter,
} from '../../../../../shared/library-api'
import { tileUploadStore } from './tileState'

export interface PendingRow {
  /** The tile upload state's key (a string until WordPress has the item). */
  key: string
  /** The box to reserve: the image's real size, or the type card's. */
  width: number
  height: number
  kind: MediaKind
  /** Destination folder: 0 is Uncategorized. */
  folder: number
  name: string
}

interface PendingStore {
  rows: readonly PendingRow[]
}

const pendingStore = createStore<PendingStore>(() => ({ rows: [] }))

/** Puts a batch before every earlier one, in its own order. */
export function addPendingRows(batch: readonly PendingRow[]): void {
  if (batch.length === 0) return
  pendingStore.setState({ rows: [...batch, ...pendingStore.getState().rows] })
}

/** Changes a row's box (its picture's size arrived). */
export function resizePendingRow(
  key: string,
  width: number,
  height: number,
): void {
  pendingStore.setState({
    rows: pendingStore
      .getState()
      .rows.map((row) => (row.key === key ? { ...row, width, height } : row)),
  })
}

export function removePendingRows(keys: Iterable<string>): void {
  const drop = new Set(keys)
  const { rows } = pendingStore.getState()
  if (rows.some((row) => drop.has(row.key))) {
    pendingStore.setState({ rows: rows.filter((row) => !drop.has(row.key)) })
  }
}

export function getPendingRows(): readonly PendingRow[] {
  return pendingStore.getState().rows
}

export function usePendingRows(): readonly PendingRow[] {
  return useStore(pendingStore, (state) => state.rows)
}

/** What decides whether a view will contain an upload. */
export interface PendingView {
  folder: FolderRef
  type: TypeFilter | null
  q: string | null
}

/**
 * The rows a view shows: its folder's (Uncategorized's for folder 0, every
 * one in All files), unless the type filter or the search excludes them.
 */
export function pendingRowsIn(
  rows: readonly PendingRow[],
  { folder, type, q }: PendingView,
): readonly PendingRow[] {
  if (rows.length === 0 || folder === 'trash') return []
  const search = q?.trim().toLowerCase() ?? ''
  const kinds: readonly MediaKind[] | null = type
    ? TYPE_FILTER_KINDS[type]
    : null
  const shown = rows.filter(
    (row) =>
      (folder === 'all' || row.folder === folder) &&
      (!kinds || kinds.includes(row.kind)) &&
      (!search || row.name.toLowerCase().includes(search)),
  )
  return shown.length === rows.length ? rows : shown
}

/**
 * Uploads still going that a view will contain (failed ones aside): what
 * the totals add as "N uploading", since they count only WordPress's items.
 */
export function useUploadingCount({ folder, type, q }: PendingView): number {
  const rows = usePendingRows()
  const shown = useMemo(
    () => pendingRowsIn(rows, { folder, type, q }),
    [rows, folder, type, q],
  )
  return useStore(
    tileUploadStore,
    (state) =>
      shown.filter((row) => state.tiles.get(row.key)?.phase !== 'error').length,
  )
}
