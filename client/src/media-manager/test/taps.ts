import { DOUBLE_TAP_MS } from '../core/ui/taps'

/**
 * Resolves once the next tap can't make a double tap with the last one
 * (core/ui/taps.ts): two quick taps on a tile open detail.
 */
export function pastDoubleTap(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, DOUBLE_TAP_MS + 50))
}
