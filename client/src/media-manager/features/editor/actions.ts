// What the editor does: save a session, undo a save, restore the original,
// regenerate sizes, replace the file. The canvas, the panel and the palette
// commands all call these; they report through the editor store, toasts and
// announce().

import type { QueryClient } from '@tanstack/react-query'
import type {
  ApiError,
  ImageJobResult,
  LibraryItemFull,
  LibraryItemTile,
} from '../../../../../shared/library-api'
import { libraryApi } from '../../core/data/api'
import {
  type ImageJobOutcome,
  runImageJob,
  runRegenerate,
  uploadReplacement,
} from '../../core/data/editor'
import { isAbortError } from '../../core/data/errors'
import { cachedItem, itemQueryOptions } from '../../core/data/items'
import { can } from '../../core/perms'
import { coreStore } from '../../core/state'
import { announce, plural } from '../../core/ui/announce'
import {
  type ConfirmOptions,
  confirm,
  isConfirmPending,
} from '../../core/ui/confirm'
import { toast } from '../../core/ui/toast'
import type { UrlChange } from '../../core/url/history'
import { formatBytes, subtypeOf } from './format'
import { isDirty, toEditRequest } from './session'
import {
  beginSession,
  editorStore,
  endTask,
  imageVersion,
  startTask,
  updateTask,
} from './store'
import { reasonOf, regenerateSummary } from './wording'

type AnyItem = LibraryItemTile | LibraryItemFull

// ---------------------------------------------------------------------------
// Logout: running jobs stop polling and say nothing.
// ---------------------------------------------------------------------------

let controller = new AbortController()

export function abortEditorWork(): void {
  controller.abort()
  controller = new AbortController()
}

function signal(): AbortSignal {
  return controller.signal
}

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

function sizesText(result: ImageJobResult): string {
  return plural(result.sizesRegenerated, 'size')
}

const URL_CHANGED =
  'Its URL changed, so posts that embedded the old address need updating.'

// ---------------------------------------------------------------------------
// Leaving the canvas
// ---------------------------------------------------------------------------

/** Back to the tab that was open before (Cancel, Esc, after a save). */
export function leaveEditor(): void {
  coreStore.getState().selectInspectorTab(editorStore.getState().returnTab)
}

function discardOptions(): ConfirmOptions {
  const { title } = editorStore.getState()
  return {
    title: 'Discard your edits?',
    body: `The crop, rotation and other changes to “${title}” haven’t been saved.`,
    confirmLabel: 'Discard edits',
    cancelLabel: 'Keep editing',
    tone: 'danger',
  }
}

/** The open "Discard your edits?" from leaveGuard, and its session. */
let asking: { token: number; options: ConfirmOptions } | null = null

/**
 * The core store's leave guard while a session is open: an unchanged
 * session (or one being saved) lets go; edits ask first. One prompt at a
 * time: what comes while it is open is held without asking (a Back still
 * has its URL put back), and an answer for a session that has since ended
 * does nothing.
 */
export function leaveGuard(proceed: () => void): boolean {
  const { session, status, token } = editorStore.getState()
  if (!isDirty(session) || status === 'saving') {
    return true
  }
  if (asking?.token === token && isConfirmPending(asking.options)) {
    return false
  }
  const options = discardOptions()
  asking = { token, options }
  void confirm(options).then((discard) => {
    if (discard && editorStore.getState().token === token) {
      // Nothing to ask again: the session is dropped as the tab goes.
      editorStore.setState({ session: null })
      proceed()
    }
  })
  return false
}

/**
 * The URL store's guard while a session is open: another folder, or
 * entering, stepping or leaving detail (Back and Forward too), takes the
 * canvas off the item, so edits ask first, as leaving the tab does. The
 * editor is left before the change, so the tab can't reopen it on the item.
 */
export function urlGuard(change: UrlChange, proceed: () => void): boolean {
  const { from, to } = change
  if (
    (to.folder === from.folder && to.item === from.item) ||
    editorStore.getState().status === 'saving'
  ) {
    return true
  }
  const allowed = leaveGuard(() => {
    leaveEditor()
    proceed()
  })
  if (allowed) {
    leaveEditor()
  }
  return allowed
}

// ---------------------------------------------------------------------------
// The GIF warning
// ---------------------------------------------------------------------------

/** Whether the next change needs the GIF warning first. */
export function needsGifWarning(): boolean {
  const { mime, gifConfirmed, session } = editorStore.getState()
  return session !== null && mime === 'image/gif' && !gifConfirmed
}

