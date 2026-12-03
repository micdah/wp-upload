import { ActionIcon } from '@mantine/core'
import { type ReactNode, useRef } from 'react'
import { CloseIcon } from '../../../core/ui/icons'
import classes from './Banners.module.css'
import { BANNER_ATTRIBUTE, bannerId, focusAfterDismiss } from './focus'

export interface BannerProps {
  /** `warn`: amber (offline); `neutral`: quiet (update, Author). */
  tone: 'warn' | 'neutral'
  icon: ReactNode
  /** The region's name. */
  label: string
  /** A key for tests and styles (`data-mm-banner`). */
  kind: string
  children: ReactNode
  actions?: ReactNode
  /** Shows a dismiss button; focus moves on to the next banner or the grid. */
  onDismiss?: () => void
  dismissLabel?: string
}

/** One banner in the banners row (prototype `.mm-banner`). */
export function Banner({
  tone,
  icon,
  label,
  kind,
  children,
  actions,
  onDismiss,
  dismissLabel = 'Dismiss',
}: BannerProps) {
  const ref = useRef<HTMLElement>(null)
  const dismiss = () => {
    const refocus = focusAfterDismiss(ref.current)
    onDismiss?.()
    requestAnimationFrame(refocus)
  }
  return (
    <section
      ref={ref}
      id={bannerId(kind)}
      className={classes.banner}
      data-tone={tone}
      aria-label={label}
      {...{ [BANNER_ATTRIBUTE]: kind }}
    >
      <span className={classes.icon} aria-hidden>
        {icon}
      </span>
      <div className={classes.body}>{children}</div>
      {(actions || onDismiss) && (
        <div className={classes.actions} data-mm-no-select=''>
          {actions}
          {onDismiss && (
            <ActionIcon
              variant='subtle'
              color='gray'
              size='md'
              aria-label={dismissLabel}
              onClick={dismiss}
              className={classes.dismiss}
            >
              <CloseIcon size={16} aria-hidden />
            </ActionIcon>
          )}
        </div>
      )}
    </section>
  )
}
