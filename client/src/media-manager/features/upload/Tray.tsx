// The upload tray: bottom right, the keyboard surface of every upload
// (pending tiles are visual only).
//
// - Header: "Uploading 3 of 5" → "Processing 2 of 5" → "Done · 5 uploaded"
//   or "4 uploaded · 2 failed"; the destination, total size and how many
//   wait for the server; an overall progress hairline; Retry all failed;
//   the parallel-uploads setting; collapse; close.
// - A line on whether the page may be closed: files still being sent from
//   this browser, or all of them on the server.
// - Rows: those waiting for the user (duplicates, failures) first, then the
//   newest batch in pick order, each with its status and its actions
//   (Retry, cancel, remove; Upload anyway / Skip for a likely duplicate). A
//   batch this page didn't start is labelled with where and when it began;
//   its failures can't be retried (the page doesn't have the file).
// - It hides 4 s after everything succeeded, never while hovered or
//   focused or while a duplicate waits; with failures it stays until
//   closed. Below 600 px it starts collapsed and spans the width.
//
// A labelled region; "Show uploads" (upload.show-tray) moves focus into it.

import { ActionIcon, Button, Menu, Tooltip } from '@mantine/core'
import {
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useStore } from 'zustand'
import { centerApi } from '../../core/collection/centerApi'
import { getCurrentCollection } from '../../core/collection/hooks'
import { runCommand } from '../../core/commands/registry'
import { useKeyLayer } from '../../core/keymap/layers'
import { useCan } from '../../core/perms'
import {
  AlertIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  CloudDoneIcon,
  DoneIcon,
  InfoIcon,
  MoreIcon,
  RetryIcon,
  UploadIcon,
} from '../../core/ui/icons'
import { KIND_ICONS } from '../../core/ui/kindIcons'
import { noSelectProps } from '../../core/ui/noSelect'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import { formatSize } from './files'
import {
  allSucceeded,
  batchLabel,
  computeUploadStats,
  isActive,
  overallProgress,
  STILL_PROCESSING_AFTER_MS,
  settled,
  trayHeading,
  trayNote,
  trayOrder,
  type UploadEntry,
} from './queue/model'
import {
  closeTray,
  decide,
  decideAll,
  destinationName,
  filebirdActive,
  hideTray,
  queue,
  remove,
  retry,
  retryAllFailed,
  setConcurrency,
  setTrayCollapsed,
  trayStore,
} from './runtime'
import classes from './Tray.module.css'

/** How long the tray stays after everything succeeded. */
export const AUTO_HIDE_MS = 4000

function useQueue() {
  return useSyncExternalStore(queue.subscribe, queue.getSnapshot)
}

/** A clock that ticks while something processes ("Still processing…"). */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

// --- Showing an uploaded item ---------------------------------------------

const FILTERS_CLEARED = {
  q: null,
  type: null,
  alt: null,
  size: null,
  orient: null,
  month: null,
} as const

function inCollection(id: number): boolean {
  const collection = getCurrentCollection()
  return (
    collection !== null &&
    !collection.isPlaceholder &&
    collection.ids.includes(id)
  )
}

function hasFilters(): boolean {
  const url = urlStore().get()
  return Object.keys(FILTERS_CLEARED).some(
    (name) => url[name as keyof typeof FILTERS_CLEARED] !== null,
  )
}

function reveal(id: number): void {
  if (urlStore().get().item !== null) {
    runCommand('detail.open', { id })
    return
  }
  void centerApi.revealItem(id).then(() => centerApi.focusTile(id))
}

/**
 * A done row's name: reveals and focuses the item's tile. When the view
 * doesn't show it (filters, another folder), it first goes where it is.
 */
function showItem(entry: UploadEntry): void {
  const id = entry.itemId
  if (id === null) return
  if (inCollection(id)) {
    reveal(id)
    return
  }
  const folder = urlStore().get().folder
  const shownHere = folder === 'all' || folder === entry.folder
  urlStore().navigate({
    ...FILTERS_CLEARED,
    ...(shownHere
      ? {}
      : { folder: filebirdActive() ? entry.folder : ('all' as const) }),
  })
  const started = Date.now()
  const wait = () => {
    if (inCollection(id)) reveal(id)
    else if (Date.now() - started < 5000) setTimeout(wait, 100)
  }
  wait()
}