/** Asks once per session; true when editing may go on. */
export async function confirmGif(): Promise<boolean> {
  if (!needsGifWarning()) {
    return true
  }
  const ok = await confirm({
    title: 'Edit this GIF?',
    body: 'Editing a GIF keeps only its first frame if it’s animated. Undo and Restore original bring the animation back.',
    confirmLabel: 'Edit anyway',
    cancelLabel: 'Cancel',
  })
  if (ok) {
    editorStore.setState({ gifConfirmed: true })
  }
  return ok
}

/** Runs a change of the session, after the GIF warning if one is due. */
export function guardedChange(change: () => void): void {
  if (!needsGifWarning()) {
    change()
    return
  }
  void confirmGif().then((ok) => {
    if (ok) {
      change()
    }
  })
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

/** Saves the session as an edit job (Save, Enter, Retry). */
export async function saveEdits(queryClient: QueryClient): Promise<void> {
  const state = editorStore.getState()
  const { session, itemId, token } = state
  if (
    session === null ||
    itemId === null ||
    !isDirty(session) ||
    state.status === 'saving'
  ) {
    return
  }
  const verdict = can(
    'edit-image',
    cachedItem(queryClient, itemId) ?? undefined,
  )
  if (!verdict.ok) {
    toast({ message: `Can’t save: ${verdict.reason}.`, tone: 'warning' })
    return
  }
  let request = toEditRequest(session, state.base)
  const current = () => editorStore.getState().token === token
  editorStore.setState({ status: 'saving', progress: null, error: null })
  announce('Saving edits')
  let outcome: ImageJobOutcome
  try {
    outcome = await runEdit(queryClient, itemId, request, current)
    if (outcome.kind === 'stale') {
      // A metadata save (ours or anyone's) moves `modifiedAt` too; only a
      // change of the image itself is a conflict.
      const now = await refetchFull(queryClient, itemId)
      if (now && current() && imageVersion(now) === state.image) {
        editorStore.setState({ base: now.modifiedAt })
        request = toEditRequest(session, now.modifiedAt)
        outcome = await runEdit(queryClient, itemId, request, current)
      }
    }
  } catch (error) {
    if (isAbortError(error)) {
      return
    }
    throw error
  }
  const thumbnailOnly = request.applyTo === 'thumbnail'
  switch (outcome.kind) {
    case 'succeeded': {
      const { result } = outcome
      const message = thumbnailOnly
        ? 'Thumbnail saved'
        : `Saved — ${sizesText(result)} regenerated`
      closeAfterSave(current())
      toast({
        message: result.urlChanged ? `${message}. ${URL_CHANGED}` : message,
        tone: result.urlChanged ? 'warning' : 'success',
        undo: {
          run: () => undoEdit(queryClient, itemId, result.item.modifiedAt),
          done: 'Edit undone',
          targets: { items: [itemId] },
        },
      })
      return
    }
    case 'applied':
      closeAfterSave(current())
      toast({
        message:
          'Your edits were saved, but WordPress didn’t send the image back. It has been reloaded.',
        tone: 'warning',
      })
      return
    case 'stale':
      failSave(current(), {
        kind: 'stale',
        title: 'The image changed elsewhere',
        message:
          'Someone changed this image since you started editing. Start over with the current version, or keep editing.',
      })
      return
    case 'lost': {
      // The image as it is now tells whether the edit happened.
      const after = await refetchFull(queryClient, itemId)
      if (after && imageVersion(after) !== state.image) {
        closeAfterSave(current())
        toast({
          message: thumbnailOnly ? 'Thumbnail saved' : 'Saved',
          tone: 'success',
          ...(after.undoable
            ? {
                undo: {
                  run: () => undoEdit(queryClient, itemId, after.modifiedAt),
                  done: 'Edit undone',
                  targets: { items: [itemId] },
                },
              }
            : {}),
        })
        return
      }
      failSave(current(), {
        kind: 'lost',
        title: 'Lost track of your save',
        message: after
          ? 'The server restarted while saving, and the image is unchanged. Start over, or keep editing and save again.'
          : 'The server restarted while saving. The image was reloaded: start over to see whether your edits are in it.',
      })
      return
    }
    case 'failed':
      failSave(current(), {
        kind: 'failed',
        title: 'Couldn’t save your edits',
        message: `${reasonOf(outcome.error)} Your changes are still here.`,
      })
      return
  }
}

function runEdit(
  queryClient: QueryClient,
  itemId: number,
  request: ReturnType<typeof toEditRequest>,
  current: () => boolean,
): Promise<ImageJobOutcome> {
  return runImageJob({
    queryClient,
    itemId,
    signal: signal(),
    start: (abort) => libraryApi.editImage(itemId, request, { signal: abort }),
    onProgress: (progress) => {
      if (current() && progress && progress.total > 0) {
        editorStore.setState({ progress: progress.done / progress.total })
      }
    },
  })
}

function closeAfterSave(stillOpen: boolean): void {
  if (!stillOpen) {
    return
  }
  editorStore.setState({ status: 'idle', session: null })
  leaveEditor()
}

function failSave(
  stillOpen: boolean,
  error: NonNullable<ReturnType<typeof editorStore.getState>['error']>,
): void {
  if (!stillOpen) {
    toast({ message: `${error.title}.`, tone: 'error' })
    return
  }
  editorStore.setState({ status: 'error', error })
  announce(`${error.title}. ${error.message}`)
}

/** Keep editing: back to the canvas, edits as they were. */
export function dismissSaveError(): void {
  editorStore.setState({ status: 'idle', error: null })
}

/** The item as the server has it now; null when it can't be read. */
async function refetchFull(
  queryClient: QueryClient,
  itemId: number,
): Promise<LibraryItemFull | null> {
  const options = itemQueryOptions(queryClient, 'full', itemId)
  try {
    await queryClient.invalidateQueries({ queryKey: options.queryKey })
    return (await queryClient.fetchQuery(options)) ?? null
  } catch {
    return null
  }
}

/** Start over: a fresh session from the image as it is now. */
export async function startOver(queryClient: QueryClient): Promise<void> {
  const { itemId, returnTab, token } = editorStore.getState()
  if (itemId === null) {
    return
  }
  const item = await refetchFull(queryClient, itemId)
  if (item && editorStore.getState().token === token) {
    beginSession(item, returnTab)
    // The card's button is gone with the error: back to the crop box.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-mm-crop]')
        ?.focus({ preventScroll: true }),
    )
  }
}

