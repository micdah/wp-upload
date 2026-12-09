// The undo registry behind toasts: undoable toasts register an entry, so
// Ctrl/Cmd+Z undoes the latest one without relying on button labels. An entry
// lives as long as its toast is on screen, except the newest: it stays
// undoable after its toast closes, until the next undoable change replaces
// it, so Undo doesn't depend on how fast someone is.

export interface UndoEntry {
  /** The toast id. */
  key: string
  /** What is undone, e.g. "Move 3 items to Holidays". */
  label: string
  run: () => unknown
  /** Shown and announced after a successful undo. */
  done: string
}

export interface UndoRegistry {
  /** Adds an entry; one whose toast has closed gives way to it. */
  push(entry: UndoEntry): void
  remove(key: string): void
  /** Its toast closed: the newest entry stays, any other goes. */
  close(key: string): void
  /** Removes and returns the newest entry, or null. */
  takeLast(): UndoEntry | null
  /** Removes and returns the entry for `key`, or null (already undone or gone). */
  take(key: string): UndoEntry | null
  /** The newest entry, left in place. */
  last(): UndoEntry | null
  size(): number
  clear(): void
}

export function createUndoRegistry(): UndoRegistry {
  const entries: UndoEntry[] = []
  const closed = new Set<string>()
  function indexOf(key: string): number {
    return entries.findIndex((entry) => entry.key === key)
  }
  function take(key: string): UndoEntry | null {
    closed.delete(key)
    const index = indexOf(key)
    if (index === -1) {
      return null
    }
    return entries.splice(index, 1)[0] ?? null
  }
  return {
    push(entry) {
      for (const key of [...closed]) {
        take(key)
      }
      take(entry.key)
      entries.push(entry)
    },
    remove(key) {
      take(key)
    },
    close(key) {
      if (entries.at(-1)?.key === key) {
        closed.add(key)
      } else {
        take(key)
      }
    },
    takeLast() {
      const entry = entries.at(-1)
      return entry ? take(entry.key) : null
    },
    take,
    last() {
      return entries.at(-1) ?? null
    },
    size() {
      return entries.length
    },
    clear() {
      entries.length = 0
      closed.clear()
    },
  }
}
