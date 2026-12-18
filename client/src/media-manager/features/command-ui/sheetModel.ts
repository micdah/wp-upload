// The `?` sheet's content, as pure functions.
//
// - Rows come from `sheetBindings({ filebird })`: one row per action (group,
//   label, and whether it is detail-only), in registration order.
// - A row lists every chord of its action, hidden bindings included: hidden
//   means "not a row of its own" (→ ↑ ↓ next to ←, G next to Esc, the
//   Backspace aliases next to Delete). A hidden binding joins the row of a
//   visible binding with the same command and arguments, else one with the
//   same command and label; with neither, it stays out.
// - Groups in a fixed order, then any other.

import { type CommandName, commandInfo } from '../../core/commands/registry'
import type { RegisteredBinding } from '../../core/keymap/bindings'

export const SHEET_GROUP_ORDER = [
  'Navigate',
  'View',
  'Select',
  'Panels',
  'Files',
  'Edit',
  'Folders',
  'General',
] as const

export interface SheetRow {
  label: string
  /** Only works in detail mode: the sheet adds "(detail)". */
  detail: boolean
  chords: RegisteredBinding[]
}

export interface SheetGroup {
  name: string
  rows: SheetRow[]
}

export interface SheetInput {
  /** `sheetBindings({ filebird })`: what gets a row. */
  visible: readonly RegisteredBinding[]
  /** `listBindings()`: where the hidden chords come from. */
  all: readonly RegisteredBinding[]
  filebird: boolean
  /** Labels and groups of commands (`commandInfo`). */
  info?: (name: CommandName) => { label: string; group: string }
}

interface Placed {
  row: SheetRow
  group: string
  bindings: RegisteredBinding[]
}

function sameArgs(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

export function buildSheet({
  visible,
  all,
  filebird,
  info = commandInfo,
}: SheetInput): SheetGroup[] {
  const labelOf = (binding: RegisteredBinding) =>
    binding.label ?? info(binding.command).label
  const groupOf = (binding: RegisteredBinding) =>
    binding.group ?? info(binding.command).group

  const placed: Placed[] = []
  const byKey = new Map<string, Placed>()
  for (const binding of visible) {
    const group = groupOf(binding)
    const label = labelOf(binding)
    const detail = binding.mode === 'detail'
    const key = `${group}\n${label}\n${detail}`
    let entry = byKey.get(key)
    if (!entry) {
      entry = { row: { label, detail, chords: [] }, group, bindings: [] }
      byKey.set(key, entry)
      placed.push(entry)
    }
    entry.row.chords.push(binding)
    entry.bindings.push(binding)
  }

  const isVisible = new Set(visible)
  for (const binding of all) {
    if (isVisible.has(binding) || (binding.folders && !filebird)) {
      continue
    }
    const detail = binding.mode === 'detail'
    const candidates = placed.filter(
      (entry) =>
        entry.row.detail === detail &&
        entry.bindings.some((other) => other.command === binding.command),
    )
    const home =
      candidates.find((entry) =>
        entry.bindings.some((other) => sameArgs(other.args, binding.args)),
      ) ?? candidates.find((entry) => entry.row.label === labelOf(binding))
    home?.row.chords.push(binding)
  }

  const groups = new Map<string, SheetRow[]>()
  for (const entry of placed) {
    const rows = groups.get(entry.group) ?? []
    rows.push(entry.row)
    groups.set(entry.group, rows)
  }
  const rank = (name: string) => {
    const index = (SHEET_GROUP_ORDER as readonly string[]).indexOf(name)
    return index === -1 ? SHEET_GROUP_ORDER.length : index
  }
  return [...groups.entries()]
    .map(([name, rows]) => ({ name, rows }))
    .sort((a, b) => rank(a.name) - rank(b.name))
}

export interface MouseRow {
  label: string
  gesture: string
}

/**
 * The Mouse group: clicks focus, modifiers select, double-click opens, a
 * right-click opens the item menu.
 */
export function mouseRows(mac: boolean, filebird: boolean): MouseRow[] {
  return [
    { label: 'Focus an item', gesture: 'Click or tap' },
    {
      label: 'Add to or remove from the selection',
      gesture: mac ? '⌘-click' : 'Ctrl-click',
    },
    { label: 'Select the range from the focused item', gesture: 'Shift-click' },
    { label: 'Open in detail mode', gesture: 'Double-click or double tap' },
    { label: 'Select or deselect', gesture: 'Tap a showing check circle' },
    { label: 'Item menu', gesture: 'Right-click or two-finger click' },
    ...(filebird
      ? [{ label: 'Move to a folder', gesture: 'Drag tiles onto a folder' }]
      : []),
    { label: 'Upload', gesture: 'Drop files anywhere' },
  ]
}
