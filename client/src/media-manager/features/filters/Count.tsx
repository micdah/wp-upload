// A count in a chip, segment or menu item. While it loads, a skeleton as
// wide as the last known number (or two digits): never a stale count, and
// the control keeps its width.

import classes from './Filters.module.css'
import { compactCount } from './model'

export function Count({
  value,
  loading = false,
  compact = false,
  className = classes.count,
}: {
  value: number | null
  loading?: boolean
  /** Large counts shortened (`48.2k`); the exact one stays in the name. */
  compact?: boolean
  className?: string
}) {
  const exact = value === null ? null : value.toLocaleString('en')
  const text =
    value === null ? null : compact ? compactCount(value) : (exact as string)
  if (loading || text === null) {
    return (
      <span
        className={`${className} ${classes.countSkeleton}`}
        style={{ width: `${text?.length ?? 2}ch` }}
        aria-hidden
        data-mm-count-skeleton=''
      />
    )
  }
  if (text !== exact) {
    return (
      <span
        className={`${className} ${classes.compact}`}
        data-mm-count=''
        title={exact ?? undefined}
      >
        <span aria-hidden>{text}</span>
        <span className={classes.visuallyHidden}>{exact}</span>
      </span>
    )
  }
  return (
    <span className={className} data-mm-count=''>
      {text}
    </span>
  )
}
