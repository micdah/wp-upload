// The Delete, Trash and download rules as pure functions (system.md §2),
// tested in Node: what a Delete means, where focus goes after one,
// the Trash grid's geometry, the where-used summary and the wording.

import type { UsageContext, UsageRef } from '../../../../../shared/library-api'
import { plural } from '../../core/ui/announce'

/** The type-to-confirm threshold (system.md §2). */
export const TYPE_TO_CONFIRM_FROM = 25

export type DeleteMode =
  /** `Delete`, Trash on: the small confirm, then to the Trash with Undo. */
  | 'trash'
  /** `Shift+Delete`: the rich confirm, then gone. */
  | 'delete'
  /** `Shift+Delete` in the Trash view (or on trashed items): the same, from the Trash. */
  | 'delete-trashed'
  /** `Delete` on items already in the Trash: says so, deletes nothing. */
  | 'already-trashed'
  /** `Delete` with the Trash off: says so, deletes nothing. */
  | 'trash-off'

export interface DeleteContext {
  /** `?folder=` */
  folder: 'all' | 'trash' | number
  /** `Shift+Delete`, the Trash bar's and the inspector's Delete permanently */
  permanent: boolean
  trashEnabled: boolean
  /** Every target is a trashed item (the inspector of a deep-linked one). */
  allTrashed: boolean
}

/** What `items.delete` does (system.md §2's table, D93). Folders don't matter. */
export function deleteModeFor(context: DeleteContext): DeleteMode {
  const trashed = context.folder === 'trash' || context.allTrashed
  if (context.permanent) {
    return trashed ? 'delete-trashed' : 'delete'
  }
  if (trashed) return 'already-trashed'
  return context.trashEnabled ? 'trash' : 'trash-off'
}

/** Why plain `Delete` does nothing here (D93). */
export const DELETE_REFUSALS = {
  'already-trashed':
    'Already in the Trash — use Shift+Delete to delete permanently',
  'trash-off': 'Trash is off — use Shift+Delete to delete permanently',
} as const satisfies Partial<Record<DeleteMode, string>>

/** The refusal for a mode, or null when it acts. */
export function deleteRefusal(mode: DeleteMode): string | null {
  return mode === 'already-trashed' || mode === 'trash-off'
    ? DELETE_REFUSALS[mode]
    : null
}

/** The keys menus name for Delete: the Mac keyboard's ⌫ (D81), else Del. */
export function deleteKeyHints(mac: boolean): {
  trash: string
  permanent: string
} {
  return mac
    ? { trash: '⌫', permanent: '⇧⌫' }
    : { trash: 'Del', permanent: 'Shift+Del' }
}

/**
 * The item that takes the first removed item's place (Finder-style): the
 * first one after it that stays, else the nearest one before it. Null when
 * nothing stays.
 */
export function successorAfterRemoval(
  order: readonly number[],
  removed: ReadonlySet<number>,
): number | null {
  const first = order.findIndex((id) => removed.has(id))
  if (first < 0) {
    return null
  }
  for (let index = first + 1; index < order.length; index += 1) {
    const id = order[index] as number
    if (!removed.has(id)) return id
  }
  for (let index = first - 1; index >= 0; index -= 1) {
    const id = order[index] as number
    if (!removed.has(id)) return id
  }
  return null
}

/** “Name” in curly quotes. */
export function quoted(text: string): string {
  return `“${text}”`
}

/** “title” for one item, “N items” for several. */
export function itemsLabel(count: number, title: string | null): string {
  return count === 1 && title ? quoted(title) : plural(count, 'item')
}

/** The toast's tail when an Author's foreign items were skipped (D9). */
export function skippedText(skipped: number): string {
  return skipped > 0
    ? ` · ${plural(skipped, 'item')} skipped: you can only delete your own media`
    : ''
}

/** D33: how many of the targets the filters hide. */
export function hiddenText(hidden: number): string {
  if (hidden <= 0) return ''
  return hidden === 1
    ? ' (1 of them is hidden by the filters)'
    : ` (${hidden.toLocaleString('en')} of them are hidden by the filters)`
}

/** “N days left” on a Trash tile; null when nothing purges it. */
export function daysLeftLabel(daysLeft: number | null): string | null {
  if (daysLeft === null) return null
  if (daysLeft <= 0) return 'Deleted today'
  return `${plural(daysLeft, 'day')} left`
}

/** The badge turns red at 3 days or less (system.md §2). */
export function isUrgent(daysLeft: number | null): boolean {
  return daysLeft !== null && daysLeft <= 3
}

