// The Mod+K command palette (system.md §4, screens.md S16): a Spotlight-style
// field near the top over Actions, Go to folder and Media (sources.ts, ranked
// by rank.ts). A combobox with aria-activedescendant over a listbox: ↑/↓ and
// Tab move, Enter runs, Esc and Mod+K close. It closes before running
// anything, and runs the choice once focus is back where the user left it.
// The keymap pauses while it is open (aria-modal). Lazy chunk.

import { Modal } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type {
  FolderRef,
  LibraryItemTile,
} from '../../../../../shared/library-api'
import {
  currentItemTargetsUnordered,
  getCurrentCollection,
} from '../../core/collection/hooks'
import { pictureFor } from '../../core/collection/renditions'
import {
  type Availability,
  type CommandName,
  commandAvailability,
  commandInfo,
  isImplemented,
  listCommands,
  runCommand,
} from '../../core/commands/registry'
import { mediaSearchQueryOptions } from '../../core/data/command-ui'
import { useFolderTree } from '../../core/data/folderTree'
import { isMacPlatform, listBindings } from '../../core/keymap/bindings'
import { useCore } from '../../core/state'
import { announce } from '../../core/ui/announce'
import {
  AltIcon,
  AudioIcon,
  CheckIcon,
  CloseIcon,
  CropIcon,
  DeleteIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  ImageIcon,
  InfoIcon,
  InspectorExpandIcon,
  KeyboardIcon,
  MoonIcon,
  MoveIcon,
  NextIcon,
  SearchIcon,
  SortIcon,
  VideoIcon,
} from '../../core/ui/icons'
import { noSelectProps } from '../../core/ui/noSelect'
import { lastUndoLabel } from '../../core/ui/toast'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import { offeredDeleteAvailability } from '../trash'
import { focusedElement, isPaletteKey, returnFocusLater } from './dialog'
import { Kbd, Keys } from './Kbd'
import { chordParts } from './keys'
import classes from './Palette.module.css'
import { highlightParts } from './rank'
import { revealPatch } from './reveal'
import {
  commandActions,
  type EntryIcon,
  folderEntries,
  GROUP_TITLES,
  mediaEntries,
  type PaletteResult,
  paletteResults,
  urlActions,
} from './sources'

/** Media search waits this long after the last keystroke (system.md §4). */
const MEDIA_DEBOUNCE_MS = 150
/** One character matches half the library; search from two. */
const MEDIA_MIN_LENGTH = 2
const MEDIA_LIMIT = 6
const ANNOUNCE_DELAY_MS = 500

// The registry's typed functions, called with a name and arguments read at
// run time (the bindings' `args`).
const run = runCommand as (name: CommandName, args?: unknown) => boolean
const anyAvailability = commandAvailability as (
  name: CommandName,
  args?: unknown,
) => Availability
// D93: plain Delete stays available where it can only explain itself (for
// its key); the palette doesn't offer it there.
const availability = (name: CommandName, args?: unknown): Availability =>
  name === 'items.delete'
    ? offeredDeleteAvailability(args as { permanent?: boolean } | undefined)
    : anyAvailability(name, args)

function openFolder(folder: FolderRef, name: string): void {
  const url = urlStore()
  const current = url.get()
  if (current.folder === folder && current.item === null) {
    return
  }
  // A guard (unsaved edits, D86) may hold it: this follows once it applies.
  url.navigate(
    { folder, item: null },
    {
      onApplied: () =>
        announce(
          `Showing ${typeof folder === 'number' && folder > 0 ? `“${name}”` : name}`,
        ),
    },
  )
}

/** Clears what would hide the item (reveal.ts), then opens it in detail mode. */
function openItem(item: LibraryItemTile): void {
  const url = urlStore()
  const current = url.get()
  const collection = getCurrentCollection()
  const settled =
    collection !== null &&
    collection.status === 'success' &&
    !collection.isPlaceholder
  const visible =
    current.folder !== 'trash' && settled && collection.rows.has(item.id)
  const patch = revealPatch(item, current, visible, settled)
  if (Object.keys(patch).length > 0) {
    url.navigate(patch)
  }
  run('detail.open', { id: item.id })
}

