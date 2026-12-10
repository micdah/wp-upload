// What an Undo would write to, and the library as it is now. An undoable
// change names its targets (items, folders), so a later write to any of them
// retires an Undo that is no longer on screen, and the Undo reads the current
// values first and skips what changed since, instead of overwriting it.

import type { QueryClient } from '@tanstack/react-query'
import type {
  FolderTree,
  LibraryItemFull,
} from '../../../../../shared/library-api'
import { libraryApi } from './api'
import { folderTreeQueryOptions } from './folderTree'
import type { LibraryChange } from './invalidate'
import { cachedItem, chunkIds, seedItems } from './items'
import { libraryKeys } from './keys'

export interface UndoTargets {
  items?: readonly number[]
  folders?: readonly number[]
}

function overlaps(
  ids: readonly number[] | undefined,
  wanted: readonly number[] | undefined,
): boolean {
  if (!ids || !wanted || wanted.length === 0) {
    return false
  }
  const set = new Set(wanted)
  return ids.some((id) => set.has(id))
}

/** Whether one of our own changes wrote to any of the targets. */
export function changeTouches(
  change: LibraryChange,
  targets: UndoTargets,
): boolean {
  const hasItems = (targets.items?.length ?? 0) > 0
  const hasFolders = (targets.folders?.length ?? 0) > 0
  switch (change.kind) {
    case 'external':
    case 'upload':
      return false
    case 'item-meta':
    case 'folder-assign':
    case 'delete':
    case 'restore':
    case 'image':
      return overlaps(change.ids, targets.items)
    case 'folder-tree':
      return change.folderIds
        ? overlaps(change.folderIds, targets.folders)
        : hasFolders
    case 'folder-delete':
      // Their files moved to Uncategorized too.
      return overlaps(change.folderIds, targets.folders) || hasItems
    case 'empty-trash':
      return hasItems
  }
}

/**
 * The targets as the cache holds them now, to tell whether a refetch after
 * someone else's change brought different values.
 */
export function targetsFingerprint(
  queryClient: QueryClient,
  targets: UndoTargets,
): string {
  const items = (targets.items ?? []).map((id) => {
    const item = cachedItem(queryClient, id)
    if (!item) {
      return null
    }
    const full = item.view === 'full' ? item : null
    return [
      item.modifiedAt,
      item.title,
      item.alt,
      item.folder,
      full?.caption,
      full?.description,
      full?.attachedTo?.postId,
      full?.attachedToUnreadable,
      item.trash !== null,
    ]
  })
  const tree = queryClient.getQueryData<FolderTree>(libraryKeys.folders())
  const folders = (targets.folders ?? []).map((id) => {
    const folder = tree?.folders.find((entry) => entry.id === id)
    return folder ? [folder.name, folder.parent, folder.ord] : null
  })
  return JSON.stringify([items, folders])
}

/**
 * The items as WordPress has them now (full view), read past the cache;
 * the cache is updated with them. `missing` holds ids it no longer knows.
 */
export async function readCurrentItems(
  queryClient: QueryClient,
  ids: readonly number[],
): Promise<{ items: Map<number, LibraryItemFull>; missing: Set<number> }> {
  const items = new Map<number, LibraryItemFull>()
  const missing = new Set<number>()
  for (const chunk of chunkIds(ids)) {
    const response = await libraryApi.items(chunk, 'full')
    const full = response.items as LibraryItemFull[]
    seedItems(queryClient, 'full', full, response.missing)
    for (const item of full) {
      items.set(item.id, item)
    }
    for (const id of response.missing) {
      missing.add(id)
    }
  }
  return { items, missing }
}

/** The folder tree as FileBird has it now, read past the cache. */
export function readCurrentFolderTree(
  queryClient: QueryClient,
): Promise<FolderTree> {
  return queryClient.fetchQuery({ ...folderTreeQueryOptions(), staleTime: 0 })
}

/** "N were" / "1 was" changed since, after "Undid M of T items". */
export function changedSince(count: number): string {
  return count === 1
    ? '1 was changed since'
    : `${count.toLocaleString('en')} were changed since`
}

/** Why an Undo did nothing: every target changed since. */
export function allChangedSince(count: number): string {
  return count === 1
    ? 'it was changed since'
    : `all ${count.toLocaleString('en')} were changed since`
}
