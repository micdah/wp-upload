// Delete, restore, empty and download as the user sees them: each checks
// permission first and says why when it can't run, splits an Author's mixed
// selection, calls the data layer (core/data/trash.ts), and ends in the
// toast, Undo, focus and announcement.
// Commands, the Delete menu, the Trash bar and the inspector all go through
// here. A lazy chunk: the initial chunk only has the commands' wrappers.

import type { QueryClient } from '@tanstack/react-query'
import { LIMITS } from '../../../../../shared/library-api'
import { centerApi } from '../../core/collection/centerApi'
import {
  currentItemTargets,
  getCurrentCollection,
} from '../../core/collection/hooks'
import { libraryApi } from '../../core/data/api'
import type { BulkProgress } from '../../core/data/bulk'
import { emptyTrash } from '../../core/data/bulk'
import { cachedItem, itemQueryOptions } from '../../core/data/items'
import {
  deleteItemsPermanently,
  type RemovalOutcome,
  restoreItems,
  trashItems,
  trashSummaryQueryOptions,
} from '../../core/data/trash'
import { can, type PermAction } from '../../core/perms'
import { coreStore } from '../../core/state'
import { announce, plural } from '../../core/ui/announce'
import { toast } from '../../core/ui/toast'
import { urlStore } from '../../core/url/useUrlState'
import { confirmMoveToTrash, confirmPermanentDelete } from './confirm'
import { startDownload } from './download'
import {
  deleteModeFor,
  deleteRefusal,
  formatBytes,
  hiddenText,
  itemsLabel,
  quoted,
  skippedText,
  successorAfterRemoval,
} from './model'
import { trashQueryClient } from './runtime'

export const MESSAGES = {
  deleteWhat: 'Select media to delete first',
  restoreWhat: 'Select items to restore first',
  downloadWhat: 'Select media to download first',
  notYours: 'You can only delete your own media',
  emptyAlready: 'The Trash is already empty',
} as const

type Item = NonNullable<ReturnType<typeof cachedItem>>

function site() {
  return coreStore.getState().bootstrap?.site ?? null
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Says why an action can't run now (offline, plugin, rights); false then. */
function guard(action: PermAction): boolean {
  const verdict = can(action)
  if (verdict.ok) return true
  toast({ message: `${verdict.reason}.`, tone: 'warning' })
  return false
}

/**
 * Splits ids into those `action` may touch and the count it may not (an
 * Author's view of others' media). Items not in the cache go to the server,
 * which refuses them per item.
 */
function permitted(
  queryClient: QueryClient,
  ids: readonly number[],
  action: PermAction,
): { allowed: number[]; skipped: number } {
  const allowed: number[] = []
  let skipped = 0
  for (const id of ids) {
    const item = cachedItem(queryClient, id)
    if (item && !can(action, item).ok) {
      skipped += 1
    } else {
      allowed.push(id)
    }
  }
  return { allowed, skipped }
}

/** Selected ids the current view doesn't show (bulk actions include them). */
function hiddenCount(ids: readonly number[]): number {
  if (urlStore().get().item !== null) return 0
  const shown = new Set(getCurrentCollection()?.ids ?? [])
  return ids.filter((id) => !shown.has(id)).length
}

function titleOf(queryClient: QueryClient, ids: readonly number[]) {
  const id = ids.length === 1 ? ids[0] : undefined
  if (id === undefined) return null
  const item = cachedItem(queryClient, id)
  return item ? item.title || item.filename : null
}

/** The refusals' tail: others' media skipped, or items that failed. */
function failedText(outcome: RemovalOutcome, skipped: number): string {
  const forbidden = outcome.failed.filter(
    (failure) => failure.error.code === 'wpu_forbidden',
  ).length
  const other = outcome.failed.length - forbidden
  return (
    skippedText(skipped + forbidden) +
    (other > 0 ? ` · ${plural(other, 'item')} couldn’t be changed` : '')
  )
}

// ---- Focus and selection after a removal --------------------------

/**
 * Where keyboard focus is now counts as the centre's (or nowhere): the
 * grids, the bars over them, and the Delete menu (its button goes away with
 * the selection).
 */
function keyboardInCenter(): boolean {
  const active = document.activeElement
  return (
    active === null ||
    active === document.body ||
    Boolean(
      active.closest(
        '[data-mm-grid-scroll], [data-mm-trash-grid], [data-mm-selection-bar], [data-mm-trash-bar], [data-mm-delete-menu]',
      ),
    )
  )
}

/**
 * The removed items leave the selection; in grid mode (and the Trash) the
 * selection clears, unless the items were outside it (the item menu on an
 * unselected tile, ADR 0015), and focus moves to the item that took the
 * first removed one's place. Detail steps on by itself once the cache says the item is
 * gone. Returns what puts it back when nothing was removed.
 */
function settleAfterRemoval(ids: readonly number[]): () => void {
  const core = coreStore.getState()
  const before = { selection: [...core.selection], focus: core.focus }
  const restore = () => {
    const state = coreStore.getState()
    state.setSelection(before.selection)
    state.setFocus(before.focus)
  }
  const removed = new Set(ids)
  if (urlStore().get().item !== null) {
    core.pruneSelection(ids)
    return restore
  }
  const order = getCurrentCollection()?.ids ?? []
  const shown = order.some((id) => removed.has(id))
  const next = successorAfterRemoval(order, removed)
  const moveKeyboard = keyboardInCenter()
  if (ids.some((id) => core.selection.has(id))) {
    core.setSelection([])
  }
  if (shown) {
    core.setFocus(next)
    if (next !== null) {
      // After React has rendered the removal; also when the button that had
      // focus went with it.
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (moveKeyboard || active === null || active === document.body) {
          centerApi.focusTile(next)
        }
      })
    }
  }
  return restore
}

