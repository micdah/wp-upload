// A menu item bound to a command (useCommand): off with the command's
// reason, and the shortcut on the right.

import { Kbd, Menu } from '@mantine/core'
import type { CSSProperties, ReactNode } from 'react'
import type { CommandState } from '../commands/useCommand'
import classes from './CommandMenuItem.module.css'
import { ReasonMenuItem } from './ReasonMenuItem'

export function CommandMenuItem({
  command,
  label,
  icon,
  shortcut = command.shortcut,
  kbd = false,
  danger = false,
  refusal = null,
  onRun,
}: {
  command: CommandState
  label: string
  icon: ReactNode
  /** Overrides the command's first shortcut (when its args pick another key). */
  shortcut?: string | null
  /** The shortcut as a key cap (the context menus) rather than plain text. */
  kbd?: boolean
  danger?: boolean
  /** Why it is off when the command itself would run (a per-item check). */
  refusal?: string | null
  /** Runs instead of the command. */
  onRun?: () => void
}) {
  const rightSection = shortcut ? (
    kbd ? (
      <Kbd size='xs'>{shortcut}</Kbd>
    ) : (
      <span className={classes.shortcut}>{shortcut}</span>
    )
  ) : undefined
  // The theme's danger colour: Mantine's red fails AA on light menus.
  const style = danger
    ? ({ '--menu-item-color': 'var(--danger)' } as CSSProperties)
    : undefined
  // Nothing to say when it isn't built: off and skipped.
  if (!command.enabled && command.code === 'not-implemented') {
    return (
      <Menu.Item
        leftSection={icon}
        rightSection={rightSection}
        style={style}
        disabled
      >
        {label}
      </Menu.Item>
    )
  }
  return (
    <ReasonMenuItem
      reason={command.enabled ? refusal : command.reason}
      leftSection={icon}
      rightSection={rightSection}
      style={style}
      onClick={onRun ?? (() => command.run())}
    >
      {label}
    </ReasonMenuItem>
  )
}
