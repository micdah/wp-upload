// Two taps that make a double tap (a finger or a pen): the stage's zoom
// toggle and the grid's two-tap open use the same rule.

/** Two taps this close in time (ms) and place (px) are a double tap. */
export const DOUBLE_TAP_MS = 300
export const DOUBLE_TAP_PX = 30

export interface TapSample {
  x: number
  y: number
  /** milliseconds */
  t: number
}

/** Whether `tap` follows `previous` closely enough to be a double tap. */
export function isDoubleTap(
  previous: TapSample | null,
  tap: TapSample,
): boolean {
  if (!previous) return false
  const dt = tap.t - previous.t
  return (
    dt >= 0 &&
    dt <= DOUBLE_TAP_MS &&
    Math.hypot(tap.x - previous.x, tap.y - previous.y) <= DOUBLE_TAP_PX
  )
}
