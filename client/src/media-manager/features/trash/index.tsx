// The `trash` feature: Delete (move to the Trash, delete permanently), the
// Trash view, and Download.
//
// This entry is in the initial chunk, which has a size budget, so it only
// holds the commands' thin wrappers and two lazy components: the Trash view
// the shell renders at `?folder=trash`, and a toolbar item that binds the
// QueryClient and keeps the Trash row's count. Everything else loads on first use.

import { lazy, Suspense } from 'react'
import { currentItemTargetsUnordered } from '../../core/collection/hooks'
import {
  type Availability,
  commandAvailability,
  implementCommand,
} from '../../core/commands/registry'
import { cachedItem } from '../../core/data/items'
import { registerBindings } from '../../core/keymap/bindings'
import { DEFAULT_BINDINGS } from '../../core/keymap/defaultBindings'
import { can } from '../../core/perms'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { registerToolbarItem } from '../../shell/slots'
import { trashRowStore } from '../folders/trashRow'
import { deleteModeFor, deleteRefusal } from './model'
import { boundTrashQueryClient } from './runtime'

declare module '../../core/commands/registry' {
  interface CommandMap {
    'trash.open': undefined
    /** `ids`: those items instead of the targets (the inspector's Restore). */
    'trash.restore': { ids?: number[] } | undefined
    'trash.empty': undefined
  }
}

const loadActions = () => import('./actions')
const LazyTrashView = lazy(() => import('./TrashView'))
const LazyRuntime = lazy(() => import('./TrashRuntime'))

export function TrashView() {
  return (
    <Suspense fallback={null}>
      <LazyTrashView />
    </Suspense>
  )
}

function Runtime() {
  return (
    <Suspense fallback={null}>
      <LazyRuntime />
    </Suspense>
  )
}

const OK: Availability = { ok: true }
const no = (code: string, reason: string): Availability => ({
  ok: false,
  code,
  reason,
})
const folder = () => urlStore().get().folder
const trashOn = () =>
  Boolean(coreStore.getState().bootstrap?.site?.trash.enabled)

/** Every target is a trashed item (a deep-linked one), as far as the cache knows. */
function targetsTrashed(): boolean {
  const client = boundTrashQueryClient()
  const targets = currentItemTargetsUnordered()
  if (client === null || targets.size === 0) return false
  for (const id of targets) {
    if (!cachedItem(client, id)?.trash) return false
  }
  return true
}

/**
 * Why plain Delete can't act now (Trash off, already trashed), or null;
 * also null before bootstrap, when can() says "Still loading".
 */
function plainDeleteRefusal(): string | null {
  if (!coreStore.getState().bootstrap?.site) return null
  return deleteRefusal(
    deleteModeFor({
      folder: folder(),
      permanent: false,
      trashEnabled: trashOn(),
      allTrashed: targetsTrashed(),
    }),
  )
}

/**
 * `items.delete` as menus and the palette offer it: plain Delete is off
 * where it can only explain itself, which its key still does.
 */
export function offeredDeleteAvailability(
  args: { permanent?: boolean } | undefined,
): Availability {
  const refusal = args?.permanent ? null : plainDeleteRefusal()
  if (refusal === null) return commandAvailability('items.delete', args)
  // Offline or without the rights, that is the reason, not "use Shift+Delete".
  const verdict = can('delete')
  return verdict.ok ? no('refused', refusal) : verdict
}

let registered = false

/** Wires the delete, download and Trash commands and keys. Idempotent. */
export function register(): void {
  if (registered) return
  registered = true
  // Delete moves to the Trash, Shift+Delete deletes permanently, in a
  // folder too. Where plain Delete can't act (Trash off, already trashed) it
  // stays available whenever Shift+Delete is, so the key says why; so does it
  // with nothing targeted.
  implementCommand('items.delete', {
    available: (args) =>
      args?.permanent || plainDeleteRefusal() !== null
        ? can('delete')
        : can('trash'),
    run: async (args) => (await loadActions()).deleteTargets(args),
  })
  implementCommand('items.download', {
    available: (args) =>
      (args?.ids?.length ?? currentItemTargetsUnordered().size) > 0
        ? can('download')
        : no('no-target', 'Select media first'),
    run: async (args) => (await loadActions()).downloadTargets(args?.ids),
  })
  implementCommand(
    'trash.open',
    {
      // Also with the Trash turned off while items are still in it.
      available: () =>
        (trashOn() || Number(trashRowStore.getState().count) > 0) &&
        folder() !== 'trash'
          ? OK
          : no('no-trash', 'The Trash is off or open'),
      run: async () => (await loadActions()).openTrash(),
    },
    { label: 'Go to Trash', group: 'Files' },
  )
  implementCommand(
    'trash.restore',
    {
      available: (args) =>
        folder() === 'trash' || args?.ids
          ? can('restore')
          : no('not-in-trash', 'Only in the Trash'),
      run: async (args) => (await loadActions()).restoreTargets(args?.ids),
    },
    { label: 'Restore from Trash', group: 'Files' },
  )
  implementCommand(
    'trash.empty',
    {
      available: () =>
        trashOn() || folder() === 'trash'
          ? can('empty-trash')
          : no('no-trash', 'The Trash is turned off'),
      run: async () => (await loadActions()).emptyTrashNow(),
    },
    { label: 'Empty trash', group: 'Files' },
  )
  // Backspace aliases Delete: the Magic Keyboard has no forward Delete. The
  // same commands, args, labels and group as core's Delete rows, so the sheet
  // lists them there.
  registerBindings(
    'trash',
    DEFAULT_BINDINGS.filter((binding) => binding.key === 'Delete').map(
      (binding) => ({ ...binding, key: 'Backspace' }),
    ),
  )
  registerToolbarItem({
    id: 'trash.runtime',
    slot: 'end',
    order: 1000,
    Component: Runtime,
  })
}