// ---- Progress (bulk operations run in chunks) ------------------------------------------

let progressSequence = 0

/**
 * A toast that follows a run of more than one request (`shown`); the result
 * replaces it (same id). Only the first one is announced.
 */
function progressToast(verb: string, shown: boolean) {
  progressSequence += 1
  const id = `mm-trash-progress-${progressSequence}`
  let announced = false
  const update = (progress: BulkProgress) => {
    if (!shown) return
    toast({
      id,
      message: `${verb}… ${progress.done.toLocaleString('en')} / ${progress.total.toLocaleString('en')}`,
      announcement: announced ? '' : `${verb}…`,
      autoClose: false,
    })
    announced = true
  }
  return { id: shown ? id : undefined, update }
}

// ---- Delete --------------------------------------------------------------------------

export interface DeleteArgs {
  permanent?: boolean
  ids?: number[]
}

/**
 * `items.delete`: `Delete` moves to the Trash after a small confirm,
 * `Shift+Delete` (`permanent`) deletes after the rich one; also the buttons
 * and the More menu.
 */
export async function deleteTargets(args: DeleteArgs = {}): Promise<void> {
  const ids = args.ids ? [...args.ids] : currentItemTargets()
  if (ids.length === 0) {
    announce(MESSAGES.deleteWhat)
    return
  }
  const queryClient = await trashQueryClient()
  const items = ids.map((id) => cachedItem(queryClient, id))
  const mode = deleteModeFor({
    folder: urlStore().get().folder,
    permanent: args.permanent ?? false,
    trashEnabled: Boolean(site()?.trash.enabled),
    allTrashed: items.every((item) => Boolean(item?.trash)),
  })
  // Before bootstrap there is no Trash setting yet: guard() says so.
  const refusal = site() === null ? null : deleteRefusal(mode)
  if (refusal !== null) {
    // Offline or without the rights, Shift+Delete can't run either.
    if (guard('delete')) toast({ message: refusal, tone: 'warning' })
    return
  }
  const action = mode === 'trash' ? 'trash' : 'delete'
  if (!guard(action)) return
  const { allowed, skipped } = permitted(queryClient, ids, action)
  if (allowed.length === 0) {
    toast({ message: MESSAGES.notYours, tone: 'warning' })
    return
  }
  const hidden = args.ids ? 0 : hiddenCount(allowed)
  if (mode === 'trash') {
    await moveToTrash(queryClient, allowed, skipped, hidden)
  } else {
    await deleteForGood(
      queryClient,
      allowed,
      skipped,
      hidden,
      mode === 'delete-trashed',
    )
  }
}

