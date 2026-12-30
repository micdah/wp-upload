// The Trash view, in place of the grid at `?folder=trash`: its own bar, the
// purge notice, and square, desaturated tiles with "N days left", virtualised
// by rows.
//
// Selection follows the grid's click model: a click or tap focuses;
// Cmd/Ctrl-click, `X` and Shift-click select; the check circles show on the
// focused tile, and on all while anything is selected (and on hover with a
// mouse). Core's `grid.move-focus` needs the grid's controller, so the arrows,
// Home/End and PageUp/PageDown are claimed here with preventDefault();
// Shift+arrows, Mod+A, `X` and Esc's first step are core's. Space peeks at the
// focused item (peek has no actions, so it stays read-only); Enter and a
// double-click open nothing, as detail is the library's.
// Esc with nothing selected leaves for the folder you came from.

import { Button, Tooltip, UnstyledButton } from '@mantine/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  type MouseEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { MediaKind } from '../../../../../shared/constants'
import type { LibraryItemTile } from '../../../../../shared/schemas'
import { registerCenter } from '../../core/collection/centerApi'
import { useCollection } from '../../core/collection/hooks'
import { pictureFor } from '../../core/collection/renditions'
import { runCommand } from '../../core/commands/registry'
import { useCommand } from '../../core/commands/useCommand'
import { alignedChunks, useItemChunks } from '../../core/data/items'
import { libraryKeys } from '../../core/data/keys'
import { trashSummaryQueryOptions } from '../../core/data/trash'
import { useKeyLayer } from '../../core/keymap/layers'
import { coreStore, useCore } from '../../core/state'
import { announce } from '../../core/ui/announce'
import {
  ArchiveIcon,
  AudioIcon,
  BackIcon,
  CheckIcon,
  DeleteIcon,
  FileIcon,
  InfoIcon,
  PdfIcon,
  UndoIcon,
  VideoIcon,
} from '../../core/ui/icons'
import { noSelectProps } from '../../core/ui/noSelect'
import { usePointerKind } from '../../core/ui/pointerKind'
import { pressedInside, pressPointerType } from '../../core/ui/pressTarget'
import { ctrlClickToggled, openTileMenu } from '../item-menu'
import {
  daysLeftLabel,
  formatBytes,
  isUrgent,
  TRASH_GAP,
  TRASH_KEYS,
  TRASH_TILE_MIN,
  TRASH_TILE_MIN_PHONE,
  trashGrid,
  trashTarget,
} from './model'
import { leaveTrash } from './runtime'
import classes from './Trash.module.css'

const PADDING = 16
const CHECK_SELECTOR = '[data-mm-check]'

export default function TrashView() {
  const collection = useCollection()
  const queryClient = useQueryClient()
  // Esc clears the selection first, then leaves the Trash.
  // One layer for the whole view, so its place under sheets and drawers
  // opened later never changes.
  useKeyLayer('trash', () => {
    const core = coreStore.getState()
    if (core.selection.size > 0) {
      core.clearSelection()
      announce('Selection cleared')
    } else {
      leaveTrash()
    }
  })
  // The real Trash rows, not the previous folder's kept for a moment.
  const settled = !collection.isPlaceholder
  let body: ReactNode
  if (collection.status === 'pending' || !settled) {
    body = (
      <p className={classes.status} role='status'>
        Loading the Trash…
      </p>
    )
  } else if (collection.status === 'error' && collection.total === 0) {
    body = (
      <div className={classes.status} role='alert'>
        <p>The Trash couldn’t be loaded.</p>
        <Button
          variant='default'
          onClick={() =>
            void queryClient.invalidateQueries({
              queryKey: libraryKeys.collections(),
            })
          }
        >
          Try again
        </Button>
      </div>
    )
  } else if (collection.total === 0) {
    body = <EmptyTrash />
  } else {
    body = <TrashGrid ids={collection.ids} />
  }
  return (
    <section
      className={classes.view}
      aria-labelledby='mm-trash-title'
      data-mm-trash=''
    >
      <TrashBar total={settled ? collection.total : null} />
      <PurgeNotice />
      {body}
    </section>
  )
}

