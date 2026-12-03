// The mouse's Delete (system.md §2 "Mouse"): inside a folder, the selection
// bar's and the inspector's Delete open a small menu with both choices and
// their keys, "Remove from “Spring campaign”" (Del) and "Move to Trash" or
// "Delete permanently…" (Shift+Del); outside a folder it deletes from the
// library at once. The caller renders its own button through `children`.
//
// Only lazy chunks import this file (SelectionActions, the inspector), so
// the menu never reaches the initial chunk. Import it directly, not through
// the feature's index.

import { Menu } from '@mantine/core'
import { type ReactElement, type ReactNode, useState } from 'react'
import { type CommandState, useCommand } from '../../core/commands/useCommand'
import { useFolderTree } from '../../core/data/folderTree'
import { isMacPlatform } from '../../core/keymap/bindings'
import { useKeyLayer } from '../../core/keymap/layers'
import { useCore } from '../../core/state'
import { DeleteIcon, FolderIcon } from '../../core/ui/icons'
import { useUrlState } from '../../core/url/useUrlState'
import classes from './DeleteButton.module.css'
import { quoted } from './model'

export interface DeleteTrigger {
  enabled: boolean
  /** why it is disabled, for the tooltip */
  reason: string | null
  /** whether a click opens the menu (the click is the menu's then) */
  menu: boolean
  /**
   * Spread on the button: the click outside a folder. Inside one it has no
   * `onClick` at all, as an explicit `undefined` would replace the menu
   * toggle that Menu.Target hands down through the Tooltip.
   */
  buttonProps: { onClick?: () => void }
  /**
   * Wraps the button itself (inside the caller's Tooltip): in a folder it is
   * the menu's target, so aria-haspopup and the toggle land on the button,
   * not on the Tooltip.
   */
  target: (button: ReactElement) => ReactElement
}

const asIs = (button: ReactElement) => button
const menuTarget = (button: ReactElement) => <Menu.Target>{button}</Menu.Target>

/** The keys the menu names: the Mac keyboard's ⌫ (D81), else Del. */
function keyHints(): { plain: string; shift: string } {
  return isMacPlatform()
    ? { plain: '⌫', shift: '⇧⌫' }
    : { plain: 'Del', shift: 'Shift+Del' }
}

export function DeleteButton({
  children,
  after,
}: {
  children: (trigger: DeleteTrigger) => ReactElement
  /** Rendered after the button, outside the menu (a reason's description). */
  after?: (trigger: DeleteTrigger) => ReactNode
}) {
  const folder = useUrlState((state) =>
    typeof state.folder === 'number' && state.folder > 0 ? state.folder : null,
  )
  const library = useCommand('items.delete', { fromLibrary: true })
  const remove = useCommand('folders.remove-from-folder')
  const enabled =
    folder === null ? library.enabled : library.enabled || remove.enabled
  const trigger: DeleteTrigger = {
    enabled,
    reason: enabled ? null : library.reason,
    menu: folder !== null,
    buttonProps: folder === null ? { onClick: library.run } : {},
    target: folder === null ? asIs : menuTarget,
  }
  return (
    <>
      {folder === null ? (
        children(trigger)
      ) : (
        <DeleteMenu
          folder={folder}
          trigger={trigger}
          library={library}
          remove={remove}
        >
          {children}
        </DeleteMenu>
      )}
      {after?.(trigger)}
    </>
  )
}

function DeleteMenu({
  folder,
  trigger,
  library,
  remove,
  children,
}: {
  folder: number
  trigger: DeleteTrigger
  library: CommandState
  remove: CommandState
  children: (trigger: DeleteTrigger) => ReactElement
}) {
  const trashOn = useCore((state) =>
    Boolean(state.bootstrap?.site?.trash.enabled),
  )
  const { data: tree } = useFolderTree()
  const name = tree?.folders.find((entry) => entry.id === folder)?.name
  const enabled = trigger.enabled
  const [opened, setOpened] = useState(false)
  // Esc while focus is still on the trigger closes the menu (A2's deviation).
  useKeyLayer('delete-menu', () => setOpened(false), opened)
  const keys = keyHints()
  return (
    // No initial-focus placeholder (axe aria-required-children); focus goes
    // to the first item.
    <Menu
      opened={opened}
      onChange={(next) => setOpened(next && enabled)}
      position='bottom-end'
      withinPortal
      withInitialFocusPlaceholder={false}
      returnFocus
    >
      {children(trigger)}
      <Menu.Dropdown data-testid='delete-menu' data-mm-delete-menu=''>
        <Menu.Item
          leftSection={<FolderIcon size={16} aria-hidden />}
          rightSection={
            <kbd aria-hidden className={classes.shortcut}>
              {keys.plain}
            </kbd>
          }
          disabled={!remove.enabled}
          onClick={() => remove.run()}
        >
          Remove from {name ? quoted(name) : 'this folder'}
        </Menu.Item>
        <Menu.Item
          // The theme's danger colour: Mantine's red fails AA on light menus.
          className={classes.danger}
          leftSection={<DeleteIcon size={16} aria-hidden />}
          rightSection={
            <kbd aria-hidden className={classes.shortcut}>
              {keys.shift}
            </kbd>
          }
          disabled={!library.enabled}
          onClick={() => library.run()}
        >
          {trashOn ? 'Move to Trash' : 'Delete permanently…'}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
}