// ---------------------------------------------------------------------------
// File maintenance tasks
// ---------------------------------------------------------------------------

export interface TaskOptions {
  /**
   * Run from the palette: a toast says it is running (the Edit panel, which
   * shows progress in place, may not be open). Its final toast replaces it.
   */
  progressToast?: boolean
}

/** The id the task's final toast uses (replacing the progress toast). */
function progressToast(
  options: TaskOptions,
  key: string,
  message: string,
): string | undefined {
  if (!options.progressToast) {
    return undefined
  }
  const id = `editor-${key}`
  toast({ id, message, autoClose: false })
  return id
}

// ---------------------------------------------------------------------------
// Undo a save, restore the original
// ---------------------------------------------------------------------------

function outcomeError(outcome: ImageJobOutcome, what: string): Error | null {
  switch (outcome.kind) {
    case 'succeeded':
    case 'applied':
      return null
    case 'stale':
      return new Error(`the image changed since ${what}`)
    case 'lost':
      return new Error('the server lost track of it; the image was reloaded')
    case 'failed':
      return new Error(reasonOf(outcome.error).replace(/\.$/, ''))
  }
}

/** The toast's Undo: reverts that save (`edit/undo`). Rejects on failure. */
export async function undoEdit(
  queryClient: QueryClient,
  id: number,
  modifiedAt: string,
): Promise<void> {
  const outcome = await runImageJob({
    queryClient,
    itemId: id,
    signal: signal(),
    start: (abort) =>
      libraryApi.undoImageEdit(
        id,
        { expectedModified: modifiedAt },
        { signal: abort },
      ),
  })
  const error = outcomeError(outcome, 'it was saved')
  if (error) {
    throw error
  }
}

/** Restore original: confirm, progress in place, toast. */
export async function restoreOriginal(
  queryClient: QueryClient,
  item: AnyItem,
  options: TaskOptions = {},
): Promise<void> {
  const verdict = can('edit-image', item)
  if (!verdict.ok) {
    toast({ message: `Can’t restore: ${verdict.reason}.`, tone: 'warning' })
    return
  }
  const ok = await confirm({
    title: 'Restore the original image?',
    body: `This undoes every saved edit to “${item.title || item.filename}” (crop, rotation, flips and scaling) and regenerates its sizes. The URL stays the same.`,
    confirmLabel: 'Restore original',
  })
  if (!ok) {
    return
  }
  const key = startTask({
    kind: 'restore',
    ids: [item.id],
    label: 'Restoring the original…',
    done: null,
    total: null,
  })
  announce('Restoring the original')
  const id = progressToast(options, key, 'Restoring the original…')
  try {
    const outcome = await runImageJob({
      queryClient,
      itemId: item.id,
      signal: signal(),
      start: (abort) =>
        libraryApi.restoreImage(
          item.id,
          { expectedModified: item.modifiedAt },
          { signal: abort },
        ),
    })
    const error = outcomeError(outcome, 'it was loaded')
    if (error) {
      toast({
        id,
        message: `Original not restored: ${error.message}.`,
        tone: 'error',
      })
    } else {
      const changed = outcome.kind === 'succeeded' && outcome.result.urlChanged
      toast({
        id,
        message: changed
          ? `Original restored — thumbnails regenerated. ${URL_CHANGED}`
          : 'Original restored — thumbnails regenerated',
        tone: changed ? 'warning' : 'success',
      })
    }
  } catch (error) {
    if (!isAbortError(error)) {
      throw error
    }
  } finally {
    endTask(key)
  }
}

