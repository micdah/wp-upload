// The palette's sources (system.md §4): Actions, Go to folder and Media. The
// builders are pure; Palette.tsx passes in the registry, the keymap, the URL
// and the data.
//
// Actions are the command registry (commands are the palette's contract):
// every implemented, available command, plus the palette-only actions that
// write URL state (type and Missing alt filters, sort orders, Clear filters;
// replace, D16).

import {
  type Folder,
  type FolderRef,
  type LibraryItemTile,
  SORT_KEYS,
  type SortKey,
  TYPE_FILTERS,
  type TypeFilter,
} from '../../../../../shared/library-api'
import type {
  Availability,
  CommandInfo,
  CommandName,
} from '../../core/commands/registry'
import type { RegisteredBinding } from '../../core/keymap/bindings'
import type { UrlState } from '../../core/url/codec'
import type { UrlPatch } from '../../core/url/history'
import { argumentUse, PALETTE_HIDDEN } from './argumentCommands'
import { CAPS, fuzzyMatch, type Rankable, rank } from './rank'

export type PaletteGroup = 'actions' | 'folders' | 'media'

export const GROUP_TITLES: Record<PaletteGroup, string> = {
  actions: 'Actions',
  folders: 'Go to folder',
  media: 'Media',
}

/** What the row shows before the label. */
export type EntryIcon =
  | { kind: 'command'; group: string; name: string }
  | { kind: 'filter' }
  | { kind: 'sort' }
  | { kind: 'clear' }
  | { kind: 'folder'; color: string | null }
  | { kind: 'media'; item: LibraryItemTile }

export interface PaletteEntry extends Rankable {
  key: string
  group: PaletteGroup
  icon: EntryIcon
  /** The binding whose chord the row shows, if any. */
  chord?: Pick<RegisteredBinding, 'key' | 'mod' | 'shift'>
  run(): void
}

// ---- Actions ------------------------------------------------------------------------

export interface ActionEnv {
  commands: readonly CommandName[]
  isImplemented(name: CommandName): boolean
  availability(name: CommandName, args?: unknown): Availability
  info(name: CommandName): CommandInfo
  bindings: readonly RegisteredBinding[]
  /** Detail mode (`?item=`) or the grid: which bindings' chords to show. */
  detail: boolean
  /** How many items "current item" commands act on (currentItemTargets). */
  targets: number
  url: UrlState
  run(name: CommandName, args?: unknown): void
  navigate(patch: UrlPatch): void
  /** What Undo would revert, as its toast said it (lastUndoLabel). */
  undoLabel?: string | null
}

/** Download and Delete only show with a target (system.md §4). */
const NEEDS_TARGET: ReadonlySet<string> = new Set([
  'items.download',
  'items.delete',
])

/** Other words an action is found by. */
const KEYWORDS: Partial<Record<string, string>> = {
  'theme.toggle': 'switch theme dark light mode colour color scheme',
  'upload.pick': 'add files import',
  'help.shortcuts': 'keys keyboard help cheat sheet',
  'trash.open': 'go to trash bin deleted restore',
  'panels.toggle-folders': 'sidebar show hide',
  'panels.toggle-inspector': 'sidebar details info show hide',
  'selection.select-all': 'everything',
  'grid.layout-toggle': 'square justified',
  'session.logout': 'sign out',
  'items.delete': 'delete remove bin',
}

/** Suggested with an empty query, in this order (system.md §4: "common actions"). */
export const COMMON_ACTIONS: readonly string[] = [
  'upload.pick',
  'items.download',
  'items.delete',
  'folders.move-to',
  'folders.create',
  'trash.open',
  'help.shortcuts',
  'theme.toggle',
  'panels.toggle-folders',
  'panels.toggle-inspector',
]

function argsKey(args: unknown): string {
  return JSON.stringify(args ?? null)
}

/** The binding to show for a command and its arguments: visible first, then this mode's. */
function chordFor(
  bindings: readonly RegisteredBinding[],
  args: unknown,
  detail: boolean,
): RegisteredBinding | undefined {
  const matching = bindings.filter(
    (binding) => argsKey(binding.args) === argsKey(args),
  )
  const fits = (binding: RegisteredBinding) =>
    binding.mode === 'any' || (binding.mode === 'detail') === detail
  return (
    matching.find((binding) => !binding.hidden && fits(binding)) ??
    matching.find((binding) => !binding.hidden) ??
    matching[0]
  )
}

