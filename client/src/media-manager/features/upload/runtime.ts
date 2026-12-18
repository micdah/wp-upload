// The upload runtime (a lazy chunk): the one UploadQueue and what the app
// does around it.
//
// - Files in: each gets its kind, a rejection from bootstrap's limits or
//   none, an object-URL preview and its box (≤ 200 ms), then a pending tile
//   at the top of the grid and its tile upload state. Folder counts and
//   totals count only WordPress's items; the totals add the pending tiles
//   as "N uploading" (core/uploads/pending.ts).
// - Every queue change is diffed: tile states follow the statuses; a skip,
//   a rejection or a removal drops the tile; a success seeds the item,
//   refetches the collection and folder counts (the real tile lands in its
//   sorted place), then drops the pending tile and flashes the real one.
// - A logout cancels the queue, the server jobs of the uploads this page
//   started while the session still allows it (not those of other pages),
//   and clears the tray and pending tiles.
// - reconnect() adopts the server's upload jobs this page didn't start (a
//   reload, another tab or device); index.tsx calls it when the rev poll's
//   `uploads` changes. While files are only in this browser, leaving the
//   page asks first (ADR 0006).

import type { QueryClient } from '@tanstack/react-query'
import { createStore } from 'zustand/vanilla'
import type { SiteUploadConfig } from '../../../../../shared/library-api'
import { centerApi } from '../../core/collection/centerApi'
import { notifyCommandsChanged } from '../../core/commands/registry'
import { jobPollMsOf } from '../../core/data/client'
import { cachedFolderTree } from '../../core/data/folders'
import { invalidateFor } from '../../core/data/invalidate'
import { seedItems } from '../../core/data/items'
import { coreStore, onSessionReset } from '../../core/state'
import { beforeLogout } from '../../core/state/sessionReset'
import { announce } from '../../core/ui/announce'
import {
  addPendingRows,
  type PendingRow,
  removePendingRows,
  resizePendingRow,
} from '../../core/uploads/pending'
import {
  setTileUploadState,
  type TileUploadState,
} from '../../core/uploads/tileState'
import {
  checkDuplicate,
  dismissUploadJob,
  fetchUploadJobs,
  listUploadJobs,
  startUpload,
} from '../../core/uploads/transport'
import { urlStore } from '../../core/url/useUrlState'
import {
  cardBox,
  destinationOf,
  FALLBACK_IMAGE_BOX,
  kindOf,
  rejectionForResponse,
  rejectionOf,
} from './files'
import { type Box, PROBE_WAIT_MS, probeImage, within } from './probe'
import {
  computeUploadStats,
  hasTile,
  JOB_POLL_INTERVAL_MS,
  sendingCount,
  type UploadEntry,
} from './queue/model'
import { type DuplicateDecision, UploadQueue } from './queue/queue'

/** The app's QueryClient, while UploadLayer is mounted (bindQueryClient). */
let queryClient: QueryClient | null = null
let trayRows = 0

function siteUpload(): SiteUploadConfig | null {
  return coreStore.getState().bootstrap?.site?.upload ?? null
}