/** Bytes as the inspector writes them: "2.4 MB". */
export function formatBytes(bytes: number | null): string | null {
  if (bytes === null || bytes < 0) return null
  if (bytes < 1000) return `${bytes} B`
  const units = ['kB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  const digits = value < 10 ? 1 : 0
  return `${value.toFixed(digits)} ${units[unit]}`
}

// ---- The Trash grid -----------------------------------------------------------

export const TRASH_TILE_MIN = 160
export const TRASH_TILE_MIN_PHONE = 104
export const TRASH_GAP = 8

export interface TrashGrid {
  columns: number
  /** a square tile's side, px */
  size: number
  rows: number
}

/** Square tiles filling `width`, at least `min` wide (prototype `.mm-trash__row`). */
export function trashGrid(
  width: number,
  count: number,
  min = TRASH_TILE_MIN,
  gap = TRASH_GAP,
): TrashGrid {
  const columns = Math.max(1, Math.floor((width + gap) / (min + gap)))
  const size = Math.max(0, (width - gap * (columns - 1)) / columns)
  return { columns, size, rows: Math.ceil(count / columns) }
}

export type TrashMove =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'first'
  | 'last'
  | 'page-up'
  | 'page-down'

/** Where an arrow (or Home, End, PageUp, PageDown) moves the focus. */
export function trashTarget(
  current: number,
  count: number,
  columns: number,
  to: TrashMove,
  pageRows = 1,
): number {
  const last = count - 1
  if (last < 0) return -1
  if (to === 'first') return 0
  if (to === 'last') return last
  if (current < 0) return 0
  const page = Math.max(1, pageRows) * columns
  switch (to) {
    case 'left':
      return Math.max(0, current - 1)
    case 'right':
      return Math.min(last, current + 1)
    case 'up':
      return current - columns >= 0 ? current - columns : current
    case 'down':
      return current + columns <= last ? current + columns : current
    case 'page-up':
      return Math.max(current % columns, current - page)
    case 'page-down': {
      const target = current + page
      if (target <= last) return target
      const lastRowStart = last - (last % columns)
      return Math.min(last, lastRowStart + (current % columns))
    }
    default:
      return current
  }
}

/** The keys the Trash grid claims itself (core's arrows need the grid). */
export const TRASH_KEYS: Readonly<Record<string, TrashMove>> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Home: 'first',
  End: 'last',
  PageUp: 'page-up',
  PageDown: 'page-down',
}

// ---- Where used (the permanent-delete confirm) ---------------------------------

/** How many refs the confirm lists (system.md §2). */
export const USAGE_SHOWN = 4

export interface UsageInput {
  id: number
  filename: string
  /** refs from `usage?ids=`; undefined while unknown */
  refs?: readonly UsageRef[]
  /** places; from `usage` or the full item's `usageCount`; null = unknown */
  count: number | null
  /** places in posts the user can't read, counted in `count`; from `usage` */
  unreadable?: number
}

export interface UsageLine {
  key: string
  title: string
  type: string
  featured: boolean
  /** the item's file, when several items are involved */
  file: string | null
}

export interface UsageSummary {
  /** places the known counts add up to */
  places: number
  /** some item's usage is unknown: "may be incomplete" */
  unknown: boolean
  /** any listed or known ref uses an item as a featured image */
  featured: boolean
  lines: UsageLine[]
  /** places beyond the listed lines, not counting `unreadable` */
  more: number
  /** places in posts the user can't read: never listed */
  unreadable: number
}

function hasContext(ref: UsageRef, context: UsageContext): boolean {
  return ref.contexts.includes(context)
}

/** Sums the where-used counts and picks the first few refs to list. */
export function summariseUsage(items: readonly UsageInput[]): UsageSummary {
  let places = 0
  let unreadable = 0
  let unknown = false
  let featured = false
  const lines: UsageLine[] = []
  const several = items.length > 1
  for (const item of items) {
    if (item.count === null) {
      unknown = true
    } else {
      places += item.count
      unreadable += item.unreadable ?? 0
    }
    for (const ref of item.refs ?? []) {
      const isFeatured = hasContext(ref, 'featured')
      featured ||= isFeatured
      if (lines.length < USAGE_SHOWN) {
        lines.push({
          key: `${item.id}:${ref.postId ?? ref.title}:${lines.length}`,
          title: ref.title,
          type: ref.postTypeLabel,
          featured: isFeatured,
          file: several ? item.filename : null,
        })
      }
    }
  }
  return {
    places,
    unknown,
    featured,
    lines,
    more: Math.max(0, places - lines.length - unreadable),
    unreadable,
  }
}
