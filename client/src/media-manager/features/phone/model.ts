// The phone chrome's pure parts (chrome.tsx), kept apart so unit tests
// needn't load the components.

import type { FolderRef, SortKey } from '../../../../../shared/constants'
import type { FolderTree } from '../../../../../shared/schemas'
import { folderTrail } from '../breadcrumb/model'

/** The toolbar's sort menu's labels (features/filters/model.ts SORT_LABELS). */
export const SORT_LABELS: Record<SortKey, string> = {
  'date-desc': 'Newest',
  'date-asc': 'Oldest',
  'title-asc': 'Title A–Z',
  'name-asc': 'File name A–Z',
  'size-desc': 'Largest file',
  'size-asc': 'Smallest file',
  'dimensions-desc': 'Largest dimensions',
  'type-asc': 'File type',
}

/**
 * The folder's path from the top: ["Blog", "2026"]. "All files" leads only
 * when it is the folder itself: a phone has no room for it.
 */
export function folderPath(
  folder: FolderRef,
  tree: FolderTree | undefined,
): string[] {
  const trail = folderTrail(folder, tree).map((crumb) => crumb.name)
  return trail.length > 1 ? trail.slice(1) : trail
}