function safeAvailability(
  env: ActionEnv,
  name: CommandName,
  args?: unknown,
): boolean {
  try {
    return env.availability(name, args).ok
  } catch {
    // An available() that needs an argument it didn't get: not listable.
    return false
  }
}

function plural(count: number): string {
  return count === 1 ? '1 item' : `${count} items`
}

export function commandActions(env: ActionEnv): PaletteEntry[] {
  const entries: PaletteEntry[] = []
  for (const name of env.commands) {
    if (PALETTE_HIDDEN.has(name) || !env.isImplemented(name)) {
      continue
    }
    const use = argumentUse(name)
    if (use === 'never') {
      continue
    }
    if (NEEDS_TARGET.has(name) && env.targets === 0) {
      continue
    }
    const info = env.info(name)
    const own = env.bindings.filter((binding) => binding.command === name)
    const base = {
      group: 'actions' as const,
      icon: { kind: 'command', group: info.group, name } as const,
      keywords: KEYWORDS[name],
      hint: NEEDS_TARGET.has(name) ? plural(env.targets) : undefined,
    }
    if (use === null && safeAvailability(env, name)) {
      entries.push({
        ...base,
        key: `command:${name}`,
        label:
          name === 'undo.last' && env.undoLabel
            ? `Undo: ${env.undoLabel}`
            : info.label,
        chord: chordFor(own, undefined, env.detail),
        run: () => env.run(name),
      })
    }
    // Arguments bindings pass: "Larger thumbnails", "Delete permanently…".
    const seen = new Set<string>()
    for (const binding of own) {
      const key = argsKey(binding.args)
      if (binding.args === undefined || seen.has(key)) {
        continue
      }
      seen.add(key)
      if (!safeAvailability(env, name, binding.args)) {
        continue
      }
      entries.push({
        ...base,
        key: `command:${name}:${key}`,
        label: binding.label ?? info.label,
        chord: chordFor(own, binding.args, env.detail),
        run: () => env.run(name, binding.args),
      })
    }
  }
  return entries
}

/** The sort menu's labels (the filter bar's, which the palette may not import). */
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

const TYPE_LABELS: Record<TypeFilter, string> = {
  image: 'Images',
  video: 'Video',
  audio: 'Audio',
  document: 'Documents',
}

/** Clears search and every filter, keeping folder and sort (the filter bar's Clear). */
export const CLEAR_FILTERS = {
  q: null,
  type: null,
  alt: null,
  size: null,
  orient: null,
  month: null,
} as const satisfies UrlPatch

/** Palette-only actions that write URL state (replace, D16). None in the Trash. */
export function urlActions(
  url: UrlState,
  navigate: (patch: UrlPatch) => void,
): PaletteEntry[] {
  if (url.folder === 'trash') {
    return []
  }
  const entries: PaletteEntry[] = []
  const add = (
    key: string,
    label: string,
    icon: EntryIcon,
    patch: UrlPatch,
    keywords?: string,
  ) => {
    entries.push({
      key: `url:${key}`,
      group: 'actions',
      label,
      icon,
      keywords,
      run: () => navigate(patch),
    })
  }
  const filtered =
    url.q !== null ||
    url.type !== null ||
    url.alt !== null ||
    url.size !== null ||
    url.orient !== null ||
    url.month !== null
  if (filtered) {
    add(
      'clear',
      'Clear filters',
      { kind: 'clear' },
      CLEAR_FILTERS,
      'reset search show all',
    )
  }
  for (const type of TYPE_FILTERS) {
    if (url.type !== type) {
      add(
        `type:${type}`,
        `Filter: ${TYPE_LABELS[type]}`,
        { kind: 'filter' },
        { type },
        'type kind show only',
      )
    }
  }
  if (url.type !== null) {
    add(
      'type:all',
      'Filter: All types',
      { kind: 'filter' },
      { type: null },
      'type kind show all',
    )
  }
  if (url.alt === null) {
    add(
      'alt',
      'Filter: Missing alt text',
      { kind: 'filter' },
      { alt: 'missing' },
      'accessibility',
    )
  } else {
    add(
      'alt',
      'Filter: Remove Missing alt text',
      { kind: 'filter' },
      { alt: null },
      'accessibility show all',
    )
  }
  for (const sort of SORT_KEYS) {
    if (url.sort !== sort) {
      add(
        `sort:${sort}`,
        `Sort: ${SORT_LABELS[sort]}`,
        { kind: 'sort' },
        { sort },
        'order by',
      )
    }
  }
  return entries
}