// ---- Icons --------------------------------------------------------------------------

type Icon = ComponentType<{
  size?: number
  stroke?: number
  'aria-hidden'?: boolean
}>

const COMMAND_ICONS: Partial<Record<string, Icon>> = {
  'items.download': DownloadIcon,
  'items.delete': DeleteIcon,
  'trash.open': DeleteIcon,
  'folders.move-to': MoveIcon,
  'help.shortcuts': KeyboardIcon,
  'theme.toggle': MoonIcon,
  'inspector.edit-image': CropIcon,
  'inspector.focus-alt': AltIcon,
}

const GROUP_ICONS: Partial<Record<string, Icon>> = {
  Navigate: NextIcon,
  Select: CheckIcon,
  View: ImageIcon,
  Panels: InspectorExpandIcon,
  Edit: CropIcon,
  Folders: FolderIcon,
  Files: FileIcon,
}

function MediaThumb({ item }: { item: LibraryItemTile }) {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio
  const src = pictureFor(item, 32, 32, ratio)
  if (src) {
    return (
      <img
        className={classes.thumb}
        src={src}
        alt=''
        width={32}
        height={32}
        loading='lazy'
      />
    )
  }
  const Fallback =
    item.kind === 'video'
      ? VideoIcon
      : item.kind === 'audio'
        ? AudioIcon
        : FileIcon
  return (
    <span className={classes.thumb}>
      <Fallback size={16} stroke={1.75} aria-hidden />
    </span>
  )
}

function EntryIconView({
  icon,
  entryKey,
}: {
  icon: EntryIcon
  entryKey: string
}) {
  if (icon.kind === 'media') {
    return <MediaThumb item={icon.item} />
  }
  let Glyph: Icon = InfoIcon
  if (icon.kind === 'command') {
    Glyph = COMMAND_ICONS[icon.name] ?? GROUP_ICONS[icon.group] ?? InfoIcon
  } else if (icon.kind === 'folder') {
    Glyph = FolderIcon
  } else if (icon.kind === 'sort') {
    Glyph = SortIcon
  } else if (icon.kind === 'clear') {
    Glyph = CloseIcon
  } else if (entryKey === 'url:alt') {
    Glyph = AltIcon
  } else {
    Glyph = SearchIcon
  }
  return (
    <span
      className={classes.icon}
      data-color={icon.kind === 'folder' && icon.color ? '' : undefined}
      style={
        icon.kind === 'folder' && icon.color
          ? ({ '--folder-color': icon.color } as CSSProperties)
          : undefined
      }
    >
      <Glyph size={16} stroke={1.75} aria-hidden />
    </span>
  )
}

function Highlighted({
  text,
  indices,
}: {
  text: string
  indices: number[]
}): ReactNode {
  if (indices.length === 0) {
    return text
  }
  return highlightParts(text, indices).map((part, index) =>
    part.match ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
      <mark key={index} className={classes.match}>
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  )
}

// ---- Sources --------------------------------------------------------------------------

