// Focus return for the sheet and the palette. Closing unmounts the Modal at
// once, so Mantine's own returnFocus never runs (spike C4); as in the Move to…
// dialog, focus goes back to what had it before the dialog opened, in the
// next frame, unless something else took it meanwhile.

/** The focused element, or null when nothing (or the page body) is. */
export function focusedElement(): HTMLElement | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) {
    return null
  }
  return active
}

/**
 * After React has unmounted the dialog (its update is already queued as a
 * microtask), focus `opener` again if focus is nowhere, then run `then`
 * (the palette's choice, so it sees the app as the user left it). A
 * microtask, not a frame: it stays inside the key's or tap's user gesture,
 * which WebKit needs to open a file picker (Upload files).
 */
export function returnFocusLater(
  opener: HTMLElement | null,
  then?: () => void,
): void {
  queueMicrotask(() => {
    if (focusedElement() === null && opener?.isConnected) {
      opener.focus({ preventScroll: true })
    }
    then?.()
  })
}

/** Ctrl+K, or ⌘K on a Mac: the palette's own key. */
export function isPaletteKey(event: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}): boolean {
  return (
    event.key.toLowerCase() === 'k' &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey
  )
}