/** With no query: the common actions that are offered now, at most `cap`. */
export function suggestedActions(
  actions: readonly PaletteEntry[],
  cap: number,
): PaletteEntry[] {
  const byCommand = new Map<string, PaletteEntry>()
  for (const entry of actions) {
    if (entry.icon.kind === 'command' && !byCommand.has(entry.icon.name)) {
      byCommand.set(entry.icon.name, entry)
    }
  }
  return COMMON_ACTIONS.flatMap((name) => byCommand.get(name) ?? []).slice(
    0,
    cap,
  )
}

// ---- Folders ------------------------------------------------------------------------

export interface FolderEntryInput {
  folders: readonly Folder[]
  openFolder(folder: FolderRef, name: string): void
}

/**
 * All files, Uncategorized and every folder depth-first in the tree's
 * order, each with its parent path as the hint. Only with FileBird.
 */
export function folderEntries({
  folders,
  openFolder,
}: FolderEntryInput): PaletteEntry[] {
  const children = new Map<number, Folder[]>()
  for (const folder of folders) {
    const siblings = children.get(folder.parent) ?? []
    siblings.push(folder)
    children.set(folder.parent, siblings)
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => a.ord - b.ord || a.id - b.id)
  }
  const entries: PaletteEntry[] = [
    {
      key: 'folder:all',
      group: 'folders',
      label: 'All files',
      icon: { kind: 'folder', color: null },
      keywords: 'library everything',
      run: () => openFolder('all', 'All files'),
    },
    {
      key: 'folder:0',
      group: 'folders',
      label: 'Uncategorized',
      icon: { kind: 'folder', color: null },
      run: () => openFolder(0, 'Uncategorized'),
    },
  ]
  const visited = new Set<number>()
  const walk = (parent: number, path: string[]) => {
    for (const folder of children.get(parent) ?? []) {
      if (visited.has(folder.id)) {
        continue
      }
      visited.add(folder.id)
      entries.push({
        key: `folder:${folder.id}`,
        group: 'folders',
        label: folder.name,
        hint: path.join(' / ') || undefined,
        icon: { kind: 'folder', color: folder.color },
        run: () => openFolder(folder.id, folder.name),
      })
      walk(folder.id, [...path, folder.name])
    }
  }
  walk(0, [])
  return entries
}

/** With no query: All files, Uncategorized and the top-level folders. */
export function suggestedFolders(
  entries: readonly PaletteEntry[],
  cap: number,
): PaletteEntry[] {
  return entries.filter((entry) => entry.hint === undefined).slice(0, cap)
}

// ---- Media --------------------------------------------------------------------------

export interface MediaEntryInput {
  items: readonly LibraryItemTile[]
  folderName(folder: number | null): string | null
  openItem(item: LibraryItemTile): void
}

export function mediaEntries({
  items,
  folderName,
  openItem,
}: MediaEntryInput): PaletteEntry[] {
  return items.map((item) => {
    const folder = folderName(item.folder)
    return {
      key: `media:${item.id}`,
      group: 'media',
      label: item.title || item.filename,
      hint: folder ? `${item.filename} · ${folder}` : item.filename,
      icon: { kind: 'media', item },
      run: () => openItem(item),
    }
  })
}

// ---- Results ------------------------------------------------------------------------

export interface PaletteResult {
  entry: PaletteEntry
  /** Label indices to highlight. */
  indices: number[]
}

export interface PaletteSources {
  actions: readonly PaletteEntry[]
  folders: readonly PaletteEntry[]
  /** Already matched by the server, in its order. */
  media: readonly PaletteEntry[]
}

/**
 * What the palette lists for `query`, grouped Actions, Go to folder, Media.
 * With no query, the common actions and the top folders.
 */
export function paletteResults(
  query: string,
  sources: PaletteSources,
): PaletteResult[] {
  if (query.trim() === '') {
    return [
      ...suggestedActions(sources.actions, CAPS.actions),
      ...suggestedFolders(sources.folders, CAPS.folders),
    ].map((entry) => ({ entry, indices: [] }))
  }
  const ranked = (entries: readonly PaletteEntry[], cap: number) =>
    rank(query, entries, cap).map(({ entry, indices }) => ({ entry, indices }))
  return [
    ...ranked(sources.actions, CAPS.actions),
    ...ranked(sources.folders, CAPS.folders),
    ...sources.media.slice(0, CAPS.media).map((entry) => ({
      entry,
      indices: fuzzyMatch(query, entry.label)?.indices ?? [],
    })),
  ]
}