async function moveToTrash(
  queryClient: QueryClient,
  ids: number[],
  skipped: number,
  hidden: number,
): Promise<void> {
  const title = titleOf(queryClient, ids)
  const days = site()?.trash.days ?? 0
  const confirmed = await confirmMoveToTrash({
    count: ids.length,
    title,
    days,
    hidden,
    skipped,
  })
  if (!confirmed) return
  const restoreView = settleAfterRemoval(ids)
  const progress = progressToast(
    'Moving to Trash',
    ids.length > LIMITS.deleteIds,
  )
  const outcome = await trashItems(queryClient, ids, days, {
    onProgress: progress.update,
  })
  const done = outcome.done
  if (done.length === 0) {
    restoreView()
    toast({
      id: progress.id,
      message:
        outcome.error === null
          ? `Nothing was moved to the Trash${failedText(outcome, skipped)}`
          : `Couldn’t move to the Trash: ${errorText(outcome.error)}`,
      tone: 'error',
    })
    return
  }
  const what = itemsLabel(
    done.length,
    done.length === ids.length ? title : null,
  )
  toast({
    id: progress.id,
    message: `Moved ${what} to Trash${hiddenText(hidden)}${failedText(outcome, skipped)}`,
    tone: outcome.error === null ? 'info' : 'warning',
    undo: {
      run: () => undoTrash(queryClient, done),
      done: `Restored ${what}`,
      targets: { items: done },
    },
  })
  if (outcome.error !== null) {
    toast({
      message: `Couldn’t move the rest: ${errorText(outcome.error)}`,
      tone: 'error',
    })
  }
}

/** Undo of Move to Trash: restore, and select them again in place. */
async function undoTrash(
  queryClient: QueryClient,
  ids: readonly number[],
): Promise<void> {
  const verdict = can('restore')
  if (!verdict.ok) throw new Error(verdict.reason)
  const view = urlStore().get()
  const outcome = await restoreItems(queryClient, ids)
  if (outcome.done.length === 0) {
    throw outcome.error ?? new Error('Nothing could be restored')
  }
  const now = urlStore().get()
  if (now.item === null && now.folder === view.folder) {
    const core = coreStore.getState()
    core.setSelection(outcome.done)
    core.setFocus(outcome.done[0] ?? null)
  }
}

async function deleteForGood(
  queryClient: QueryClient,
  ids: number[],
  skipped: number,
  hidden: number,
  fromTrash: boolean,
): Promise<void> {
  const title = titleOf(queryClient, ids)
  const confirmed = await confirmPermanentDelete({
    ids,
    title,
    fromTrash,
    hidden,
    skipped,
  })
  if (!confirmed) return
  const restoreView = settleAfterRemoval(ids)
  const progress = progressToast('Deleting', ids.length > LIMITS.deleteIds)
  const outcome = await deleteItemsPermanently(queryClient, ids, {
    fromTrash,
    onProgress: progress.update,
  })
  const done = outcome.done
  if (done.length === 0) {
    restoreView()
    toast({
      id: progress.id,
      message:
        outcome.error === null
          ? `Nothing was deleted${failedText(outcome, skipped)}`
          : `Couldn’t delete: ${errorText(outcome.error)}`,
      tone: 'error',
    })
    return
  }
  const what = itemsLabel(
    done.length,
    done.length === ids.length ? title : null,
  )
  toast({
    id: progress.id,
    message: `Deleted ${what} permanently${failedText(outcome, skipped)}`,
    tone: outcome.failed.length > 0 ? 'warning' : 'info',
  })
  if (outcome.error !== null) {
    toast({
      message: `Couldn’t delete the rest: ${errorText(outcome.error)}`,
      tone: 'error',
    })
  }
}

// ---- The Trash ---------------------------------------------------------------------------

/**
 * `trash.open` ("Go to Trash"): the Trash replaces the view, like changing
 * folder (no new history entry).
 */
export function openTrash(): void {
  urlStore().navigate({ folder: 'trash', item: null })
  announce('Trash')
}

/** `trash.restore`: the targets (or `ids`) go back to their folders. */
export async function restoreTargets(only?: readonly number[]): Promise<void> {
  const ids = only ? [...only] : currentItemTargets()
  if (ids.length === 0) {
    announce(MESSAGES.restoreWhat)
    return
  }
  if (!guard('restore')) return
  const queryClient = await trashQueryClient()
  const { allowed, skipped } = permitted(queryClient, ids, 'restore')
  if (allowed.length === 0) {
    toast({ message: 'You can only restore your own media', tone: 'warning' })
    return
  }
  const title = titleOf(queryClient, allowed)
  const restoreView = settleAfterRemoval(allowed)
  const progress = progressToast('Restoring', allowed.length > LIMITS.deleteIds)
  const outcome = await restoreItems(queryClient, allowed, {
    onProgress: progress.update,
  })
  const done = outcome.done
  if (done.length === 0) {
    restoreView()
    toast({
      id: progress.id,
      message:
        outcome.error === null
          ? `Nothing was restored${failedText(outcome, skipped)}`
          : `Couldn’t restore: ${errorText(outcome.error)}`,
      tone: 'error',
    })
    return
  }
  const what = itemsLabel(
    done.length,
    done.length === allowed.length ? title : null,
  )
  toast({
    id: progress.id,
    message: `Restored ${what}${failedText(outcome, skipped)}`,
    tone: outcome.error === null ? 'success' : 'warning',
  })
  if (outcome.error !== null) {
    toast({
      message: `Couldn’t restore the rest: ${errorText(outcome.error)}`,
      tone: 'error',
    })
  }
}

