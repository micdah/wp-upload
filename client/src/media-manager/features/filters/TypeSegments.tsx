// The type filter as one segmented control (M3 feel review): a radio group,
// so it reads as exclusive next to the additive toggles. Roving tabindex;
// arrows, Home and End move and select (APG radio group). They're claimed
// with preventDefault, so the keymap doesn't also move the grid's focus.

import type { KeyboardEvent } from 'react'
import { urlStore } from '../../core/url/useUrlState'
import { Count } from './Count'
import classes from './Filters.module.css'
import type { TypeChip } from './model'

const STEP: Record<string, number> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
}

export function TypeSegments({
  chips,
  loading,
}: {
  chips: TypeChip[]
  /** the counts are the previous query's: show their shapes only */
  loading: boolean
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const current = chips.findIndex((chip) => chip.active)
    const step = STEP[event.key]
    let next: number
    if (step !== undefined) {
      next = (current + step + chips.length) % chips.length
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = chips.length - 1
    } else {
      return
    }
    event.preventDefault()
    const radios =
      event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')
    radios[next]?.focus()
    urlStore().navigate({ type: chips[next]?.type ?? null })
  }
  return (
    <div
      className={classes.segments}
      role='radiogroup'
      aria-label='Type'
      onKeyDown={onKeyDown}
    >
      {chips.map((chip) => (
        // biome-ignore lint/a11y/useSemanticElements: a segment (APG radio group), not a native radio
        <button
          key={chip.label}
          type='button'
          role='radio'
          aria-checked={chip.active}
          tabIndex={chip.active ? 0 : -1}
          className={`${classes.chip} ${classes.segment}`}
          onClick={() => urlStore().navigate({ type: chip.type })}
        >
          {chip.label}
          <Count value={chip.count} loading={loading} />
        </button>
      ))}
    </div>
  )
}
