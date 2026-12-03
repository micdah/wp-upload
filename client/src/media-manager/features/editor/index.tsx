// The `editor` feature (track B1): in-place image editing (inspector.md §6).
// The shell mounts EditorOverlay; the app calls register() at start-up.
//
// This entry is in the initial chunk, so it is only wiring (D31). The
// rest is one lazy chunk (lazy.tsx), fetched when the shell mounts the
// overlay: the Edit tab's body, the canvas, and the palette commands.

import { lazy, Suspense } from 'react'
// Not from the inspector's index: many specs mock that wholesale.
import { registerEditPanel } from '../inspector/bridge'

/**
 * The Edit tab's body with `ids`, the editor layer without. As the Edit tab,
 * it suspends inside the inspector panel's own Suspense (the chunk is
 * usually in by then: the shell mounts EditorOverlay at start-up).
 */
export const EditPanel = lazy(() => import('./lazy'))

export function EditorOverlay() {
  return (
    <Suspense fallback={null}>
      <EditPanel />
    </Suspense>
  )
}

export function register(): void {
  registerEditPanel(EditPanel)
}
