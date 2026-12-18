import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeAnnouncements } from './announce'
import {
  canUndo,
  lastUndoLabel,
  setToastBackendForTesting,
  type ToastBackend,
  toast,
  undoLast,
} from './toast'
import { createUndoRegistry } from './undoRegistry'

describe('undo registry', () => {
  it('takes the newest entry first, and each entry once', () => {
    const registry = createUndoRegistry()
    registry.push({ key: 'a', label: 'A', run: () => {}, done: 'Undone' })
    registry.push({ key: 'b', label: 'B', run: () => {}, done: 'Undone' })
    expect(registry.takeLast()?.key).toBe('b')
    expect(registry.take('b')).toBeNull()
    expect(registry.take('a')?.key).toBe('a')
    expect(registry.takeLast()).toBeNull()
  })

  it('keeps the newest entry after its toast closes, until the next one', () => {
    const registry = createUndoRegistry()
    const entry = (key: string) => ({
      key,
      label: key,
      run: () => {},
      done: 'Undone',
    })
    registry.push(entry('a'))
    registry.push(entry('b'))
    registry.close('a')
    registry.close('b')
    expect(registry.size()).toBe(1)
    expect(registry.last()?.key).toBe('b')
    registry.push(entry('c'))
    expect(registry.size()).toBe(1)
    expect(registry.takeLast()?.key).toBe('c')
    expect(registry.takeLast()).toBeNull()
  })

  it('re-pushing a key moves it to the top', () => {
    const registry = createUndoRegistry()
    registry.push({ key: 'a', label: 'A', run: () => {}, done: 'Undone' })
    registry.push({ key: 'b', label: 'B', run: () => {}, done: 'Undone' })
    registry.push({ key: 'a', label: 'A again', run: () => {}, done: 'Undone' })
    expect(registry.size()).toBe(2)
    expect(registry.takeLast()?.label).toBe('A again')
  })
})

describe('toast() and undoLast()', () => {
  let shown: Map<string, Parameters<ToastBackend['show']>[0]>
  let spoken: string[]
  let unsubscribe: () => void

  beforeEach(() => {
    shown = new Map()
    spoken = []
    setToastBackendForTesting({
      show: (notification) => {
        shown.set(notification.id, notification)
      },
      hide: (id) => {
        const notification = shown.get(id)
        shown.delete(id)
        notification?.onClose()
      },
    })
    unsubscribe = subscribeAnnouncements((message) => spoken.push(message))
  })

  afterEach(() => {
    unsubscribe()
    setToastBackendForTesting(null)
  })

  it('announces every toast once, through the live region', () => {
    toast({ message: 'Saved' })
    expect(spoken).toEqual(['Saved'])
    const notification = [...shown.values()][0]
    expect(notification?.role).toBe('group')
    expect(notification?.autoClose).toBe(4000)
  })

  it('errors stay until closed', () => {
    toast({ message: 'Failed', tone: 'error' })
    expect([...shown.values()][0]?.autoClose).toBe(false)
  })

  it('Ctrl/Cmd+Z undoes the newest undoable toast, once', async () => {
    const first = vi.fn()
    const second = vi.fn()
    toast({ message: 'Moved 3 items', undo: { run: first } })
    toast({ message: 'Plain info' })
    toast({
      message: 'Renamed folder',
      undo: { run: second, done: 'Rename undone' },
    })
    expect(await undoLast()).toBe(true)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
    expect(spoken.at(-1)).toBe('Rename undone')
    expect(await undoLast()).toBe(true)
    expect(first).toHaveBeenCalledTimes(1)
    expect(await undoLast()).toBe(false)
  })

  it('the newest change stays undoable after its toast closes, until the next undoable change', async () => {
    const older = vi.fn()
    const newest = vi.fn()
    const first = toast({ message: 'Moved', undo: { run: older } })
    const second = toast({
      message: 'Renamed folder',
      undo: { run: newest, done: 'Rename undone' },
    })
    first.close()
    second.close()
    expect(canUndo()).toBe(true)
    expect(lastUndoLabel()).toBe('Renamed folder')
    expect(await undoLast()).toBe(true)
    expect(newest).toHaveBeenCalledTimes(1)
    expect(spoken.at(-1)).toBe('Rename undone')
    // The older one's toast closed while a newer change was there.
    expect(await undoLast()).toBe(false)
    expect(older).not.toHaveBeenCalled()

    const replaced = vi.fn()
    toast({ message: 'Moved again', undo: { run: replaced } }).close()
    toast({ message: 'Deleted', undo: { run: () => {} } })
    expect(lastUndoLabel()).toBe('Deleted')
    expect(await undoLast()).toBe(true)
    expect(await undoLast()).toBe(false)
    expect(replaced).not.toHaveBeenCalled()
  })

  it('a failed undo says so', async () => {
    toast({
      message: 'Moved',
      undo: { run: () => Promise.reject(new Error('Network down')) },
    })
    expect(await undoLast()).toBe(false)
    expect(spoken.at(-1)).toBe("Couldn't undo: Network down")
  })
})