// ---- The bar -------------------------------------------------------------------------------

type BarCommand =
  'trash.restore' | 'trash.empty' | 'items.delete' | 'selection.select-all'

function BarButton({
  command,
  permanent = false,
  icon,
  label,
  danger = false,
  primary = false,
}: {
  command: BarCommand
  /** `items.delete`'s permanent variant */
  permanent?: boolean
  icon: ReactNode
  label: string
  danger?: boolean
  primary?: boolean
}) {
  const state = useCommand(command, permanent ? { permanent } : undefined)
  return (
    <Tooltip
      label={state.enabled ? label : `${label}: ${state.reason}`}
      openDelay={400}
      withinPortal
      events={{ hover: true, focus: true, touch: false }}
    >
      <Button
        type='button'
        size='compact-sm'
        variant={primary ? 'default' : 'subtle'}
        color={danger ? 'red' : 'gray'}
        leftSection={icon}
        className={classes.barButton}
        data-danger={danger || undefined}
        aria-disabled={!state.enabled || undefined}
        data-disabled={!state.enabled || undefined}
        onClick={() => state.run()}
      >
        <span className={classes.barLabel}>{label}</span>
      </Button>
    </Tooltip>
  )
}

function TrashBar({ total }: { total: number | null }) {
  const selected = useCore((state) => state.selection.size)
  const { data: summary } = useQuery(trashSummaryQueryOptions())
  const count = summary?.count ?? total
  const bytes = formatBytes(summary?.bytes ?? null)
  return (
    <div
      className={classes.bar}
      data-mm-trash-bar=''
      data-selecting={selected > 0 || undefined}
      {...noSelectProps}
    >
      <Tooltip label='Back to the library (Esc)' openDelay={400} withinPortal>
        <UnstyledButton
          className={classes.back}
          aria-label='Back to the library'
          onClick={leaveTrash}
        >
          <BackIcon size={18} aria-hidden />
        </UnstyledButton>
      </Tooltip>
      <h2 className={classes.title} id='mm-trash-title'>
        <DeleteIcon size={16} aria-hidden className={classes.decor} />
        Trash
      </h2>
      {count !== null && (
        <span className={classes.count}>
          {count.toLocaleString('en')} {count === 1 ? 'item' : 'items'}
          {bytes && count > 0 ? ` · ${bytes}` : ''}
        </span>
      )}
      <span className={classes.spacer} />
      {selected > 0 ? (
        <>
          <span className={classes.selected} aria-live='off'>
            {selected.toLocaleString('en')} selected
          </span>
          <BarButton
            command='trash.restore'
            label='Restore'
            icon={<UndoIcon size={16} aria-hidden />}
          />
          <BarButton
            command='items.delete'
            permanent
            label='Delete permanently'
            danger
            icon={<DeleteIcon size={16} aria-hidden />}
          />
        </>
      ) : (
        <BarButton
          command='selection.select-all'
          label='Select all'
          icon={<CheckIcon size={16} aria-hidden />}
        />
      )}
      <BarButton
        command='trash.empty'
        label='Empty trash'
        primary
        icon={<DeleteIcon size={16} aria-hidden />}
      />
    </div>
  )
}

function PurgeNotice() {
  const config = useCore((state) => state.bootstrap?.site?.trash ?? null)
  const { data: summary } = useQuery(trashSummaryQueryOptions())
  const enabled = summary?.enabled ?? config?.enabled ?? true
  const days = summary?.days ?? config?.days ?? 30
  return (
    <p className={classes.notice} {...noSelectProps}>
      <InfoIcon size={16} aria-hidden className={classes.decor} />
      <span>
        {enabled
          ? `Items in the Trash are deleted permanently after ${days} days. Restoring puts an item back in its folder.`
          : 'The Trash is turned off on this site. These items were trashed before; restore them or delete them permanently.'}
      </span>
    </p>
  )
}

function EmptyTrash() {
  const days = useCore((state) => state.bootstrap?.site?.trash.days ?? 30)
  return (
    <div className={classes.empty}>
      <DeleteIcon size={40} stroke={1.25} aria-hidden />
      <h3 className={classes.emptyTitle}>Trash is empty</h3>
      <p>
        Deleted media waits here for {days} days before it’s removed for good.
      </p>
    </div>
  )
}

