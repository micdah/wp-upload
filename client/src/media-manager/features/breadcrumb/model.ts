// The folder breadcrumb's pure parts: the current folder's trail and
// which of its segments collapse into "…". The toolbar's breadcrumb
// (Breadcrumb.tsx) and the phone's (features/phone) both read the trail.

import type { FolderRef } from '../../../../../shared/constants'
import type { FolderTree } from '../../../../../shared/schemas'

export interface Crumb {
  ref: FolderRef
  name: string
}

const ALL: Crumb = { ref: 'all', name: 'All files' }

/**
 * From the top down to `folder`: "All files" then a real folder's ancestors
 * and itself; a special folder alone. A folder the tree lacks (not loaded
 * yet, or deleted elsewhere) is "Folder" under "All files".
 */
export function folderTrail(
  folder: FolderRef,
  tree: FolderTree | undefined,
): Crumb[] {
  if (folder === 'all') return [ALL]
  if (folder === 'trash') return [{ ref: 'trash', name: 'Trash' }]
  if (folder === 0) return [{ ref: 0, name: 'Uncategorized' }]
  const byId = new Map((tree?.folders ?? []).map((node) => [node.id, node]))
  const path: Crumb[] = []
  const seen = new Set<number>()
  let current = byId.get(folder)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift({ ref: current.id, name: current.name })
    current = current.parent === 0 ? undefined : byId.get(current.parent)
  }
  return [ALL, ...(path.length > 0 ? path : [{ ref: folder, name: 'Folder' }])]
}

export interface CollapsedTrail {
  first: Crumb
  /** Behind the "…" button, top down. */
  hidden: Crumb[]
  /** After the first (or the "…"), ending with the current folder. */
  rest: Crumb[]
}

/** How many segments can collapse: all but the first and the last. */
export function maxHidden(trail: readonly Crumb[]): number {
  return Math.max(0, trail.length - 2)
}

/**
 * Collapses `count` segments after the first, the top ones first, so the
 * nearest parents stay longest. The first and last always show.
 */
export function collapseTrail(
  trail: readonly Crumb[],
  count: number,
): CollapsedTrail {
  const hidden = Math.min(Math.max(0, count), maxHidden(trail))
  const [first, ...others] = trail
  return {
    first: first ?? ALL,
    hidden: others.slice(0, hidden),
    rest: others.slice(hidden),
  }
}

/** What the trail's segments open, as the folder tree announces them. */
export function showingMessage(crumb: Crumb): string {
  return typeof crumb.ref === 'number' && crumb.ref > 0
    ? `Showing “${crumb.name}”`
    : `Showing ${crumb.name}`
}
