// A count in a chip, segment or menu item. While it loads, a skeleton as
// wide as the last known number (or two digits): never a stale count, and
// the control keeps its width (system.md §3).

import classes from './Filters.module.css'

export function Count({
  value,
  loading = false,
  className = classes.count,
}: {
  value: number | null
  loading?: boolean
  className?: string
}) {
  const text = value === null ? null : value.toLocaleString('en')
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
  return (
    <span className={className} data-mm-count=''>
      {text}
    </span>
  )
}