// ---------------------------------------------------------------------------
// Regenerate
// ---------------------------------------------------------------------------

export function isPdf(item: Pick<AnyItem, 'mime'>): boolean {
  return item.mime === 'application/pdf'
}

/** Regenerate's permission (a PDF's preview too). */
export function canRegenerate(item?: AnyItem) {
  return can('regenerate', item)
}

/** Regenerate thumbnails of one item or many (the client sends 1000 per job). */
export async function regenerate(
  queryClient: QueryClient,
  items: readonly AnyItem[],
  options: TaskOptions = {},
): Promise<void> {
  const allowed = items.filter((item) => canRegenerate(item).ok)
  if (allowed.length === 0) {
    const verdict = canRegenerate(items[0])
    toast({
      message: verdict.ok
        ? 'Nothing to regenerate.'
        : `Can’t regenerate: ${verdict.reason}.`,
      tone: 'warning',
    })
    return
  }
  const ids = allowed.map((item) => item.id)
  const one = allowed.length === 1 ? (allowed[0] as AnyItem) : null
  const key = startTask({
    kind: 'regenerate',
    ids,
    label: one
      ? isPdf(one)
        ? 'Regenerating the preview…'
        : 'Regenerating sizes…'
      : 'Regenerating thumbnails…',
    done: one ? null : 0,
    total: one ? null : ids.length,
  })
  announce(
    one ? 'Regenerating sizes' : `Regenerating ${plural(ids.length, 'image')}`,
  )
  const id = progressToast(
    options,
    key,
    one
      ? 'Regenerating sizes…'
      : `Regenerating ${plural(ids.length, 'image')}…`,
  )
  try {
    const outcome = await runRegenerate({
      queryClient,
      ids,
      signal: signal(),
      onProgress: (done, total) => {
        if (!one) {
          updateTask(key, { done, total })
        }
      },
    })
    toast({
      ...regenerateToast(outcome, one, items.length, allowed.length),
      id,
    })
  } catch (error) {
    if (!isAbortError(error)) {
      throw error
    }
  } finally {
    endTask(key)
  }
}

function regenerateToast(
  outcome: Awaited<ReturnType<typeof runRegenerate>>,
  one: AnyItem | null,
  requested: number,
  allowed: number,
): Parameters<typeof toast>[0] {
  if (one) {
    const done = outcome.done[0]
    if (done) {
      return {
        message: isPdf(one)
          ? 'Preview regenerated'
          : `Thumbnails regenerated (${plural(done.sizesRegenerated, 'size')})`,
        tone: 'success',
      }
    }
    const error =
      outcome.failed[0]?.error ??
      outcome.error ??
      (outcome.skipped.length > 0
        ? { code: 'wpu_unsupported_type', message: 'This file has no sizes.' }
        : { code: 'lost', message: 'The server lost track of it.' })
    return {
      message: `Thumbnails weren’t regenerated: ${reasonOf(error)}`,
      tone: 'error',
    }
  }
  return regenerateSummary(outcome, requested, requested - allowed)
}

// ---------------------------------------------------------------------------
// Replace
// ---------------------------------------------------------------------------

/** `image/jpg` is what some systems call `image/jpeg`. */
function normalisedMime(type: string): string {
  return type === 'image/jpg' || type === 'image/pjpeg' ? 'image/jpeg' : type
}

/** Why a file can't replace the item, before anything is sent; null: fine. */
export function replaceProblem(item: AnyItem, file: File): string | null {
  const expected = subtypeOf(item.mime)
  if (normalisedMime(file.type) !== normalisedMime(item.mime)) {
    const got = file.type ? subtypeOf(file.type) : 'different kind of'
    return `That’s a ${got} file. Choose a ${expected} file, so the URL stays the same.`
  }
  const maxBytes = coreStore.getState().bootstrap?.site?.upload.maxBytes
  if (maxBytes && file.size > maxBytes) {
    return `${file.name} is ${formatBytes(file.size)}; the site takes files up to ${formatBytes(maxBytes)}.`
  }
  return null
}

