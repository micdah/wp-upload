import { type ReactNode, useEffect, useId, useRef } from 'react'
import { PluginIcon } from '../../../core/ui/icons'
import classes from './Screens.module.css'

/**
 * The full-window card the onboarding and plugin-state screens share: the
 * plug icon and brand, a title that takes focus when it changes, and the
 * body. App shortcuts are suspended while it shows.
 */
export function SystemScreen({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const titleId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new title is a new screen
  useEffect(() => {
    titleRef.current?.focus()
  }, [title])
  return (
    <main
      className={classes.screen}
      aria-labelledby={titleId}
      data-mm-keymap-suspended=''
      data-mm-system-screen=''
    >
      <div className={classes.card}>
        <div className={classes.head}>
          <span className={classes.plug} aria-hidden>
            <PluginIcon size={24} />
          </span>
          <span className={classes.brand}>Media</span>
        </div>
        <h1 id={titleId} ref={titleRef} tabIndex={-1} className={classes.title}>
          {title}
        </h1>
        {children}
      </div>
    </main>
  )
}