/** A duplicate's match opens in detail: All files without filters, as the palette does. */
function openMatch(id: number): void {
  urlStore().navigate({ folder: 'all', ...FILTERS_CLEARED }, { replace: true })
  runCommand('detail.open', { id })
}

// --- Rows ------------------------------------------------------------------

function Thumb({ entry }: { entry: UploadEntry }) {
  // A row from another page has no local picture; once WordPress has the
  // item, its own thumbnail stands in.
  const src = entry.previewUrl ?? entry.result?.item.thumb?.url ?? null
  if (src) {
    return <img className={classes.thumb} src={src} alt='' draggable={false} />
  }
  const KindIcon = KIND_ICONS[entry.kind]
  return (
    <span className={classes.thumb} aria-hidden>
      {entry.status === 'rejected' ? (
        <AlertIcon size={16} />
      ) : (
        <KindIcon size={16} />
      )}
    </span>
  )
}

function MatchLine({ entry }: { entry: UploadEntry }) {
  const [first] = entry.matches
  if (!first) return null
  const more = entry.matches.length - 1
  // A match has the file's name, so the file's kind.
  const KindIcon = KIND_ICONS[entry.kind]
  return (
    <span className={classes.match}>
      {first.thumb ? (
        <img
          className={classes.matchThumb}
          src={first.thumb.url}
          alt=''
          draggable={false}
        />
      ) : (
        <span className={classes.matchThumb} aria-hidden>
          <KindIcon size={12} />
        </span>
      )}
      <span>
        A file named{' '}
        <button
          type='button'
          className={classes.link}
          onClick={() => openMatch(first.id)}
          title='Open it in the library'
        >
          {first.filename}
        </button>{' '}
        is already in the library{more > 0 ? ` (and ${more} more)` : ''}.
      </span>
    </span>
  )
}

function statusLine(entry: UploadEntry, now: number): ReactNode {
  switch (entry.status) {
    case 'rejected':
      return entry.error?.message ?? 'The upload failed.'
    case 'error':
      return entry.file ? (
        (entry.error?.message ?? 'The upload failed.')
      ) : (
        <>
          {entry.error?.message ?? 'The upload failed.'}
          <span className={classes.hint}>Drop the file again to retry.</span>
        </>
      )
    case 'checking':
      return 'Checking for duplicates…'
    case 'duplicate':
      return <MatchLine entry={entry} />
    case 'queued':
      return 'Waiting…'
    case 'uploading':
      return null
    case 'waiting':
      return 'Waiting for the server…'
    case 'processing':
      return entry.processingSince !== null &&
        now - entry.processingSince > STILL_PROCESSING_AFTER_MS
        ? 'Still processing — busy sites can take a few minutes'
        : 'Processing · generating thumbnail sizes'
    case 'skipped':
      return 'Skipped (already in the library)'
    case 'success': {
      const folder = entry.result?.folder
      const size = formatSize(entry.size)
      const filed =
        folder && !folder.assigned
          ? `${size} · not filed in “${destinationName(folder.id)}”: ${folder.message ?? 'filing failed'}`
          : size
      const warning = entry.result?.warning
      return warning ? `${filed} · ${warning}` : filed
    }
  }
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick(): void
  children: ReactNode
}) {
  return (
    <Tooltip label={label} openDelay={400} withinPortal>
      <ActionIcon
        variant='subtle'
        color='gray'
        size='sm'
        aria-label={label}
        onClick={onClick}
      >
        {children}
      </ActionIcon>
    </Tooltip>
  )
}

/** A button that starts uploads: disabled with the reason while can('upload') says no. */
function gate(blocked: string | null, run: () => void) {
  return {
    'aria-disabled': blocked ? true : undefined,
    'data-disabled': blocked ? true : undefined,
    title: blocked ?? undefined,
    onClick: () => {
      if (!blocked) run()
    },
  }
}

