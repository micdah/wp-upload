// The Info panel's actions row (inspector.md §2 "One item" item 6 and
// "Several items"): buttons bound to commands other features implement.
// A command nobody implements yet, or one that can't run now, renders
// disabled with its reason.
//
// Disabled is `aria-disabled`, not the `disabled` attribute (as in
// shell/CommandButton.tsx): the button stays focusable, so its tooltip and
// description with the reason stay reachable; a click does nothing.

import { Button, Tooltip } from '@mantine/core'
import { type ReactNode, useId } from 'react'
import type {
  LibraryItemFull,
  LibraryItemTile,
} from '../../../../../../shared/library-api'
import type { CommandArgs, CommandName } from '../../../core/commands/registry'
import { useCommand } from '../../../core/commands/useCommand'
import { useCan } from '../../../core/perms'
import {
  CropIcon,
  DeleteIcon,
  DownloadIcon,
  FolderIcon,
  UndoIcon,
} from '../../../core/ui/icons'
import { noSelectProps } from '../../../core/ui/noSelect'
import { DeleteButton } from '../../trash/DeleteButton'
import classes from './Sections.module.css'

interface ActionButtonProps<K extends CommandName> {
  command: K
  args?: CommandArgs<K>[0]
  icon: ReactNode
  /** Overrides the command's label. */
  label?: string
  /** The quiet danger style (Delete). */
  danger?: boolean
  /** A reason to refuse besides the command's own (a permission check). */
  denial?: string | null
  /** Shows the command's shortcut as a key cap. */
  showShortcut?: boolean
}

/** A single printable key, the only form `aria-keyshortcuts` gets here. */
const PLAIN_KEY = /^[A-Z0-9]$/

function ActionButton<K extends CommandName>({
  command,
  args,
  icon,
  label,
  danger = false,
  denial = null,
  showShortcut = false,
}: ActionButtonProps<K>) {
  const state = useCommand(command, ...([args] as CommandArgs<K>))
  const reasonId = useId()
  const name = label ?? state.label
  const reason = denial ?? (state.enabled ? null : state.reason)
  const enabled = reason === null
  const shortcut = showShortcut ? state.shortcut : null
  return (
    <>
      <Tooltip
        label={reason ?? name}
        disabled={enabled}
        openDelay={400}
        withinPortal
        events={{ hover: true, focus: true, touch: false }}
      >
        <Button
          type='button'
          size='xs'
          variant={danger ? 'subtle' : 'default'}
          color={danger ? 'red' : undefined}
          className={classes.action}
          leftSection={icon}
          rightSection={
            shortcut ? (
              <kbd aria-hidden className={classes.kbd}>
                {shortcut}
              </kbd>
            ) : undefined
          }
          aria-keyshortcuts={
            shortcut && PLAIN_KEY.test(shortcut) ? shortcut : undefined
          }
          aria-disabled={!enabled || undefined}
          data-disabled={!enabled || undefined}
          aria-describedby={enabled ? undefined : reasonId}
          data-command={command}
          onClick={() => {
            if (enabled) {
              state.run()
            }
          }}
        >
          {name}
        </Button>
      </Tooltip>
      {/* Outside the button, so the reason isn't part of its name. */}
      {!enabled && (
        <span id={reasonId} className={classes.srOnly}>
          {reason}
        </span>
      )}
    </>
  )
}

const ICON_SIZE = 16

function Icon({ of: Of }: { of: typeof CropIcon }) {
  return <Of size={ICON_SIZE} aria-hidden className={classes.decor} />
}

/**
 * Delete through B3's DeleteButton: a menu inside a folder (Move to Trash or
 * Delete permanently…, and Remove from folder), straight to the first elsewhere.
 */
function DeleteAction() {
  const reasonId = useId()
  return (
    <DeleteButton
      after={(trigger) =>
        // Outside the button, so the reason isn't part of its name.
        trigger.enabled ? null : (
          <span id={reasonId} className={classes.srOnly}>
            {trigger.reason}
          </span>
        )
      }
    >
      {(trigger) => (
        <Tooltip
          label={trigger.reason ?? 'Delete'}
          disabled={trigger.enabled}
          openDelay={400}
          withinPortal
          events={{ hover: true, focus: true, touch: false }}
        >
          {trigger.target(
            <Button
              type='button'
              size='xs'
              variant='subtle'
              color='red'
              className={classes.action}
              leftSection={<Icon of={DeleteIcon} />}
              aria-disabled={!trigger.enabled || undefined}
              data-disabled={!trigger.enabled || undefined}
              aria-describedby={trigger.enabled ? undefined : reasonId}
              data-command='items.delete'
              {...trigger.buttonProps}
            >
              Delete
            </Button>,
          )}
        </Tooltip>
      )}
    </DeleteButton>
  )
}

/** D79: a trashed item (or batch) only offers Restore and Delete permanently. */
function TrashActions({ ids, testId }: { ids?: number[]; testId: string }) {
  return (
    <div className={classes.actions} data-testid={testId} {...noSelectProps}>
      <ActionButton
        command='trash.restore'
        args={ids ? { ids } : undefined}
        icon={<Icon of={UndoIcon} />}
        label='Restore'
      />
      <ActionButton
        command='items.delete'
        args={ids ? { permanent: true, ids } : { permanent: true }}
        icon={<Icon of={DeleteIcon} />}
        label='Delete permanently'
        danger
      />
    </div>
  )
}

export interface ItemActionsProps {
  item: LibraryItemFull | LibraryItemTile
}

/**
 * One item: Edit image `E` (raster images), Download, Delete (hidden when
 * the user may not delete the item). In the Trash: Restore and Delete
 * permanently (D79).
 */
export function ItemActions({ item }: ItemActionsProps) {
  const editImage = useCan('edit-image', item)
  if (item.trash) {
    return item.perms.delete ? (
      <TrashActions ids={[item.id]} testId='item-actions' />
    ) : null
  }
  return (
    <div
      className={classes.actions}
      data-testid='item-actions'
      {...noSelectProps}
    >
      {item.kind === 'image' && (
        <ActionButton
          command='inspector.edit-image'
          icon={<Icon of={CropIcon} />}
          label='Edit image'
          denial={editImage.ok ? null : editImage.reason}
          showShortcut
        />
      )}
      <ActionButton
        command='items.download'
        icon={<Icon of={DownloadIcon} />}
        label='Download'
      />
      {item.perms.delete && <DeleteAction />}
    </div>
  )
}

export interface BatchActionsProps {
  /** Show Delete: false when the user may delete none of the items. */
  deletable?: boolean
  /** The items are in the Trash: Restore and Delete permanently (D79). */
  trashed?: boolean
}

/** Several items: Move to folder, Download, Delete. */
export function BatchActions({
  deletable = true,
  trashed = false,
}: BatchActionsProps) {
  if (trashed) {
    return deletable ? <TrashActions testId='batch-actions' /> : null
  }
  return (
    <div
      className={classes.actions}
      data-testid='batch-actions'
      {...noSelectProps}
    >
      <ActionButton
        command='folders.move-to'
        icon={<Icon of={FolderIcon} />}
        label='Move to folder'
      />
      <ActionButton
        command='items.download'
        icon={<Icon of={DownloadIcon} />}
        label='Download'
      />
      {deletable && <DeleteAction />}
    </div>
  )
}