// ---- The grid --------------------------------------------------------------------------------

/** The pointer type behind a click: its press's (pressTarget.ts). */
function pointerTypeOf(event: MouseEvent): string {
  return pressPointerType({
    target: event.target,
    timeStamp: event.timeStamp,
    detail: event.detail,
    pointerType: (event.nativeEvent as Partial<PointerEvent>).pointerType,
  })
}

function TrashGrid({ ids }: { ids: readonly number[] }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  usePointerKind(scrollRef)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const phone = useCore((state) => state.viewport === 'phone')
  const focus = useCore((state) => state.focus)
  const selection = useCore((state) => state.selection)

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const measure = () =>
      setBox({
        width: Math.max(0, element.clientWidth - 2 * PADDING),
        height: element.clientHeight,
      })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const grid = useMemo(
    () =>
      trashGrid(
        box.width,
        ids.length,
        phone ? TRASH_TILE_MIN_PHONE : TRASH_TILE_MIN,
      ),
    [box.width, ids.length, phone],
  )
  const rowHeight = grid.size + TRASH_GAP
  const virtualizer = useVirtualizer({
    count: grid.rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    paddingStart: PADDING,
    paddingEnd: PADDING,
    overscan: 2,
  })
  // Rows change height with the width: measure again (as the grid does).
  const measuredHeight = useRef(rowHeight)
  useLayoutEffect(() => {
    if (measuredHeight.current !== rowHeight) {
      measuredHeight.current = rowHeight
      virtualizer.measure()
    }
  })

  const index = useMemo(() => {
    const map = new Map<number, number>()
    for (const [position, id] of ids.entries()) {
      map.set(id, position)
    }
    return map
  }, [ids])
  const focusIndex = focus === null ? -1 : (index.get(focus) ?? -1)

  // Hydration: the chunks around the rendered rows.
  const collection = useCollection()
  const virtualRows = virtualizer.getVirtualItems()
  const firstItem = (virtualRows[0]?.index ?? 0) * grid.columns
  const endItem = Math.min(
    ids.length,
    ((virtualRows.at(-1)?.index ?? -1) + 1) * grid.columns,
  )
  const chunks = useMemo(
    () => alignedChunks(collection.rows.snapshot, firstItem, endItem),
    [collection.rows, firstItem, endItem],
  )
  const hydrated = useItemChunks(chunks, 'tile')

  // --- Following focus (keys, centerApi.focusTile) ----------------------------
  const revealRow = useCallback(
    (row: number) => {
      const element = scrollRef.current
      if (!element) return
      const top = PADDING + row * rowHeight
      const bottom = top + grid.size
      if (top < element.scrollTop) {
        element.scrollTop = top - PADDING
      } else if (bottom > element.scrollTop + element.clientHeight) {
        element.scrollTop = bottom - element.clientHeight + PADDING
      }
    },
    [rowHeight, grid.size],
  )
  const tileElement = useCallback(
    (id: number) =>
      scrollRef.current?.querySelector<HTMLElement>(`[data-mm-tile="${id}"]`) ??
      null,
    [],
  )
  const focusDomRef = useRef(false)
  // A tile that moves to another row (other columns, a removal above it) is
  // a new element: the focused one is gone, so focus it again (as the grid
  // does).
  const shapeRef = useRef({ columns: grid.columns, ids })
  useLayoutEffect(() => {
    const before = shapeRef.current
    if (before.columns === grid.columns && before.ids === ids) return
    shapeRef.current = { columns: grid.columns, ids }
    const active = document.activeElement
    if (
      active === null ||
      active === document.body ||
      scrollRef.current?.contains(active)
    ) {
      focusDomRef.current = true
    }
  })
  useLayoutEffect(() => {
    if (!focusDomRef.current || focus === null) return
    const tile = tileElement(focus)
    if (tile) {
      focusDomRef.current = false
      if (document.activeElement !== tile) tile.focus({ preventScroll: true })
    }
  })
  const latest = useRef({ index, columns: grid.columns, revealRow })
  latest.current = { index, columns: grid.columns, revealRow }
  useEffect(
    () =>
      registerCenter({
        tileElement,
        focusTile: (id) => {
          const position = latest.current.index.get(id)
          if (position === undefined) return
          latest.current.revealRow(
            Math.floor(position / latest.current.columns),
          )
          const tile = tileElement(id)
          if (tile) {
            tile.focus({ preventScroll: true })
          } else {
            focusDomRef.current = true
          }
          if (coreStore.getState().focus !== id) {
            coreStore.getState().setFocus(id)
          }
        },
        revealItem: (id) => {
          const position = latest.current.index.get(id)
          if (position === undefined) return Promise.resolve(null)
          latest.current.revealRow(
            Math.floor(position / latest.current.columns),
          )
          return Promise.resolve(tileElement(id))
        },
      }),
    [tileElement],
  )

  // --- Keys (the grid's arrows need its controller; see the top) --------------
  // On the document, so they work wherever the Trash has the keyboard: a
  // tile, the scroller, or nowhere (after a removal). React's handlers run
  // first and the app's dispatcher after (on the window), which then skips
  // the claimed key.
  const keys = useRef({ focusIndex, ids, grid, rowHeight, box, revealRow })
  keys.current = { focusIndex, ids, grid, rowHeight, box, revealRow }
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.isComposing) return
      const target = event.target
      const here =
        target === document.body ||
        (target instanceof Node && scrollRef.current?.contains(target))
      if (!here) return
      const mod = event.metaKey || event.ctrlKey
      if ((event.key === 'Enter' || event.key === ' ') && !mod) {
        // Claimed either way, so the scroller never pages on Space.
        event.preventDefault()
        if (event.key === ' ' && !event.shiftKey && !event.repeat) {
          runCommand('peek.toggle')
        }
        return
      }
      const move = TRASH_KEYS[event.key]
      if (!move || mod) return
      event.preventDefault()
      const now = keys.current
      const pageRows = Math.max(
        1,
        Math.floor(now.box.height / now.rowHeight) - 1,
      )
      const position = trashTarget(
        now.focusIndex,
        now.ids.length,
        now.grid.columns,
        move,
        pageRows,
      )
      const id = now.ids[position]
      if (id === undefined) return
      const extend = event.shiftKey && !move.startsWith('page')
      coreStore
        .getState()
        .moveFocus(id, extend ? 'extend' : 'focus-only', now.ids)
      now.revealRow(Math.floor(position / now.grid.columns))
      focusDomRef.current = true
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  // --- Pointer selection ----------------------------------------
  const focusAtPressRef = useRef<number | null | undefined>(undefined)
  const onTileClick = useCallback(
    (id: number, event: MouseEvent) => {
      if (ctrlClickToggled(event)) return
      const store = coreStore.getState()
      const focusAtPress = focusAtPressRef.current
      focusAtPressRef.current = undefined
      const mouse = pointerTypeOf(event) === 'mouse'
      const focused = focusAtPress === undefined ? store.focus : focusAtPress
      // The circle shows on the focused tile, on all while selecting, and
      // on hover with a mouse; a first tap on another tile only focuses.
      const circleShown = mouse || focused === id || store.selection.size > 0
      if (
        !event.shiftKey &&
        pressedInside(event, CHECK_SELECTOR) &&
        circleShown
      ) {
        store.toggleSelected(id)
      } else if (event.shiftKey) {
        store.selectRange(id, ids, event.metaKey || event.ctrlKey, focusAtPress)
      } else if (event.metaKey || event.ctrlKey) {
        store.toggleSelected(id)
      } else {
        store.focusItem(id)
      }
    },
    [ids],
  )
  const onTileFocus = useCallback((id: number) => {
    if (coreStore.getState().focus !== id) coreStore.getState().setFocus(id)
  }, [])

  const firstVisible = (virtualizer.range?.startIndex ?? 0) * grid.columns
  const tabStop = focusIndex >= 0 ? focusIndex : firstVisible

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: an empty-space click; keys are on the document
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc does the same from the keyboard
    <div
      ref={scrollRef}
      className={classes.scroller}
      data-mm-trash-grid=''
      {...noSelectProps}
      tabIndex={-1}
      onPointerDown={() => {
        focusAtPressRef.current = coreStore.getState().focus
      }}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          !event.target.closest('[data-mm-tile]') &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey
        ) {
          coreStore.getState().clearAll()
        }
      }}
      onContextMenu={(event) => openTileMenu(event, 'trash', onTileClick)}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: an absolutely positioned ARIA grid, not a table */}
      <div
        role='grid'
        aria-labelledby='mm-trash-title'
        aria-multiselectable
        aria-rowcount={grid.rows}
        className={classes.grid}
        data-has-selection={selection.size > 0 || undefined}
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualRows.map((virtualRow) => {
          const start = virtualRow.index * grid.columns
          const end = Math.min(ids.length, start + grid.columns)
          const tiles = []
          for (let position = start; position < end; position += 1) {
            const id = ids[position] as number
            tiles.push(
              <TrashTile
                key={id}
                id={id}
                kind={collection.rows.kindAt(position)}
                item={hydrated.items.get(id)}
                left={(position - start) * (grid.size + TRASH_GAP)}
                size={grid.size}
                selected={selection.has(id)}
                focused={focus === id}
                tabStop={position === tabStop}
                onTileClick={onTileClick}
                onTileFocus={onTileFocus}
              />,
            )
          }
          return (
            // biome-ignore lint/a11y/useSemanticElements: an absolutely positioned ARIA grid, not a table
            // biome-ignore lint/a11y/useFocusableInteractive: rows aren't focusable in a grid; cells are
            <div
              key={virtualRow.index}
              role='row'
              aria-rowindex={virtualRow.index + 1}
              className={classes.row}
              style={{ top: virtualRow.start, height: grid.size }}
            >
              {tiles}
            </div>
          )
        })}
      </div>
    </div>
  )
}