function RowActions({
  entry,
  blocked,
}: {
  entry: UploadEntry
  blocked: string | null
}) {
  const { key, name } = entry
  if (entry.status === 'duplicate') {
    return (
      <span className={classes.decide}>
        <Button
          size='compact-xs'
          {...gate(blocked, () => decide(key, 'upload'))}
        >
          Upload anyway
        </Button>
        <Button
          size='compact-xs'
          variant='default'
          onClick={() => decide(key, 'skip')}
        >
          Skip
        </Button>
      </span>
    )
  }
  if (entry.status === 'success') {
    return (
      <span className={classes.ok} title='Uploaded'>
        <DoneIcon size={16} aria-hidden />
      </span>
    )
  }
  const cancel = isActive(entry.status)
  return (
    <span className={classes.side}>
      {entry.status === 'uploading' && (
        <span className={classes.percent}>
          {Math.round(entry.progress * 100)}%
        </span>
      )}
      {(entry.status === 'waiting' || entry.status === 'processing') && (
        <span className={classes.spinner} aria-hidden />
      )}
      {entry.status === 'error' && entry.retryable && (
        <Button
          size='compact-xs'
          variant='default'
          leftSection={<RetryIcon size={14} aria-hidden />}
          {...gate(blocked, () => retry([key]))}
          aria-label={`Retry ${name}`}
        >
          Retry
        </Button>
      )}
      <IconButton
        label={cancel ? `Cancel ${name}` : `Remove ${name} from the list`}
        onClick={() => remove([key])}
      >
        <CloseIcon size={14} aria-hidden />
      </IconButton>
    </span>
  )
}

function Row({
  entry,
  now,
  blocked,
}: {
  entry: UploadEntry
  now: number
  blocked: string | null
}) {
  const line = statusLine(entry, now)
  const failed = entry.status === 'error' || entry.status === 'rejected'
  const showable = entry.status === 'success' && entry.itemId !== null
  return (
    <li
      className={classes.row}
      data-upload-row={entry.key}
      data-status={entry.status}
    >
      <Thumb entry={entry} />
      <div className={classes.main}>
        {showable ? (
          <span className={classes.nameLine}>
            <button
              type='button'
              className={`${classes.name} ${classes.link}`}
              onClick={() => showItem(entry)}
              title='Show it in the grid'
            >
              {entry.name}
            </button>
            {!inCollection(entry.itemId as number) && hasFilters() && (
              <button
                type='button'
                className={classes.link}
                onClick={() => showItem(entry)}
              >
                Clear filters to show
              </button>
            )}
          </span>
        ) : (
          <span className={classes.name} title={entry.name}>
            {entry.name}
          </span>
        )}
        {entry.status === 'uploading' && (
          <span
            className={classes.bar}
            style={{ '--progress': entry.progress } as React.CSSProperties}
          >
            <span />
          </span>
        )}
        {(entry.status === 'processing' || entry.status === 'waiting') && (
          <span className={classes.bar} data-indeterminate=''>
            <span />
          </span>
        )}
        {line !== null && (
          <span
            className={classes.meta}
            data-tone={failed ? 'error' : undefined}
          >
            {line}
          </span>
        )}
      </div>
      <RowActions entry={entry} blocked={blocked} />
    </li>
  )
}

/**
 * The rows in tray order. While a batch came from another page, a label
 * starts each run of rows from one batch, this page's included (failures
 * first can split a batch in two).
 */
function Rows({
  entries,
  now,
  blocked,
}: {
  entries: readonly UploadEntry[]
  now: number
  blocked: string | null
}) {
  const labelled = entries.some((entry) => entry.origin !== 'here')
  let previous: number | null = null
  return trayOrder(entries).map((entry) => {
    const label =
      !labelled || entry.batch === previous ? null : batchLabel(entry)
    previous = entry.batch
    return (
      <Fragment key={entry.key}>
        {label && <li className={classes.group}>{label}</li>}
        <Row entry={entry} now={now} blocked={blocked} />
      </Fragment>
    )
  })
}

// --- Header ----------------------------------------------------------------

