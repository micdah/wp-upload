// What the Move to… dialog knows about its targets (their titles and
// folders, for its title, "From …" and the Current option), read from the
// item cache when it opens and followed while it is open. Bounded for select
// all at 50k: the dialog must open without a long task.

import type { MoveItemInfo } from './moveOptions'

/**
 * Targets followed while the dialog is open (the first ones), and how many
 * missing targets the first read looks for. Past that, "From" stays unknown
 * anyway: a target never followed never loads into the dialog.
 */
export const FOLLOW_LIMIT = 1000

export interface TargetRead {
  /** By position in the targets; null: not cached (or never read). */
  items: (MoveItemInfo | null)[]
  /** Positions followed for changes: the first FOLLOW_LIMIT targets. */
  followed: number[]
  /** Followed positions that weren't cached at open. */
  missing: number[]
}

/**
 * The first read. Stops once FOLLOW_LIMIT targets are missing; the rest
 * stay null.
 */
export function readTargets(
  ids: readonly number[],
  read: (id: number) => MoveItemInfo | null,
): TargetRead {
  const items: (MoveItemInfo | null)[] = new Array(ids.length).fill(null)
  let missingCount = 0
  for (let i = 0; i < ids.length && missingCount < FOLLOW_LIMIT; i++) {
    const info = read(ids[i] as number)
    if (info) {
      items[i] = info
    } else {
      missingCount++
    }
  }
  const followed: number[] = []
  const missing: number[] = []
  for (let i = 0; i < Math.min(ids.length, FOLLOW_LIMIT); i++) {
    followed.push(i)
    if (items[i] === null) missing.push(i)
  }
  return { items, followed, missing }
}

function sameItem(a: MoveItemInfo | null, b: MoveItemInfo | null): boolean {
  if (a === null || b === null) {
    return a === b
  }
  return (
    a.title === b.title && a.filename === b.filename && a.folder === b.folder
  )
}

/** `before` with these positions read again; `before` itself if unchanged. */
export function rereadTargets(
  before: readonly (MoveItemInfo | null)[],
  positions: Iterable<number>,
  ids: readonly number[],
  read: (id: number) => MoveItemInfo | null,
): readonly (MoveItemInfo | null)[] {
  let next: (MoveItemInfo | null)[] | null = null
  for (const position of positions) {
    const info = read(ids[position] as number)
    if (!sameItem(before[position] ?? null, info)) {
      next ??= [...before]
      next[position] = info
    }
  }
  return next ?? before
}
