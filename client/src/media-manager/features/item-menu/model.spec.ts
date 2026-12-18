import { describe, expect, it } from 'vitest'
import { type MenuContext, menuName, menuRows } from './model'

const ONE: MenuContext = {
  origin: 'grid',
  count: 1,
  images: 1,
  folders: true,
  folder: null,
  toTrash: true,
  offTarget: false,
  mac: false,
}

/** "label [key] (reason)" per row, `-` per divider. */
function lines(context: Partial<MenuContext>): string[] {
  return menuRows({ ...ONE, ...context }).map((entry) =>
    entry === 'divider'
      ? '-'
      : [
          entry.label,
          entry.shortcut && `[${entry.shortcut}]`,
          entry.reason && `(${entry.reason})`,
        ]
          .filter(Boolean)
          .join(' '),
  )
}

describe('menuRows', () => {
  it('one item in the grid: view, edit, file, folder and delete groups', () => {
    expect(lines({ folder: 'Spring campaign' })).toEqual([
      'Open [Enter]',
      'Quick look [Space]',
      '-',
      'Edit details',
      'Edit alt text [A]',
      'Edit image [E]',
      '-',
      'Download',
      'Copy URL',
      'Open in wp-admin',
      '-',
      'Move to folder… [M]',
      'Remove from “Spring campaign”',
      '-',
      'Move to Trash [Del]',
      'Delete permanently… [Shift+Del]',
    ])
  })

  it('a selection: counts in the labels, no single-item rows, Edit image off', () => {
    expect(lines({ count: 3, images: 2, folder: 'Spring campaign' })).toEqual([
      'Edit details',
      'Edit alt text of 2 images [A]',
      'Edit image (One image at a time)',
      '-',
      'Download 3 files',
      '-',
      'Move 3 items to folder… [M]',
      'Remove 3 from “Spring campaign”',
      '-',
      'Move 3 to Trash [Del]',
      'Delete 3 permanently… [Shift+Del]',
    ])
  })

  it('detail: the same rows without Open and Quick look', () => {
    const rows = lines({ origin: 'detail' })
    expect(rows.slice(0, 4)).toEqual([
      'Edit details',
      'Edit alt text [A]',
      'Edit image [E]',
      '-',
    ])
    expect(rows).not.toContain('Open [Enter]')
  })

  it('a filmstrip cell: the same rows as the stage', () => {
    expect(lines({ origin: 'filmstrip' })).toEqual(lines({ origin: 'detail' }))
  })

  it('the Trash: Restore, Download and Delete permanently', () => {
    expect(lines({ origin: 'trash', toTrash: false })).toEqual([
      'Restore',
      'Download',
      '-',
      'Delete permanently… [Shift+Del]',
    ])
    expect(lines({ origin: 'trash', count: 4, toTrash: false })).toEqual([
      'Restore 4 items',
      'Download 4 files',
      '-',
      'Delete 4 permanently… [Shift+Del]',
    ])
  })

  it('alt text only for images', () => {
    expect(lines({ images: 0 })).toContain(
      'Edit alt text [A] (Only images have alt text)',
    )
    expect(lines({ count: 2, images: 0 })).toContain(
      'Edit alt text [A] (Only images have alt text)',
    )
  })

  it('the folder rows: Remove only inside a folder, neither without FileBird', () => {
    expect(lines({})).toContain('Move to folder… [M]')
    expect(lines({}).some((line) => line.startsWith('Remove'))).toBe(false)
    expect(lines({ folder: '' })).toContain('Remove from this folder')
    const none = lines({ folders: false })
    expect(none.some((line) => /folder/i.test(line))).toBe(false)
    // No empty group, so no double divider.
    expect(none.join('|')).not.toContain('-|-')
  })

  it('with the Trash off, only Delete permanently', () => {
    const rows = lines({ toTrash: false })
    expect(rows.at(-1)).toBe('Delete permanently… [Shift+Del]')
    expect(rows.some((line) => line.startsWith('Move to Trash'))).toBe(false)
  })

  it('outside a selection: hides the keys that act on the selection, keeps Enter and Space', () => {
    expect(lines({ offTarget: true, folder: 'Spring' })).toEqual([
      'Open [Enter]',
      'Quick look [Space]',
      '-',
      'Edit details',
      'Edit alt text',
      'Edit image',
      '-',
      'Download',
      'Copy URL',
      'Open in wp-admin',
      '-',
      'Move to folder…',
      'Remove from “Spring”',
      '-',
      'Move to Trash',
      'Delete permanently…',
    ])
  })

  it('Mac delete keys', () => {
    expect(lines({ mac: true }).slice(-2)).toEqual([
      'Move to Trash [⌫]',
      'Delete permanently… [⇧⌫]',
    ])
  })
})

describe('menuName', () => {
  it('names the item, or counts', () => {
    expect(menuName(1, 'beach.jpg')).toBe('Item beach.jpg')
    expect(menuName(3, null)).toBe('3 items')
    expect(menuName(1, null)).toBe('Item')
  })
})