const KIND_ICONS: Partial<Record<MediaKind, typeof FileIcon>> = {
  video: VideoIcon,
  audio: AudioIcon,
  document: PdfIcon,
  archive: ArchiveIcon,
}

interface TrashTileProps {
  id: number
  kind: MediaKind
  item: LibraryItemTile | undefined
  left: number
  size: number
  selected: boolean
  focused: boolean
  tabStop: boolean
  onTileClick(id: number, event: MouseEvent): void
  onTileFocus(id: number): void
}

const TrashTile = memo(function TrashTile({
  id,
  kind,
  item,
  left,
  size,
  selected,
  focused,
  tabStop,
  onTileClick,
  onTileFocus,
}: TrashTileProps) {
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const source = item ? pictureFor(item, size, size, ratio) : null
  const daysLeft = item?.trash?.daysLeft ?? null
  const label = daysLeftLabel(daysLeft)
  const descriptionId = label ? `mm-trash-${id}-about` : undefined
  const Icon = KIND_ICONS[item?.kind ?? kind] ?? FileIcon
  return (
    // biome-ignore lint/a11y/useSemanticElements: an absolutely positioned ARIA grid, not a table
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Trash grid's keys are on its scroller
    <div
      role='gridcell'
      className={classes.tile}
      data-mm-tile={id}
      aria-selected={selected}
      aria-label={item ? item.filename : 'Loading'}
      aria-describedby={descriptionId}
      data-focused={focused || undefined}
      tabIndex={tabStop ? 0 : -1}
      style={{ left, width: size, height: size }}
      onClick={(event) => onTileClick(id, event)}
      onFocus={() => onTileFocus(id)}
    >
      <div className={classes.media} aria-hidden>
        {source ? (
          <img src={source} alt='' decoding='async' draggable={false} />
        ) : (
          item && <Icon size={32} stroke={1.25} />
        )}
      </div>
      <span className={classes.check} data-mm-check='' aria-hidden />
      {label && (
        <>
          <span
            className={classes.badge}
            data-urgent={isUrgent(daysLeft) || undefined}
            data-text={label}
            aria-hidden
          />
          <span id={descriptionId} hidden>
            {label}
          </span>
        </>
      )}
    </div>
  )
})