/** `trash.empty`: the confirm, then the time-budgeted steps with progress. */
export async function emptyTrashNow(): Promise<void> {
  if (!guard('empty-trash')) return
  const queryClient = await trashQueryClient()
  let count: number
  try {
    const options = trashSummaryQueryOptions()
    // Refetches once a delete or restore has invalidated it.
    const summary = await queryClient.fetchQuery(options)
    count = summary.count
  } catch (error) {
    toast({
      message: `Couldn’t read the Trash: ${errorText(error)}`,
      tone: 'error',
    })
    return
  }
  if (count === 0) {
    toast({ message: MESSAGES.emptyAlready })
    return
  }
  const inTrash = urlStore().get().folder === 'trash'
  const ids = inTrash ? [...(getCurrentCollection()?.ids ?? [])] : []
  const confirmed = await confirmPermanentDelete({
    ids,
    count,
    title: null,
    fromTrash: true,
    emptying: true,
    hidden: 0,
    skipped: 0,
  })
  if (!confirmed) return
  if (inTrash) coreStore.getState().clearAll()
  const progress = progressToast('Emptying the Trash', true)
  const outcome = await emptyTrash(queryClient, {
    onProgress: progress.update,
  })
  const left =
    outcome.skipped > 0
      ? ` · ${plural(outcome.skipped, 'item')} left: you can only delete your own media`
      : ''
  if (outcome.error !== null) {
    toast({
      id: progress.id,
      message: `Couldn’t empty the Trash: ${errorText(outcome.error)}${
        outcome.deleted > 0
          ? ` (${plural(outcome.deleted, 'item')} deleted)`
          : ''
      }`,
      tone: 'error',
    })
    return
  }
  toast({
    id: progress.id,
    message:
      outcome.deleted > 0
        ? `Deleted ${plural(outcome.deleted, 'item')} permanently${left}`
        : `Nothing was deleted${left}`,
    tone: outcome.skipped > 0 ? 'warning' : 'info',
  })
}

// ---- Download ------------------------------------------------

/** Pause between the downloads of "Download N", so browsers keep up. */
const DOWNLOAD_GAP_MS = 700

function downloadFailed(name: string): (message: string) => void {
  return (message) =>
    toast({
      message: `Couldn’t download ${name}: ${message}`,
      tone: 'error',
    })
}

async function itemFor(
  queryClient: QueryClient,
  id: number,
): Promise<Item | null> {
  const cached = cachedItem(queryClient, id)
  if (cached) return cached
  try {
    return await queryClient.fetchQuery(
      itemQueryOptions(queryClient, 'tile', id),
    )
  } catch {
    return null
  }
}

function startItemDownload(item: Item | null, id: number): void {
  const name = item ? quoted(item.filename) : `item ${id}`
  startDownload(libraryApi.downloadUrl(id, 'original'), downloadFailed(name))
}

/**
 * `items.download`: one file at once; several one by one, when asked.
 * `only`: those items instead of the targets.
 */
export async function downloadTargets(only?: readonly number[]): Promise<void> {
  const ids = only ? [...only] : currentItemTargets()
  if (ids.length === 0) {
    announce(MESSAGES.downloadWhat)
    return
  }
  if (!guard('download')) return
  const queryClient = await trashQueryClient()
  if (ids.length === 1) {
    const id = ids[0] as number
    const item = await itemFor(queryClient, id)
    const size = formatBytes(item?.filesize ?? null)
    toast({
      message: item
        ? `Downloading ${quoted(item.filename)}${size ? ` · ${size}` : ''}`
        : 'Downloading…',
      autoClose: 3000,
    })
    startItemDownload(item, id)
    return
  }
  const count = ids.length.toLocaleString('en')
  toast({
    message: `ZIP download isn’t available yet. Download the ${count} files one by one? Your browser may ask to allow multiple downloads`,
    autoClose: 10_000,
    action: {
      label: `Download ${count}`,
      run: () => {
        void downloadOneByOne(queryClient, ids)
      },
    },
  })
}

async function downloadOneByOne(
  queryClient: QueryClient,
  ids: readonly number[],
): Promise<void> {
  toast({
    message: `Starting ${plural(ids.length, 'download')}`,
    autoClose: 3000,
  })
  for (const [index, id] of ids.entries()) {
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS))
    }
    startItemDownload(cachedItem(queryClient, id) ?? null, id)
  }
}
