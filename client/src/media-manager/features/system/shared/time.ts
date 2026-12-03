/** "14:05": the clock time in status lines ("Checked at 14:05 · …"). */
export function clockTime(date: Date): string {
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Whole seconds until `at` (never negative), for "Retrying in 15 s". */
export function secondsUntil(at: number, now: number): number {
  return Math.max(0, Math.ceil((at - now) / 1000))
}
