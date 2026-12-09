// The editor's start-up work, run by the editor layer (Layer.tsx) when the
// shell mounts it (the editor's one lazy chunk): the palette commands (group
// Edit, acting on currentItemTargets(), D73), the inspector tab tracking and
// the logout reset. No new global keys.

import type {
  LibraryItemFull,
  LibraryItemTile,
} from '../../../../../shared/library-api'
import { currentItemTargets } from '../../core/collection/hooks'
import {
  type Availability,
  implementCommand,
} from '../../core/commands/registry'
import { cachedItem, itemQueryOptions } from '../../core/data/items'
import { can } from '../../core/perms'
import { coreStore, onSessionReset } from '../../core/state'
import { toast } from '../../core/ui/toast'
import { urlStore } from '../../core/url/useUrlState'
import {
  abortEditorWork,
  canRegenerate,
  hasUnsavedEdits,
  regenerate,
  replaceFile,
  restoreOriginal,
} from './actions'
import { editorClient } from './client'
import { resetEditor } from './store'
import { trackInspectorTabs } from './tabs'

declare module '../../core/commands/registry' {
  interface CommandMap {
    'editor.regenerate': undefined
    'editor.restore-original': undefined
    'editor.replace-file': undefined
  }
}

type AnyItem = LibraryItemTile | LibraryItemFull

function unavailable(code: string, reason: string): Availability {
  return { ok: false, code, reason }
}

/** The targets the cache knows. */
function targetItems(): AnyItem[] {
  const client = editorClient()
  return client
    ? currentItemTargets().flatMap((id) => {
        const item = cachedItem(client, id)
        return item ? [item] : []
      })
    : []
}

// `available()` runs on every store change, and select all can target 50k
// items: the checks below read the selection as it is, without building the
// ordered target list (currentItemTargets' rules otherwise).

/** The target ids in no particular order. */
function unorderedTargets(): ReadonlySet<number> | readonly number[] {
  const { selection } = coreStore.getState()
  return urlStore().get().item === null && selection.size > 0
    ? selection
    : currentItemTargets()
}

function sizeOf(ids: ReadonlySet<number> | readonly number[]): number {
  return 'size' in ids ? ids.size : ids.length
}

function firstCached(ids: Iterable<number>): AnyItem | null {
  const client = editorClient()
  if (client) {
    for (const id of ids) {
      const item = cachedItem(client, id)
      if (item) {
        return item
      }
    }
  }
  return null
}

/** What every editor command needs before looking at the items. */
function blocked(): Availability | null {
  if (!editorClient()) {
    return unavailable('not-ready', 'Still loading')
  }
  if (hasUnsavedEdits()) {
    return unavailable('unsaved', 'Save or cancel your edits first')
  }
  return null
}

function regenerateAvailability(): Availability {
  const early = blocked()
  if (early) {
    return early
  }
  const ids = unorderedTargets()
  if (sizeOf(ids) === 0) {
    return unavailable('no-target', 'Select images first')
  }
  // Not for this user at all: no item can change that.
  const general = can('regenerate')
  if (!general.ok) {
    return general
  }
  const client = editorClient()
  let checked = 0
  for (const id of ids) {
    const item = client ? cachedItem(client, id) : null
    // Not loaded yet (select all), or past the cap: the rest may qualify,
    // and the run checks each again.
    if (!item || checked === REGENERATE_CHECK_LIMIT) {
      return general
    }
    const verdict = canRegenerate(item)
    if (verdict.ok) {
      return verdict
    }
    checked++
  }
  // Every target known and none allowed: the first one's reason.
  const first = firstCached(ids)
  return first ? canRegenerate(first) : general
}

/** Targets regenerate's availability looks at, so it stays O(1) per change. */
const REGENERATE_CHECK_LIMIT = 200

function single(): AnyItem | Availability {
  const early = blocked()
  if (early) {
    return early
  }
  const ids = unorderedTargets()
  const count = sizeOf(ids)
  if (count === 0) {
    return unavailable('no-target', 'Select an item first')
  }
  if (count > 1) {
    return unavailable('several', 'Select a single item')
  }
  return (
    firstCached(ids) ?? unavailable('not-in-view', 'The item isn’t loaded yet')
  )
}

function isItem(value: AnyItem | Availability): value is AnyItem {
  return 'id' in value
}

function restoreAvailability(): Availability {
  const item = single()
  if (!isItem(item)) {
    return item
  }
  const verdict = can('edit-image', item)
  if (!verdict.ok) {
    return verdict
  }
  if (item.view === 'full' && !item.restorable) {
    return unavailable('not-edited', 'This image has no original to restore')
  }
  return verdict
}

function replaceAvailability(): Availability {
  const item = single()
  return isItem(item) ? can('replace', item) : item
}

async function runRestore(): Promise<void> {
  const client = editorClient()
  const item = single()
  if (!client || !isItem(item)) {
    return
  }
  const full = await client.fetchQuery(
    itemQueryOptions(client, 'full', item.id),
  )
  if (!full?.restorable) {
    toast({ message: 'This image has no original to restore.', tone: 'info' })
    return
  }
  await restoreOriginal(client, full, { progressToast: true })
}

/**
 * Opens the file picker within the key press or click that ran the command
 * (browsers only open it from a user gesture), then replaces.
 */
function runReplace(): void {
  const client = editorClient()
  const item = single()
  if (!client || !isItem(item)) {
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = item.mime
  input.addEventListener(
    'change',
    () => {
      const file = input.files?.[0]
      if (file) {
        void replaceFile(client, item, file, { progressToast: true })
      }
    },
    { once: true },
  )
  input.click()
}

function runRegenerate(): void {
  const client = editorClient()
  if (client) {
    void regenerate(client, targetItems(), { progressToast: true })
  }
}

let installed = false

export function install(): void {
  if (installed) {
    return
  }
  installed = true
  trackInspectorTabs()
  implementCommand(
    'editor.regenerate',
    { available: regenerateAvailability, run: runRegenerate },
    { label: 'Regenerate thumbnails', group: 'Edit' },
  )
  implementCommand(
    'editor.restore-original',
    { available: restoreAvailability, run: () => void runRestore() },
    { label: 'Restore original', group: 'Edit' },
  )
  implementCommand(
    'editor.replace-file',
    { available: replaceAvailability, run: runReplace },
    { label: 'Replace file', group: 'Edit' },
  )
  onSessionReset(() => {
    abortEditorWork()
    resetEditor()
  })
}
