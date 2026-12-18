// The item menu's rows as a pure function of where it opened and what it
// acts on: which rows show, their labels (with the count for several items),
// their keys, and the reasons the menu itself knows. Permission and command
// reasons come on top, in ItemContextMenu.

import { deleteKeyHints, quoted } from '../trash/model'

/** Where it opened: a grid tile, detail's stage, a filmstrip cell, a Trash tile. */
export type MenuOrigin = 'grid' | 'detail' | 'filmstrip' | 'trash'

export type RowId =
  | 'open'
  | 'peek'
  | 'details'
  | 'alt'
  | 'edit-image'
  | 'download'
  | 'copy-url'
  | 'wp-admin'
  | 'move'
  | 'remove'
  | 'trash'
  | 'delete'
  | 'restore'

export interface MenuRow {
  id: RowId
  label: string
  /** The key shown on the right, or null. */
  shortcut: string | null
  danger: boolean
  /** Why it is off, as far as the menu knows; null when it may run. */
  reason: string | null
}

export type MenuEntry = MenuRow | 'divider'

export interface MenuContext {
  origin: MenuOrigin
  /** How many items the menu acts on. */
  count: number
  /** How many of them may have alt text (images, and kinds not known yet). */
  images: number
  /** FileBird is active. */
  folders: boolean
  /** Inside a FileBird folder: its name ('' while unknown); null elsewhere. */
  folder: string | null
  /** Delete moves to the Trash: the Trash is on and the items aren't in it. */
  toTrash: boolean
  /**
   * It acts on an item the keys don't target: outside the selection, or a
   * filmstrip cell not on stage. The edit rows show that item in detail
   * first, and the keys that would act on something else aren't shown.
   */
  offTarget: boolean
  mac: boolean
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en')} ${word}${count === 1 ? '' : 's'}`
}

function row(
  id: RowId,
  label: string,
  shortcut: string | null = null,
  options: { danger?: boolean; reason?: string | null } = {},
): MenuRow {
  return {
    id,
    label,
    shortcut,
    danger: options.danger ?? false,
    reason: options.reason ?? null,
  }
}

/** Groups separated by dividers; empty groups leave no divider behind. */
function joinGroups(groups: readonly MenuRow[][]): MenuEntry[] {
  const entries: MenuEntry[] = []
  for (const group of groups) {
    if (group.length === 0) continue
    if (entries.length > 0) entries.push('divider')
    entries.push(...group)
  }
  return entries
}

export function menuRows(context: MenuContext): MenuEntry[] {
  const { origin, count, images, mac, offTarget } = context
  const several = count > 1
  const keys = deleteKeyHints(mac)
  // A key acts on the targets, not on an item beside them.
  const key = (shortcut: string) => (offTarget ? null : shortcut)

  const permanent = row(
    'delete',
    several
      ? `Delete ${count.toLocaleString('en')} permanently…`
      : 'Delete permanently…',
    key(keys.permanent),
    { danger: true },
  )
  const download = row(
    'download',
    several ? `Download ${plural(count, 'file')}` : 'Download',
  )

  if (origin === 'trash') {
    return joinGroups([
      [
        row(
          'restore',
          several ? `Restore ${plural(count, 'item')}` : 'Restore',
        ),
        download,
      ],
      [permanent],
    ])
  }

  const view =
    origin === 'grid' && !several
      ? [row('open', 'Open', 'Enter'), row('peek', 'Quick look', 'Space')]
      : []
  // No key for Edit details: `I` toggles the inspector rather than opening it.
  const edit = [
    row('details', 'Edit details'),
    row(
      'alt',
      several && images > 0
        ? `Edit alt text of ${plural(images, 'image')}`
        : 'Edit alt text',
      key('A'),
      { reason: images === 0 ? 'Only images have alt text' : null },
    ),
    several
      ? row('edit-image', 'Edit image', null, {
          reason: 'One image at a time',
        })
      : row('edit-image', 'Edit image', key('E')),
  ]
  const file = several
    ? [download]
    : [
        download,
        row('copy-url', 'Copy URL'),
        row('wp-admin', 'Open in wp-admin'),
      ]
  const folderName =
    context.folder === null
      ? ''
      : context.folder === ''
        ? 'this folder'
        : quoted(context.folder)
  const filing = context.folders
    ? [
        row(
          'move',
          several
            ? `Move ${plural(count, 'item')} to folder…`
            : 'Move to folder…',
          key('M'),
        ),
        ...(context.folder === null
          ? []
          : [
              row(
                'remove',
                several
                  ? `Remove ${count.toLocaleString('en')} from ${folderName}`
                  : `Remove from ${folderName}`,
              ),
            ]),
      ]
    : []
  const remove = context.toTrash
    ? [
        row(
          'trash',
          several
            ? `Move ${count.toLocaleString('en')} to Trash`
            : 'Move to Trash',
          key(keys.trash),
          { danger: true },
        ),
        permanent,
      ]
    : [permanent]
  return joinGroups([view, edit, file, filing, remove])
}

/** The menu's accessible name: the item, or how many. */
export function menuName(count: number, filename: string | null): string {
  if (count > 1) return plural(count, 'item')
  return filename ? `Item ${filename}` : 'Item'
}
