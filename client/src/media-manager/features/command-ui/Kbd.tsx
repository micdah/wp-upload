// A plain <kbd> styled with the theme's tokens: Mantine's Kbd would need all
// of its own styles overridden.

import type { ReactNode } from 'react'
import classes from './Kbd.module.css'

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className={classes.kbd}>{children}</kbd>
}

/** A chord's keys, e.g. Ctrl K or ⇧⌘K. */
export function Keys({ parts }: { parts: readonly string[] }) {
  return (
    <span className={classes.keys}>
      {parts.map((part, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a chord's parts never reorder
        <Kbd key={index}>{part}</Kbd>
      ))}
    </span>
  )
}
