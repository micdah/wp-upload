// The `trash` feature (track B3): Delete (remove from folder, move to the
// Trash, delete permanently), the Trash view, and Download (system.md §2).
//
// This entry is in the initial chunk (D31), so it only holds the
// commands' thin wrappers and two lazy components: the Trash view the shell
// renders at `?folder=trash`, and a toolbar item that binds the QueryClient
// and keeps the Trash row's count. Everything else loads on first use.

import { lazy, Suspense } from 'react'
import { currentItemTargetsUnordered } from '../../core/collection/hooks'
import {
  type Availability,
  implementCommand,
} from '../../core/commands/registry'
import { registerBindings } from '../../core/keymap/bindings'
import { DEFAULT_BINDINGS } from '../../core/keymap/defaultBindings'
import { can } from '../../core/perms'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { registerToolbarItem } from '../../shell/slots'
import { trashRowStore } from '../folders/trashRow'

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

let registered = false

/** Wires the delete, download and Trash commands and keys. Idempotent. */
export function register(): void {
  if (registered) return
  registered = true
  // Inside a folder, plain Delete is A3's remove-from-folder, which explains
  // its own refusals; everything else needs delete rights now. With nothing
  // targeted it stays available, so the key can say so (system.md §7).
  implementCommand('items.delete', {
    available: (args) =>
      folder() === 'trash'
        ? can('delete')
        : !args?.fromLibrary && Number(folder()) > 0
          ? OK
          : can(trashOn() ? 'trash' : 'delete'),
    run: async (args) => (await loadActions()).deleteTargets(args),
  })
  implementCommand('items.download', {
    available: () =>
      currentItemTargetsUnordered().size > 0
        ? can('download')
        : no('no-target', 'Select media first'),
    run: async () => (await loadActions()).downloadTargets(),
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
  // D81: the Magic Keyboard has no forward Delete. The same commands, args,
  // labels and group as core's Delete rows, so the sheet lists them there.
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