function localStorageOrNull(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export const queue = new UploadQueue({
  transport: {
    start: (file, options) => startUpload(file, options),
    jobs: (ids, signal) => fetchUploadJobs(ids, signal),
    dismiss: (jobId) => dismissUploadJob(jobId),
    check: (name, signal) => checkDuplicate(name, signal),
  },
  storage: localStorageOrNull(),
  pollMs: () => jobPollMsOf(queryClient) ?? JOB_POLL_INTERVAL_MS,
  rejectionFor: (error, entry) =>
    entry.file ? rejectionForResponse(error, entry.file, siteUpload()) : null,
})

// --- The tray's own state ------------------------------------------------

export interface TrayState {
  /** Showing (it hides 4 s after everything succeeded, or when closed). */
  open: boolean
  collapsed: boolean
  /** Bumped by "Show uploads": the tray takes focus. */
  focusRequest: number
}

export const trayStore = createStore<TrayState>(() => ({
  open: false,
  collapsed: false,
  focusRequest: 0,
}))

/** `collapsed`: uploads from another tab or device shouldn't cover the grid. */
function openTray(collapsed: boolean): void {
  const state = trayStore.getState()
  if (state.open) return
  // Phones have little room: the tray starts collapsed there.
  trayStore.setState({
    open: true,
    collapsed: collapsed || coreStore.getState().viewport === 'phone',
  })
}

/** "Show uploads": opens and expands the tray, and moves focus into it. */
export function showTray(): void {
  if (queue.getSnapshot().entries.length === 0) return
  trayStore.setState((state) => ({
    open: true,
    collapsed: false,
    focusRequest: state.focusRequest + 1,
  }))
}

/** Hides the tray; finished rows leave it, failures stay (close clears them). */
export function hideTray(): void {
  queue.clearFinished()
  trayStore.setState({ open: false })
}

/** The close button: clears what is done or failed and hides. */
export function closeTray(): void {
  queue.clearSettled()
  if (queue.getSnapshot().entries.length === 0) {
    trayStore.setState({ open: false })
  }
}

export function setTrayCollapsed(collapsed: boolean): void {
  trayStore.setState({ collapsed })
}

// --- Folder names --------------------------------------------------------

export function filebirdActive(): boolean {
  return Boolean(coreStore.getState().bootstrap?.site?.filebird?.active)
}

/** The name the overlay and the tray give a destination. */
export function destinationName(folder: number | 'all'): string {
  // Without FileBird there are no folders: everything is in All files.
  if (folder === 'all' || !filebirdActive()) return 'All files'
  if (folder === 0) return 'Uncategorized'
  const tree = queryClient ? cachedFolderTree(queryClient) : undefined
  return tree?.folders.find((entry) => entry.id === folder)?.name ?? 'Folder'
}

// --- Adding files --------------------------------------------------------

const boxes = new WeakMap<File, Box>()
/** Bumped by a logout, so files still being read are dropped. */
let sessionEpoch = 0
const keyOf = new WeakMap<File, string>()

async function boxOf(
  kind: UploadEntry['kind'],
  previewUrl: string | null,
  late: (box: Box) => void,
): Promise<Box> {
  if (!previewUrl) return cardBox(kind)
  const probe = probeImage(previewUrl)
  const quick = await within(probe, PROBE_WAIT_MS)
  if (quick) return quick
  // Too slow for the first layout: take its size when it comes.
  void probe.then((box) => {
    if (box) late(box)
  })
  return FALLBACK_IMAGE_BOX
}

/** Adds dropped or picked files as one batch, to the destination of now (#38). */
export async function addFiles(files: readonly File[]): Promise<string[]> {
  if (files.length === 0) return []
  const config = siteUpload()
  const folder = destinationOf(urlStore().get().folder, filebirdActive())
  const session = sessionEpoch
  const lateBoxes = new Map<File, Box>()
  const prepared = await Promise.all(
    files.map(async (file) => {
      const kind = kindOf(file, config)
      const rejection = rejectionOf(file, config)
      const previewUrl =
        !rejection && (kind === 'image' || kind === 'svg')
          ? URL.createObjectURL(file)
          : null
      const box = rejection
        ? cardBox(kind)
        : await boxOf(kind, previewUrl, (late) => {
            lateBoxes.set(file, late)
            const key = keyOf.get(file)
            if (key) resizePendingRow(key, late.width, late.height)
          })
      boxes.set(file, box)
      // Only a measured size goes to the server, for other tabs' tiles.
      const measured = previewUrl !== null && box !== FALLBACK_IMAGE_BOX
      return {
        file,
        kind,
        folder,
        rejection,
        previewUrl,
        width: measured ? box.width : null,
        height: measured ? box.height : null,
      }
    }),
  )
  if (session !== sessionEpoch) {
    // Logged out while the pictures were read: these files are dropped.
    for (const upload of prepared) {
      if (upload.previewUrl) URL.revokeObjectURL(upload.previewUrl)
    }
    return []
  }
  const keys = queue.add(prepared)
  prepared.forEach((upload, index) => {
    const key = keys[index]
    if (key === undefined) return
    keyOf.set(upload.file, key)
    const late = lateBoxes.get(upload.file)
    if (late) resizePendingRow(key, late.width, late.height)
  })
  const rejected = prepared.filter((upload) => upload.rejection).length
  announceStart(prepared.length, rejected, folder)
  return keys
}

function fileCount(count: number): string {
  return `${count} ${count === 1 ? 'file' : 'files'}`
}

function announceStart(count: number, rejected: number, folder: number): void {
  const sent = count - rejected
  const parts: string[] = []
  if (sent > 0) {
    parts.push(`Uploading ${fileCount(sent)} to “${destinationName(folder)}”.`)
  }
  if (rejected > 0) {
    parts.push(`${fileCount(rejected)} can’t be uploaded.`)
  }
  announce(parts.join(' '))
}

// --- Keeping the app in step with the queue ------------------------------

let previous = new Map<string, UploadEntry>()
/** Batches whose duplicate prompt was announced. */
const announcedPrompts = new Set<number>()
/** Something was still being sent, processed or asked at the last sync. */
let unsettled = false
/** Successes still landing (their preview is in use until then). */
const landing = new Set<string>()
const revokeAfterLanding = new Map<string, string>()

function tileStateOf(entry: UploadEntry): TileUploadState {
  switch (entry.status) {
    case 'uploading':
      return {
        phase: 'uploading',
        progress: entry.progress,
        error: null,
        previewUrl: entry.previewUrl,
      }
    case 'waiting':
    case 'processing':
    case 'success':
      return {
        phase: 'processing',
        progress: null,
        error: null,
        previewUrl: entry.previewUrl,
      }
    case 'error':
      return {
        phase: 'error',
        progress: null,
        error: entry.error?.message ?? null,
        previewUrl: entry.previewUrl,
        retryable: entry.retryable,
      }
    default:
      return {
        phase: 'queued',
        progress: 0,
        error: null,
        previewUrl: entry.previewUrl,
      }
  }
}

function sameTileState(a: TileUploadState, b: TileUploadState): boolean {
  return (
    a.phase === b.phase &&
    a.progress === b.progress &&
    a.error === b.error &&
    a.previewUrl === b.previewUrl &&
    a.retryable === b.retryable
  )
}

function boxOfEntry(entry: UploadEntry): Box {
  const box = entry.file ? boxes.get(entry.file) : undefined
  if (box) return box
  if (entry.width !== null && entry.height !== null) {
    return { width: entry.width, height: entry.height }
  }
  return entry.kind === 'image' || entry.kind === 'svg'
    ? FALLBACK_IMAGE_BOX
    : cardBox(entry.kind)
}

function rowOf(entry: UploadEntry): PendingRow {
  const box = boxOfEntry(entry)
  return {
    key: entry.key,
    width: box.width,
    height: box.height,
    kind: entry.kind,
    folder: entry.folder,
    name: entry.name,
  }
}

/** Drops an entry's tile: its pending row and its state. */
function dropTile(entry: UploadEntry): void {
  removePendingRows([entry.key])
  setTileUploadState(entry.key, null)
}

function revokePreview(entry: UploadEntry): void {
  if (!entry.previewUrl) return
  if (landing.has(entry.key)) {
    revokeAfterLanding.set(entry.key, entry.previewUrl)
  } else {
    URL.revokeObjectURL(entry.previewUrl)
  }
}

/** Successes whose refetch is under way; finished together by the latest one. */
const toFinish: UploadEntry[] = []
let refetchGeneration = 0
let refetchScheduled = false

/**
 * WordPress has the item: seed it and show the pending look on its real
 * tile. One refetch (the collection, facets and folder counts) serves every
 * success of a tick; a newer one cancels an older one, so only the latest
 * finishes them: drop the pending tiles and flash the real ones.
 */
function land(entry: UploadEntry): void {
  const client = queryClient
  const id = entry.itemId
  const item = entry.result?.item
  landing.add(entry.key)
  if (client && item) seedItems(client, 'tile', [item])
  if (id !== null) setTileUploadState(id, tileStateOf(entry))
  toFinish.push(entry)
  if (refetchScheduled) return
  refetchScheduled = true
  queueMicrotask(refetchLanded)
}

function refetchLanded(): void {
  refetchScheduled = false
  const generation = ++refetchGeneration
  const client = queryClient
  const ids = toFinish.flatMap((entry) =>
    entry.itemId === null ? [] : [entry.itemId],
  )
  const refetched = client
    ? invalidateFor(client, { kind: 'upload', ids })
    : Promise.resolve()
  void refetched
    .catch(() => {
      // The next rev poll brings them; the pending tiles go anyway.
    })
    .then(() => {
      if (generation !== refetchGeneration) return
      finish(toFinish.splice(0))
    })
}

function finish(entries: readonly UploadEntry[]): void {
  const ids: number[] = []
  for (const entry of entries) {
    landing.delete(entry.key)
    setTileUploadState(entry.key, null)
    if (entry.itemId !== null) {
      setTileUploadState(entry.itemId, null)
      ids.push(entry.itemId)
    }
    const url = revokeAfterLanding.get(entry.key)
    if (url) {
      revokeAfterLanding.delete(entry.key)
      URL.revokeObjectURL(url)
    }
  }
  removePendingRows(entries.map((entry) => entry.key))
  if (ids.length > 0) centerApi.flashItems(ids)
}

function changed(before: UploadEntry, after: UploadEntry): void {
  if (before.status !== after.status) {
    switch (after.status) {
      case 'success':
        land(after)
        return
      case 'skipped':
      case 'rejected':
        dropTile(after)
        if (after.status === 'rejected') {
          announce(`${after.name} can’t be uploaded: ${after.error?.message}`)
        }
        return
      case 'error':
        announce(`${after.name} failed: ${after.error?.message}`)
        break
      case 'duplicate':
        if (!announcedPrompts.has(after.batch)) {
          announcedPrompts.add(after.batch)
          announce(
            `${after.name} may already be in the library. Choose in the upload tray`,
          )
        }
        break
    }
  }
  if (hasTile(after.status)) {
    const next = tileStateOf(after)
    if (!sameTileState(tileStateOf(before), next)) {
      setTileUploadState(after.key, next)
    }
  }
}

/**
 * Speaks the outcome once nothing is left to send, process or answer: the
 * tray's "Done" isn't a live region. Failures were spoken one by one.
 */
function announceSettled(entries: readonly UploadEntry[]): void {
  const stats = computeUploadStats(entries)
  const wasUnsettled = unsettled
  // A likely duplicate waiting for its answer isn't settled either.
  unsettled =
    stats.checking +
      stats.queued +
      stats.uploading +
      stats.waiting +
      stats.processing +
      stats.duplicate >
    0
  if (!wasUnsettled || unsettled || stats.uploaded === 0) return
  const failed = stats.failed + stats.rejected
  // After a failure spoken in the same moment, not instead of it.
  announce(
    failed > 0
      ? `${fileCount(stats.uploaded)} uploaded, ${failed} failed`
      : `Upload done: ${fileCount(stats.uploaded)} uploaded`,
    { append: true },
  )
}

function sync(): void {
  const { entries } = queue.getSnapshot()
  const current = new Map<string, UploadEntry>()
  const added: UploadEntry[] = []
  for (const entry of entries) {
    current.set(entry.key, entry)
    const before = previous.get(entry.key)
    if (!before) {
      added.push(entry)
    } else if (before !== entry) {
      changed(before, entry)
    }
  }
  for (const [key, entry] of previous) {
    if (current.has(key)) continue
    if (hasTile(entry.status)) dropTile(entry)
    revokePreview(entry)
  }
  previous = current
  const tiles = added.filter((entry) => hasTile(entry.status))
  if (tiles.length > 0) {
    for (const entry of tiles) {
      setTileUploadState(entry.key, tileStateOf(entry))
    }
    addPendingRows(tiles.map(rowOf))
  }
  if (added.length > 0) {
    openTray(added.every((entry) => entry.origin === 'elsewhere'))
  }
  announceSettled(entries)
  warnBeforeLeaving(sendingCount(entries) > 0)
  if (entries.length !== trayRows) {
    trayRows = entries.length
    notifyCommandsChanged()
  }
}

// --- Leaving the page ------------------------------------------------------

let warning = false

function onBeforeUnload(event: BeforeUnloadEvent): void {
  event.preventDefault()
  // Older browsers ask only when returnValue is set.
  event.returnValue = ''
}

/** Asks before leaving while files are only in this browser. */
function warnBeforeLeaving(sending: boolean): void {
  if (sending === warning) return
  warning = sending
  if (sending) window.addEventListener('beforeunload', onBeforeUnload)
  else window.removeEventListener('beforeunload', onBeforeUnload)
}

// --- Reconnecting --------------------------------------------------------

let reconnecting: Promise<boolean> | null = null
let reconnectAgain: Promise<boolean> | null = null

/**
 * Adopts the server's upload jobs this page doesn't have yet, as `origin`;
 * false when the list couldn't be read. A call while one is under way runs
 * once more after it (so no change is missed) and answers with that run.
 */
export function reconnect(origin: 'before' | 'elsewhere'): Promise<boolean> {
  if (reconnecting) {
    reconnectAgain ??= reconnecting.then(() => {
      reconnectAgain = null
      return reconnect(origin)
    })
    return reconnectAgain
  }
  const session = sessionEpoch
  reconnecting = listUploadJobs()
    .then(({ jobs }) => {
      if (session === sessionEpoch) queue.adopt(jobs, origin)
      return true
    })
    .catch(() => false)
    .finally(() => {
      reconnecting = null
    })
  return reconnecting
}

/** The tray's rows (the palette's Show uploads needs one). */
export function trayRowCount(): number {
  return trayRows
}

queue.subscribe(sync)

// The server's limit for the parallel-uploads setting (bootstrap re-runs).
queue.setServerLimit(siteUpload()?.concurrency ?? null)
coreStore.subscribe((state, prior) => {
  if (state.bootstrap !== prior.bootstrap) {
    queue.setServerLimit(state.bootstrap?.site?.upload?.concurrency ?? null)
  }
})

/** Follows the QueryClient UploadLayer binds. */
export function bindQueryClient(client: QueryClient | null): void {
  queryClient = client
}

/** A logout: cancels the queue, clears the tray and the pending tiles. */
export function resetUploads(): void {
  sessionEpoch += 1
  const keys = [...previous.keys()]
  queue.reset()
  removePendingRows(keys)
  announcedPrompts.clear()
  unsettled = false
  warnBeforeLeaving(false)
  trayStore.setState({ open: false, collapsed: false })
}

onSessionReset(resetUploads)
// After the logout request, a job cancel would only get a 401.
beforeLogout(() => queue.cancelAll())

// --- Actions for the tray and the commands -------------------------------

export function retry(keys: readonly string[]): void {
  queue.retry(keys)
}

export function retryAllFailed(): void {
  queue.retryAllFailed()
}

/** A row's close button: gone here and, for its server job, everywhere. */
export function remove(keys: readonly string[]): void {
  queue.remove(keys, { forget: true })
}

export function decide(key: string, decision: DuplicateDecision): void {
  queue.decide(key, decision)
}

export function decideAll(decision: DuplicateDecision): void {
  queue.decideAll(decision)
}

export function setConcurrency(value: number): void {
  queue.setConcurrency(value)
}

/** Whether `upload.retry { key }` can act on this key now. */
export function canRetry(key: string): boolean {
  const entry = queue.get(key)
  return entry?.status === 'error' && entry.retryable
}
