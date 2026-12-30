// The filter bar's rules, as pure functions: labels, which chips show, the
// active extra filters, and the summary. The URL is the only state: every
// filter is a query parameter, written with replace.

import {
  ORIENTATIONS,
  type Orientation,
  SIZE_FILTERS,
  type SizeFilter,
  SORT_KEYS,
  type SortKey,
  type TypeFilter,
} from '../../../../../shared/constants'
import type {
  FacetCounts,
  Facets,
  MonthCount,
  TypeCounts,
} from '../../../../../shared/schemas'
import type { UrlState } from '../../core/url/codec'
import type { UrlPatch } from '../../core/url/history'

/** The sort menu's labels. */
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

export const SORT_OPTIONS = SORT_KEYS.map((key) => ({
  key,
  label: SORT_LABELS[key],
}))

export const SIZE_LABELS: Record<SizeFilter, string> = {
  gt1: '> 1 MB',
  gt5: '> 5 MB',
}

export const ORIENTATION_LABELS: Record<Orientation, string> = {
  landscape: 'Landscape',
  portrait: 'Portrait',
  square: 'Square',
}

export const SIZE_OPTIONS = SIZE_FILTERS.map((key) => ({
  key,
  label: SIZE_LABELS[key],
}))

export const ORIENTATION_OPTIONS = ORIENTATIONS.map((key) => ({
  key,
  label: ORIENTATION_LABELS[key],
}))

/** "November 2026" for `2026-11` (English, like the rest of the UI). */
export function monthLabel(month: string): string {
  const [year, number] = month.split('-').map(Number)
  if (!year || !number) return month
  return new Date(Date.UTC(year, number - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** Bytes as "12.3 MB" (decimal units, like the size filters). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1000) {
    return `${Math.max(0, Math.round(bytes || 0))} B`
  }
  const units = ['kB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }
  const digits = value >= 100 ? 0 : 1
  return `${value.toFixed(digits)} ${units[unit]}`
}

/**
 * The counts the filter controls show: the faceted `controls` (each with
 * every other filter applied), or for an older plugin the folder alone.
 * Sizes and orientations have no fallback count.
 */
export interface ControlCounts {
  faceted: boolean
  /** "All": every type, without the type filter */
  all: number
  types: TypeCounts
  missingAlt: number
  months: MonthCount[]
  sizes: Record<SizeFilter, number> | null
  orients: Record<Orientation, number> | null
}

export function controlCounts(facets: Facets): ControlCounts {
  const { controls } = facets
  if (!controls) {
    return {
      faceted: false,
      all: facets.folder.total,
      types: facets.folder.types,
      missingAlt: facets.folder.missingAlt,
      months: facets.months,
      sizes: null,
      orients: null,
    }
  }
  const { image, video, audio, document } = controls.types
  return {
    faceted: true,
    // Every kind has exactly one type, so the types add up to the whole.
    all: image + video + audio + document,
    types: controls.types,
    missingAlt: controls.missingAlt,
    months: controls.months,
    sizes: controls.sizes,
    orients: controls.orients,
  }
}

export interface TypeChip {
  /** null is "All". */
  type: TypeFilter | null
  label: string
  /** null while the exact counts load */
  count: number | null
  active: boolean
}

const TYPE_CHIPS: readonly { type: TypeFilter | null; label: string }[] = [
  { type: null, label: 'All' },
  { type: 'image', label: 'Images' },
  { type: 'video', label: 'Video' },
  { type: 'audio', label: 'Audio' },
  { type: 'document', label: 'Documents' },
]

/**
 * The type segments. Which show comes from the folder alone (facets
 * `folder` scope), so they don't come and go as other filters change: a
 * type with no items in the folder is hidden unless it is the active one.
 * The counts are `counts` (null: loading), so a shown type may read 0.
 */
export function typeChips(
  folder: FacetCounts,
  counts: ControlCounts | null,
  active: TypeFilter | null,
): TypeChip[] {
  return TYPE_CHIPS.flatMap(({ type, label }) => {
    const isActive = type === active
    if (type !== null && folder.types[type] === 0 && !isActive) return []
    const count =
      counts === null ? null : type === null ? counts.all : counts.types[type]
    return [{ type, label, count, active: isActive }]
  })
}

export interface MonthChoice {
  month: string
  /** null while the exact counts load */
  count: number | null
}

/**
 * The "+ Filter → Uploaded" months, newest first: those with items, plus
 * the selected month even at 0 (so it can still be turned off).
 */
export function monthChoices(
  months: readonly MonthCount[] | null,
  selected: string | null,
): MonthChoice[] {
  const choices: MonthChoice[] = months ? [...months] : []
  if (selected !== null && !choices.some((ch) => ch.month === selected)) {
    choices.push({ month: selected, count: months ? 0 : null })
    choices.sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))
  }
  return choices
}

/** Clears search and every filter, keeping folder and sort. */
export const CLEAR_FILTERS = {
  q: null,
  type: null,
  alt: null,
  size: null,
  orient: null,
  month: null,
} as const satisfies UrlPatch

/** What search matches (`q` in CollectionParamsSchema). */
export const SEARCH_HINT =
  'Every word must match, each in any of the title, caption, description, ' +
  'alt text, file name, path, or EXIF title, caption or keywords.'

export type ExtraFilter = 'size' | 'orient' | 'month'

export interface ActiveChip {
  filter: ExtraFilter
  label: string
}

/** The active extra filters, as removable chips. */
export function activeExtraChips(
  state: Pick<UrlState, 'size' | 'orient' | 'month'>,
): ActiveChip[] {
  const chips: ActiveChip[] = []
  if (state.size !== null) {
    chips.push({ filter: 'size', label: SIZE_LABELS[state.size] })
  }
  if (state.orient !== null) {
    chips.push({ filter: 'orient', label: ORIENTATION_LABELS[state.orient] })
  }
  if (state.month !== null) {
    chips.push({ filter: 'month', label: monthLabel(state.month) })
  }
  return chips
}

/**
 * `N items · total size · N uploading` (the size once facets for this view
 * are in; uploads while any in this view are going).
 */
export function summaryText(
  total: number,
  bytes: number | null,
  uploading = 0,
): string {
  const parts = [
    `${total.toLocaleString('en')} ${total === 1 ? 'item' : 'items'}`,
  ]
  if (bytes !== null) {
    parts.push(formatBytes(bytes))
  }
  if (uploading > 0) {
    parts.push(`${uploading.toLocaleString('en')} uploading`)
  }
  return parts.join(' · ')
}

/** A chip's count: `48.2k` from 10,000 up, so large counts stay short. */
export function compactCount(value: number): string {
  if (value < 10_000) {
    return value.toLocaleString('en')
  }
  const [divisor, unit] = value >= 999_950 ? [1e6, 'M'] : [1e3, 'k']
  return `${Number((value / divisor).toFixed(1))}${unit}`
}
