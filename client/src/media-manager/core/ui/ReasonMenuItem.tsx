// A menu item that can be off for a reason. Off, it stays in the arrow-key
// order (Mantine's `disabled` would skip it, so its reason would never be
// heard): `aria-disabled`, a click or Enter does nothing and keeps the menu
// open, and the reason under the label is its description, not its name.

import { Menu } from '@mantine/core'
import { type CSSProperties, type ReactNode, useId } from 'react'
import classes from './ReasonMenuItem.module.css'

export function ReasonMenuItem({
  reason,
  onClick,
  leftSection,
  rightSection,
  style,
  className,
  children,
}: {
  /** Why it is off; null when it can run. */
  reason: string | null
  onClick: () => void
  leftSection?: ReactNode
  rightSection?: ReactNode
  style?: CSSProperties
  className?: string
  children: ReactNode
}) {
  const reasonId = useId()
  const off = reason !== null
  return (
    <Menu.Item
      leftSection={leftSection}
      rightSection={rightSection}
      style={style}
      className={off ? `${className ?? ''} ${classes.off}` : className}
      aria-disabled={off || undefined}
      aria-describedby={off ? reasonId : undefined}
      closeMenuOnClick={!off}
      onClick={off ? undefined : onClick}
    >
      {children}
      {off && (
        <span id={reasonId} className={classes.reason} aria-hidden>
          {reason}
        </span>
      )}
    </Menu.Item>
  )
}