function ParallelUploads({
  concurrency,
  max,
  serverLimit,
}: {
  concurrency: number
  max: number
  serverLimit: number | null
}) {
  const [opened, setOpened] = useState(false)
  useKeyLayer('upload-settings', () => setOpened(false), opened)
  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      position='top-end'
      withinPortal
      withInitialFocusPlaceholder={false}
      returnFocus
    >
      <Menu.Target>
        <Tooltip label='Upload settings' openDelay={400} withinPortal>
          <ActionIcon
            variant='subtle'
            color='gray'
            size='sm'
            aria-label='Upload settings'
          >
            <MoreIcon size={16} aria-hidden />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          Parallel uploads: {concurrency}
          {serverLimit !== null && (
            <span className={classes.menuNote}>
              The server allows up to {serverLimit} at once
            </span>
          )}
        </Menu.Label>
        {Array.from({ length: max }, (_, index) => index + 1).map((value) => (
          <Menu.Item
            key={value}
            aria-current={value === concurrency || undefined}
            rightSection={
              value === concurrency ? <CheckIcon size={14} aria-hidden /> : null
            }
            onClick={() => setConcurrency(value)}
          >
            {value} at a time
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  )
}

/** NotificationsHost.module.css lifts the toasts above the tray by this. */
const TRAY_OFFSET_VAR = '--mm-tray-h'

// The room the tray takes at the bottom of the viewport, on <html> (the
// toasts are portalled to <body>), while it shows.
function useTrayOffset(ref: RefObject<HTMLElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    const tray = ref.current
    if (!shown || !tray) return
    const root = document.documentElement
    const update = () => {
      const room = window.innerHeight - tray.getBoundingClientRect().top
      root.style.setProperty(TRAY_OFFSET_VAR, `${Math.max(0, room)}px`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(tray)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      root.style.removeProperty(TRAY_OFFSET_VAR)
    }
  }, [ref, shown])
}

export default function Tray() {
  const snapshot = useQueue()
  const { open, collapsed, focusRequest } = useStore(trayStore)
  const titleId = useId()
  const ref = useRef<HTMLElement>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const { entries } = snapshot
  const stats = computeUploadStats(entries)
  const heading = trayHeading(stats)
  const processing = stats.processing > 0
  const now = useNow(processing)
  const succeeded = allSucceeded(stats)
  const done = settled(stats)
  const allowed = useCan('upload')
  const blocked = allowed.ok ? null : allowed.reason
  // "Clear filters to show" follows the filters.
  useUrlState((state) => JSON.stringify(state))
  const shown = open && entries.length > 0
  useTrayOffset(ref, shown)

  // A closed tray isn't under the pointer or focus any more, even though
  // the removed button never said so.
  useEffect(() => {
    if (shown) return
    setHovered(false)
    setFocused(false)
  }, [shown])

  // Retry, Skip, cancel… remove the button pressed (its row changes or
  // moves): keep the keyboard in the tray, on the same row's next control,
  // else the row now at its place, else the tray itself.
  const lastFocus = useRef<{ key: string | null; index: number } | null>(null)
  useLayoutEffect(() => {
    const section = ref.current
    const memory = lastFocus.current
    const active = document.activeElement
    if (!section || !memory || (active && active !== document.body)) return
    const rows = [...section.querySelectorAll<HTMLElement>('[data-upload-row]')]
    const row =
      rows.find((element) => element.dataset.uploadRow === memory.key) ??
      rows[Math.min(memory.index, rows.length - 1)]
    const target =
      row?.querySelector<HTMLElement>('button:not([aria-disabled])') ?? section
    target.focus({ preventScroll: true })
  })

  useEffect(() => {
    if (focusRequest > 0) ref.current?.focus()
  }, [focusRequest])

  // Hides 4 s after everything succeeded, never under the pointer or focus.
  const holding = hovered || focused
  useEffect(() => {
    if (!open || !succeeded || holding) return
    const timer = setTimeout(hideTray, AUTO_HIDE_MS)
    return () => clearTimeout(timer)
  }, [open, succeeded, holding])

  if (!open || entries.length === 0) return null

  const progress = overallProgress(entries)
  const destinations = [...new Set(entries.map((entry) => entry.folder))]
  const sub = [
    `to ${destinations.map((folder) => `“${destinationName(folder)}”`).join(', ')}`,
    formatSize(stats.bytes),
    stats.waiting > 0 ? `${stats.waiting} waiting for the server` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const retryable = entries.some(
    (entry) => entry.status === 'error' && entry.retryable,
  )
  const note = trayNote(entries)
  const HeadingIcon =
    heading.tone === 'ok'
      ? DoneIcon
      : heading.tone === 'busy'
        ? UploadIcon
        : AlertIcon

  return (
    <section
      ref={ref}
      className={classes.tray}
      aria-label='Uploads'
      tabIndex={-1}
      data-mm-upload-tray=''
      data-tone={heading.tone}
      data-collapsed={collapsed || undefined}
      {...noSelectProps}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={(event) => {
        setFocused(true)
        const row = (event.target as Element).closest<HTMLElement>(
          '[data-upload-row]',
        )
        const rows = [
          ...event.currentTarget.querySelectorAll('[data-upload-row]'),
        ]
        lastFocus.current = {
          key: row?.dataset.uploadRow ?? null,
          index: row ? rows.indexOf(row) : 0,
        }
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null
        if (!event.currentTarget.contains(next)) {
          // The user moved focus away: don't pull it back. (A pressed
          // button that is removed loses focus without leaving the page.)
          // The re-render waits until then: its layout effect would pull
          // focus back from the body (Tab past the page's last control).
          const left = event.target
          queueMicrotask(() => {
            if (left.isConnected) lastFocus.current = null
            setFocused(false)
          })
        }
      }}
    >
      <header className={classes.header}>
        <span className={classes.status} aria-hidden>
          <HeadingIcon size={18} />
        </span>
        <div className={classes.heading}>
          <span className={classes.title} id={titleId}>
            {heading.title}
            {stats.duplicate > 0 && heading.tone !== 'ask' && (
              <span className={classes.badge}>
                {stats.duplicate} waiting for you
              </span>
            )}
          </span>
          <span className={classes.sub}>{sub}</span>
        </div>
        {retryable && (
          <Button
            size='compact-xs'
            variant='default'
            {...gate(blocked, retryAllFailed)}
          >
            Retry all failed
          </Button>
        )}
        <ParallelUploads
          concurrency={snapshot.concurrency}
          max={snapshot.maxConcurrency}
          serverLimit={snapshot.serverLimit}
        />
        <IconButton
          label={collapsed ? 'Expand uploads' : 'Collapse uploads'}
          onClick={() => setTrayCollapsed(!collapsed)}
        >
          {collapsed ? (
            <ChevronUpIcon size={16} aria-hidden />
          ) : (
            <ChevronDownIcon size={16} aria-hidden />
          )}
        </IconButton>
        {done && stats.duplicate === 0 && (
          <IconButton
            label='Close uploads'
            onClick={() => {
              // The tray goes: the keyboard goes back to the grid.
              lastFocus.current = null
              document
                .querySelector<HTMLElement>(
                  '[data-mm-tile][tabindex="0"], [data-mm-grid-scroll]',
                )
                ?.focus({ preventScroll: true })
              closeTray()
            }}
          >
            <CloseIcon size={16} aria-hidden />
          </IconButton>
        )}
      </header>
      {progress < 1 && (
        <span
          className={classes.total}
          style={{ '--progress': progress } as React.CSSProperties}
        >
          <span />
        </span>
      )}
      {!collapsed && note && (
        <p className={classes.note} data-tone={note.tone}>
          {note.tone === 'ok' ? (
            <CloudDoneIcon size={14} className={classes.noteIcon} aria-hidden />
          ) : (
            <InfoIcon size={14} className={classes.noteIcon} aria-hidden />
          )}
          <span>{note.text}</span>
        </p>
      )}
      {!collapsed && stats.duplicate >= 2 && (
        <div className={classes.applyAll}>
          <span>Apply to all remaining duplicates:</span>
          <Button
            size='compact-xs'
            {...gate(blocked, () => decideAll('upload'))}
          >
            Upload anyway
          </Button>
          <Button
            size='compact-xs'
            variant='default'
            onClick={() => decideAll('skip')}
          >
            Skip
          </Button>
        </div>
      )}
      {!collapsed && (
        <ul className={classes.list} aria-labelledby={titleId}>
          <Rows entries={entries} now={now} blocked={blocked} />
        </ul>
      )}
    </section>
  )
}
