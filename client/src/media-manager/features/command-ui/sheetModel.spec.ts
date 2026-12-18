import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  listBindings,
  registerBindings,
  resetBindingsForTesting,
  sheetBindings,
} from '../../core/keymap/bindings'
import { DEFAULT_BINDINGS } from '../../core/keymap/defaultBindings'
import { buildSheet, mouseRows, type SheetGroup } from './sheetModel'

beforeEach(() => {
  registerBindings('core', DEFAULT_BINDINGS)
})
afterEach(() => {
  resetBindingsForTesting()
})

function sheet(filebird = true): SheetGroup[] {
  return buildSheet({
    visible: sheetBindings({ filebird }),
    all: listBindings(),
    filebird,
  })
}

/** "label (detail): key+key or key" for each row of a group. */
function rows(groups: SheetGroup[], name: string): string[] {
  const group = groups.find((candidate) => candidate.name === name)
  return (group?.rows ?? []).map(
    (row) =>
      `${row.label}${row.detail ? ' (detail)' : ''}: ${row.chords
        .map((chord) =>
          [chord.mod && 'Mod', chord.shift && 'Shift', chord.key]
            .filter(Boolean)
            .join('+'),
        )
        .join(' or ')}`,
  )
}

describe('buildSheet', () => {
  it('orders the groups Navigate, View, Select, Panels, Files, Edit, Folders, General', () => {
    expect(sheet().map((group) => group.name)).toEqual([
      'Navigate',
      'View',
      'Select',
      'Panels',
      'Files',
      'Edit',
      'Folders',
      'General',
    ])
  })

  it('puts any other group after them', () => {
    registerBindings('test', [
      // biome-ignore lint/suspicious/noExplicitAny: a group no core type has
      { key: 'q', mode: 'any', command: 'theme.toggle', group: 'Zebra' as any },
    ])
    expect(
      sheet()
        .map((group) => group.name)
        .at(-1),
    ).toBe('Zebra')
  })

  it('makes one row per action with all its chords, hidden ones included', () => {
    const groups = sheet()
    expect(rows(groups, 'Navigate')).toEqual([
      'Move focus: ArrowLeft or ArrowRight or ArrowUp or ArrowDown',
      'First item: Home',
      'Last item: End',
      'Page up / down: PageUp or PageDown',
      'Previous item (detail): ArrowLeft',
      'Next item (detail): ArrowRight',
    ])
    expect(rows(groups, 'Select')).toEqual([
      'Extend selection: Shift+ArrowLeft or Shift+ArrowRight or Shift+ArrowUp or Shift+ArrowDown',
      'Toggle selection: x',
      'Select all: Mod+a',
      'Clear selection: Escape',
    ])
    expect(rows(groups, 'View')).toContain('Back to grid (detail): Escape or g')
    expect(rows(groups, 'General')).toEqual([
      'Keyboard shortcuts: ?',
      'Command palette: Mod+k',
      'Undo the last change: Mod+z',
    ])
  })

  it('lists the Backspace aliases with Delete (hidden or not)', () => {
    registerBindings('trash', [
      { key: 'Backspace', mode: 'any', command: 'items.delete', hidden: true },
      {
        key: 'Backspace',
        shift: true,
        mode: 'any',
        command: 'items.delete',
        args: { permanent: true },
        hidden: true,
      },
    ])
    expect(rows(sheet(), 'Files')).toEqual([
      'Upload files: u',
      'Move to Trash: Delete or Backspace',
      'Delete permanently…: Shift+Delete or Shift+Backspace',
      'Item or folder menu: .',
    ])
  })

  it('merges a visible alias with the same label into the row', () => {
    registerBindings('trash', [
      {
        key: 'Backspace',
        mode: 'any',
        command: 'items.delete',
        label: 'Move to Trash',
      },
    ])
    expect(rows(sheet(), 'Files')[1]).toBe('Move to Trash: Delete or Backspace')
  })

  it('leaves a hidden binding without a row of its own out', () => {
    registerBindings('test', [
      { key: 'q', mode: 'any', command: 'theme.toggle', hidden: true },
    ])
    expect(rows(sheet(), 'General')).not.toContain(
      expect.stringContaining('theme'),
    )
  })

  it('lists the folder keys only with FileBird', () => {
    expect(rows(sheet(true), 'Folders')).toEqual([
      'New folder: n',
      'Rename current/focused folder: r',
      'Move selection to folder…: m',
    ])
    expect(sheet(false).map((group) => group.name)).not.toContain('Folders')
  })

  it('lists the item menu key with and without FileBird', () => {
    for (const filebird of [true, false]) {
      expect(rows(sheet(filebird), 'Files')).toContain('Item or folder menu: .')
    }
  })
})

describe('mouseRows', () => {
  it('describes the click model: clicks focus, modifiers select, double-click opens', () => {
    expect(mouseRows(false, true)).toEqual([
      { label: 'Focus an item', gesture: 'Click or tap' },
      { label: 'Add to or remove from the selection', gesture: 'Ctrl-click' },
      {
        label: 'Select the range from the focused item',
        gesture: 'Shift-click',
      },
      { label: 'Open in detail mode', gesture: 'Double-click or double tap' },
      { label: 'Select or deselect', gesture: 'Tap a showing check circle' },
      {
        label: 'Item menu',
        gesture: 'Right-click or two-finger click',
      },
      { label: 'Move to a folder', gesture: 'Drag tiles onto a folder' },
      { label: 'Upload', gesture: 'Drop files anywhere' },
    ])
    expect(mouseRows(true, true)[1]?.gesture).toBe('⌘-click')
  })

  it('has no folder drag without FileBird', () => {
    expect(mouseRows(false, false).map((row) => row.label)).not.toContain(
      'Move to a folder',
    )
  })
})
