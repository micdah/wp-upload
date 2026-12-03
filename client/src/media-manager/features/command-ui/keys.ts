// Key labels for the `?` sheet and the palette (system.md §4): one string per
// <kbd>. The modifier is ⌘ on a Mac and Ctrl elsewhere; named keys read
// ← → ↑ ↓, Esc, Del, Space and Menu.

import type { Binding } from '../../core/keymap/bindings'

type Chord = Pick<Binding, 'key' | 'mod' | 'shift'>

const NAMED: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Delete: 'Del',
  ' ': 'Space',
  ContextMenu: 'Menu',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
}

function keyLabel(key: string, mac: boolean): string {
  if (key === 'Backspace') {
    return mac ? '⌫' : 'Backspace'
  }
  return NAMED[key] ?? (key.length === 1 ? key.toUpperCase() : key)
}

/** ["Ctrl", "Shift", "K"] or, on a Mac, ["⇧", "⌘", "K"] (Apple's order). */
export function chordParts(chord: Chord, mac: boolean): string[] {
  const key = keyLabel(chord.key, mac)
  if (mac) {
    return [...(chord.shift ? ['⇧'] : []), ...(chord.mod ? ['⌘'] : []), key]
  }
  return [
    ...(chord.mod ? ['Ctrl'] : []),
    ...(chord.shift ? ['Shift'] : []),
    key,
  ]
}

/** "Ctrl+Shift+K" / "⇧⌘K": a chord as text (titles, announcements). */
export function chordText(chord: Chord, mac: boolean): string {
  return chordParts(chord, mac).join(mac ? '' : '+')
}