function useSources(query: string) {
  const queryClient = useQueryClient()
  const url = useUrlState()
  const filebird = useCore((state) =>
    Boolean(state.bootstrap?.site?.filebird?.active),
  )
  // Re-reads the targets and availability whenever the core state changes.
  useCore((state) => state.selection)
  const tree = useFolderTree({ enabled: filebird }).data

  const [debounced] = useDebouncedValue(query.trim(), MEDIA_DEBOUNCE_MS)
  const searching = query.trim().length >= MEDIA_MIN_LENGTH
  const media = useQuery({
    ...mediaSearchQueryOptions(queryClient, debounced, MEDIA_LIMIT),
    enabled: searching && debounced.length >= MEDIA_MIN_LENGTH,
    // Keep the rows under a finger about to tap one while the next key loads.
    placeholderData: keepPreviousData,
  })

  const actions = [
    ...commandActions({
      commands: listCommands(),
      isImplemented,
      availability,
      info: commandInfo,
      bindings: listBindings(),
      detail: url.item !== null,
      targets: currentItemTargetsUnordered().size,
      url,
      run,
      navigate: (patch) => urlStore().navigate(patch),
      undoLabel: lastUndoLabel(),
    }),
    ...urlActions(url, (patch) => urlStore().navigate(patch)),
  ]

  const folders = useMemo(
    () =>
      filebird && tree
        ? folderEntries({
            folders: tree.folders,
            openFolder,
          })
        : [],
    [filebird, tree],
  )

  const folderNames = useMemo(
    () => new Map(tree?.folders.map((folder) => [folder.id, folder.name])),
    [tree],
  )
  const mediaItems = searching && media.data ? media.data.items : []
  const mediaList = mediaEntries({
    items: mediaItems,
    folderName: (folder) => {
      if (!filebird || folder === null) {
        return null
      }
      return folder === 0 ? 'Uncategorized' : (folderNames.get(folder) ?? null)
    },
    openItem,
  })

  return {
    actions,
    folders,
    media: mediaList,
    /** Media results for the text typed may still come. */
    pending: searching && (debounced !== query.trim() || media.isFetching),
  }
}

// ---- Palette --------------------------------------------------------------------------