function replaceFailure(error: ApiError, item: AnyItem): string {
  switch (error.code) {
    case 'wpu_mime_mismatch':
      return `WordPress says the new file isn’t a ${subtypeOf(item.mime)} file like the one it replaces. Choose a ${subtypeOf(item.mime)} file, so the URL stays the same.`
    case 'file_too_large':
    case 'wpu_file_too_large':
      return 'The file is larger than the site allows.'
    case 'wpu_unsupported_type':
      return 'WordPress doesn’t allow this type of file for your account.'
    default:
      return reasonOf(error)
  }
}

async function usageLine(item: AnyItem): Promise<string> {
  try {
    const usage = await libraryApi.usage([item.id], { signal: signal() })
    const entry = usage.items.find((candidate) => candidate.id === item.id)
    if (!entry || entry.count === 0) {
      return usage.complete
        ? 'It isn’t used in any post.'
        : 'Where it is used isn’t known yet (the usage index is still building).'
    }
    const titles = entry.refs.slice(0, 3).map((ref) => `“${ref.title}”`)
    const more = entry.count - titles.length
    const where =
      titles.length > 0
        ? ` (${titles.join(', ')}${more > 0 ? ` and ${more} more` : ''})`
        : ''
    return `Used in ${plural(entry.count, 'place')}${where} — they show the new file right away.`
  } catch {
    return ''
  }
}

/** Replace file: checks, confirm, upload with progress, the job, a toast. */
export async function replaceFile(
  queryClient: QueryClient,
  item: AnyItem,
  file: File,
  options: TaskOptions = {},
): Promise<void> {
  const verdict = can('replace', item)
  if (!verdict.ok) {
    toast({ message: `Can’t replace: ${verdict.reason}.`, tone: 'warning' })
    return
  }
  const problem = replaceProblem(item, file)
  if (problem) {
    toast({ message: problem, tone: 'error', autoClose: 8000 })
    return
  }
  const used = await usageLine(item)
  const ok = await confirm({
    title: `Replace “${item.title || item.filename}”?`,
    body: [
      `${file.name} (${formatBytes(file.size)}) replaces the current file. The ID and URL stay the same and all sizes are regenerated. Posts that embedded an old size keep showing the old image until the item is deleted.`,
      used,
      'The old file can’t be brought back.',
    ]
      .filter(Boolean)
      .join(' '),
    confirmLabel: 'Replace file',
  })
  if (!ok) {
    return
  }
  const key = startTask({
    kind: 'replace',
    ids: [item.id],
    label: `Uploading ${file.name}…`,
    done: 0,
    total: file.size,
  })
  announce(`Uploading ${file.name}`)
  const id = progressToast(options, key, `Replacing ${file.name}…`)
  try {
    const outcome = await runImageJob({
      queryClient,
      itemId: item.id,
      signal: signal(),
      start: async (abort) => {
        const accepted = await uploadReplacement(
          item.id,
          file,
          item.modifiedAt,
          {
            signal: abort,
            onProgress: ({ loaded, total }) =>
              updateTask(key, { done: loaded, total }),
          },
        )
        updateTask(key, {
          label: 'Regenerating sizes…',
          done: null,
          total: null,
        })
        return accepted
      },
    })
    if (outcome.kind === 'succeeded' || outcome.kind === 'applied') {
      const changed = outcome.kind === 'succeeded' && outcome.result.urlChanged
      toast({
        id,
        message: changed
          ? `File replaced — thumbnails regenerated. ${URL_CHANGED}`
          : 'File replaced — thumbnails regenerated',
        tone: changed ? 'warning' : 'success',
      })
    } else {
      const reason =
        outcome.kind === 'failed'
          ? replaceFailure(outcome.error, item)
          : outcome.kind === 'stale'
            ? 'The item changed elsewhere; it was reloaded. Try again.'
            : 'The server lost track of it; the item was reloaded.'
      toast({
        id,
        message: `File not replaced: ${reason}`,
        tone: 'error',
        autoClose: 8000,
      })
    }
  } catch (error) {
    if (!isAbortError(error)) {
      throw error
    }
  } finally {
    endTask(key)
  }
}

/** Whether a session has unsaved edits (the File section waits for them). */
export function hasUnsavedEdits(): boolean {
  return isDirty(editorStore.getState().session)
}
