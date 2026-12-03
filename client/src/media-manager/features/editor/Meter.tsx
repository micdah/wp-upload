// A thin progress bar: determinate (0–1) or indeterminate (null).

import classes from './Meter.module.css'

export function Meter({
  value,
  label,
}: {
  value: number | null
  label: string
}) {
  return (
    <div
      className={classes.meter}
      role='progressbar'
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      data-indeterminate={value === null || undefined}
      style={{ '--value': value ?? 0 } as React.CSSProperties}
    >
      <span className={classes.fill} />
    </div>
  )
}
