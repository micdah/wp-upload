// The `command-ui` feature (track B5, system.md §4): the `?` shortcut sheet and
// the Mod+K command palette. The shell renders <CommandLayer/> once. This file
// only implements the two commands; both dialogs are one lazy chunk
// (Dialogs.tsx).

import { lazy, Suspense, useEffect, useState } from 'react'
import { implementCommand } from '../../core/commands/registry'

export type Shown = 'sheet' | 'palette'

const load = () => import('./Dialogs')
const Dialogs = lazy(load)

let show: (dialog: Shown) => void = () => {}

export function CommandLayer() {
  const [open, setOpen] = useState<Shown | null>(null)
  show = setOpen
  // Loaded when idle, so the first ⌘K or ? opens at once: keys typed before
  // the dialog exists would reach the keymap.
  useEffect(() => {
    ;(window.requestIdleCallback ?? setTimeout)(load)
  }, [])
  return (
    open && (
      <Suspense>
        <Dialogs open={open} set={setOpen} />
      </Suspense>
    )
  )
}

export function register(): void {
  implementCommand('help.shortcuts', { run: () => show('sheet') })
  implementCommand('palette.open', { run: () => show('palette') })
}