export function Palette({ close }: { close: () => void }) {
  // Read on the first render, before the Modal's focus trap moves focus.
  const [opener] = useState(focusedElement)
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const phone = useCore((state) => state.viewport === 'phone')
  const mac = isMacPlatform()
  const input = useRef<HTMLInputElement>(null)
  const sources = useSources(query)
  const results = paletteResults(query, sources)
  const activeIndex = Math.max(
    0,
    results.findIndex((result) => result.entry.key === chosen),
  )
  const active: PaletteResult | undefined = results[activeIndex]

  const baseId = useId()
  const listId = `${baseId}-list`
  const optionId = (index: number) => `${baseId}-option-${index}`

  // Focus the field in the same task as the key or tap that opened it, so a
  // touch device brings up its keyboard (Mantine's trap focuses later).
  useLayoutEffect(() => {
    input.current?.focus()
  }, [])

  // Keep the active option in view as ↑/↓ walk the list (not on every
  // render: that would yank a list the user is scrolling).
  const activeKey = active?.entry.key
  useLayoutEffect(() => {
    if (activeKey !== undefined) {
      document
        .getElementById(`${baseId}-option-${activeIndex}`)
        ?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeKey, activeIndex, baseId])

  const dismiss = (then?: () => void) => {
    close()
    returnFocusLater(opener, then)
  }

  const choose = (result: PaletteResult | undefined) => {
    if (result) {
      dismiss(result.entry.run)
    }
  }

  const step = (by: 1 | -1) => {
    if (results.length > 0) {
      const next = (activeIndex + by + results.length) % results.length
      setChosen(results[next]?.entry.key ?? null)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Safari commits a composition with an Enter whose isComposing is false.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      step(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Tab') {
      // One field: Tab walks the results instead of leaving it.
      event.preventDefault()
      step(event.shiftKey ? -1 : 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(active)
    } else if (isPaletteKey(event)) {
      event.preventDefault()
      dismiss()
    }
  }

  const expanded = results.length > 0
  const trimmed = query.trim()
  const noMatches = !expanded && !sources.pending ? trimmed : null

  // The empty state only changes `aria-expanded`: say it, once the typing
  // has settled.
  useEffect(() => {
    if (noMatches === null) {
      return
    }
    const timer = setTimeout(
      () => announce(`No matches for “${noMatches}”`),
      ANNOUNCE_DELAY_MS,
    )
    return () => clearTimeout(timer)
  }, [noMatches])

  let lastGroup: string | null = null
  const groups: {
    group: string
    items: { result: PaletteResult; index: number }[]
  }[] = []
  results.forEach((result, index) => {
    if (result.entry.group !== lastGroup) {
      groups.push({ group: result.entry.group, items: [] })
      lastGroup = result.entry.group
    }
    groups.at(-1)?.items.push({ result, index })
  })

  return (
    <Modal.Root
      opened
      onClose={() => dismiss()}
      size={640}
      fullScreen={phone}
      yOffset='10dvh'
      returnFocus={false}
      // Not Modal.Content's className: Mantine puts that on the fixed inner
      // wrapper too.
      classNames={{ content: classes.content }}
    >
      <Modal.Overlay />
      <Modal.Content
        data-mm-palette=''
        // The field keeps focus (and the software keyboard): a press on a
        // heading or the empty text would move it to the dialog, where the
        // palette's keys don't work.
        onMouseDown={(event: MouseEvent) => {
          if (event.target !== input.current) {
            event.preventDefault()
          }
        }}
      >
        <Modal.Title className={classes.srOnly}>Command palette</Modal.Title>
        <div className={classes.search}>
          <SearchIcon size={18} stroke={1.75} aria-hidden />
          <input
            ref={input}
            className={classes.input}
            type='text'
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value)
              setChosen(null)
            }}
            onKeyDown={onKeyDown}
            placeholder='Search actions, folders and media…'
            aria-label='Search actions, folders and media'
            role='combobox'
            aria-autocomplete='list'
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-activedescendant={active ? optionId(activeIndex) : undefined}
            autoComplete='off'
            autoCorrect='off'
            autoCapitalize='off'
            spellCheck={false}
            inputMode='search'
            enterKeyHint='go'
            data-autofocus
          />
          <span className={classes.esc} aria-hidden>
            <Kbd>Esc</Kbd>
          </span>
        </div>
        {expanded ? (
          <div
            id={listId}
            role='listbox'
            aria-label='Results'
            className={classes.list}
            {...noSelectProps}
          >
            {groups.map(({ group, items }) => {
              const headingId = `${baseId}-group-${group}`
              return (
                // biome-ignore lint/a11y/useSemanticElements: an ARIA group of options inside a listbox, not a form fieldset
                <div key={group} role='group' aria-labelledby={headingId}>
                  <div id={headingId} className={classes.group}>
                    {GROUP_TITLES[group as keyof typeof GROUP_TITLES]}
                  </div>
                  {items.map(({ result, index }) => (
                    <Option
                      key={result.entry.key}
                      id={optionId(index)}
                      result={result}
                      active={index === activeIndex}
                      mac={mac}
                      onHover={() => setChosen(result.entry.key)}
                      onChoose={() => choose(result)}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        ) : (
          <p className={classes.empty}>
            {sources.pending ? 'Searching…' : `No matches for “${trimmed}”`}
          </p>
        )}
        {expanded && sources.pending && sources.media.length === 0 && (
          <p className={classes.searching}>Searching media…</p>
        )}
        <div className={classes.foot} aria-hidden>
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> to move
          </span>
          <span>
            <Kbd>Enter</Kbd> to run
          </span>
          <span>
            <Kbd>Esc</Kbd> to close
          </span>
        </div>
      </Modal.Content>
    </Modal.Root>
  )
}

function Option({
  id,
  result,
  active,
  mac,
  onHover,
  onChoose,
}: {
  id: string
  result: PaletteResult
  active: boolean
  mac: boolean
  onHover: () => void
  onChoose: () => void
}) {
  const { entry, indices } = result
  return (
    // Keyboard use goes through the combobox (aria-activedescendant); the
    // option only handles the pointer.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox handles keys
    // biome-ignore lint/a11y/useFocusableInteractive: options of a combobox's listbox stay unfocusable; the field keeps focus
    <div
      id={id}
      role='option'
      aria-selected={active}
      className={classes.option}
      data-group={entry.group}
      // Keep focus (and the caret) in the field.
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={(event) => {
        if (!active && event.pointerType === 'mouse') {
          onHover()
        }
      }}
      onClick={onChoose}
    >
      <EntryIconView icon={entry.icon} entryKey={entry.key} />
      <span className={classes.label}>
        <Highlighted text={entry.label} indices={indices} />
      </span>
      {entry.hint && <span className={classes.hint}>{entry.hint}</span>}
      {entry.chord && (
        <span className={classes.chord} aria-hidden>
          <Keys parts={chordParts(entry.chord, mac)} />
        </span>
      )}
    </div>
  )
}
