// The editor's own state, shared by the Edit panel and the canvas (both
// lazy): the editing session of the one image the Edit tab shows, its save
// status, and the file maintenance tasks running in place of their buttons.

import { createStore, useStore } from 'zustand'
import type {
  LibraryItemFull,
  LibraryItemTile,
} from '../../../../../shared/library-api'
import { withVersion } from '../../core/collection/renditions'
import type { InspectorTab } from '../../core/state/store'
import { createSession, type Session } from './session'

/** The ≤ 1536 px rendition the canvas shows. */
export const PREVIEW_MAX_PX = 1536

export interface SaveError {
  /** failed: Retry; stale and lost: Start over; both: Keep editing */
  kind: 'failed' | 'stale' | 'lost'
  title: string
  message: string
}

export interface EditorState {
  itemId: number | null
  title: string
  filename: string
  mime: string
  /** The item's `modifiedAt` when the session started (`expectedModified`). */
  base: string
  /** imageVersion() of the item when the session started. */
  image: string
  preview: string
  session: Session | null
  status: 'idle' | 'saving' | 'error'
  /** 0–1 while a save reports progress; null: indeterminate. */
  progress: number | null
  error: SaveError | null
  /** The GIF warning was confirmed for this session. */
  gifConfirmed: boolean
  /** Where Save and Cancel go back to. */
  returnTab: InspectorTab
  /** Bumped per session, so late answers of an old one are dropped. */
  token: number
}

/** A maintenance job in place of its button (regenerate, restore, replace). */
export interface Task {
  key: string
  kind: 'regenerate' | 'restore' | 'replace'
  ids: readonly number[]
  label: string
  /** null: indeterminate */
  done: number | null
  total: number | null
}

interface TasksState {
  tasks: readonly Task[]
}

const INITIAL: EditorState = {
  itemId: null,
  title: '',
  filename: '',
  mime: '',
  base: '',
  image: '',
  preview: '',
  session: null,
  status: 'idle',
  progress: null,
  error: null,
  gifConfirmed: false,
  returnTab: 'info',
  token: 0,
}

export const editorStore = createStore<EditorState>()(() => ({ ...INITIAL }))
export const tasksStore = createStore<TasksState>()(() => ({ tasks: [] }))

export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(editorStore, selector)
}

export function useTasks<T>(selector: (state: TasksState) => T): T {
  return useStore(tasksStore, selector)
}

/** The largest uncropped rendition of at most PREVIEW_MAX_PX a side. */
export function previewUrl(item: LibraryItemTile | LibraryItemFull): string {
  const fitting = item.srcset.filter(
    (source) => Math.max(source.width, source.height) <= PREVIEW_MAX_PX,
  )
  const source = fitting.at(-1) ?? item.srcset[0]
  return withVersion(source?.url ?? item.url, item.modifiedAt)
}

/**
 * What identifies the image's pixels. Metadata saves change `modifiedAt`
 * but leave this alone.
 */
export function imageVersion(item: LibraryItemFull): string {
  return JSON.stringify([
    item.url,
    item.width,
    item.height,
    item.filesize,
    item.edited,
    item.editedAt,
  ])
}

/** Starts (or restarts) the session of an item, untouched. */
export function beginSession(
  item: LibraryItemFull,
  returnTab: InspectorTab,
): void {
  const previous = editorStore.getState()
  editorStore.setState({
    ...INITIAL,
    itemId: item.id,
    title: item.title || item.filename,
    filename: item.filename,
    mime: item.mime,
    base: item.modifiedAt,
    image: imageVersion(item),
    preview: previewUrl(item),
    session: createSession(item.width, item.height),
    returnTab,
    token: previous.token + 1,
    // A restart of the same image keeps the GIF answer.
    gifConfirmed: previous.itemId === item.id && previous.gifConfirmed,
  })
}

export function clearSession(): void {
  editorStore.setState({ ...INITIAL, token: editorStore.getState().token + 1 })
}

let flushHook: (() => void) | null = null
let flushing = false

/** The canvas's pending key nudge, committed before any other change. */
export function setFlushHook(hook: (() => void) | null): void {
  flushHook = hook
}

/** Applies a session operation (rotate, a ratio, …). */
export function updateSession(change: (session: Session) => Session): void {
  if (flushHook && !flushing) {
    flushing = true
    try {
      flushHook()
    } finally {
      flushing = false
    }
  }
  const { session } = editorStore.getState()
  if (session) {
    const next = change(session)
    if (next !== session) {
      editorStore.setState({ session: next })
    }
  }
}

export function startTask(task: Omit<Task, 'key'>): string {
  const key = `${task.kind}:${task.ids.join(',')}:${Date.now()}`
  tasksStore.setState(({ tasks }) => ({ tasks: [...tasks, { ...task, key }] }))
  return key
}

export function updateTask(key: string, patch: Partial<Task>): void {
  tasksStore.setState(({ tasks }) => ({
    tasks: tasks.map((task) =>
      task.key === key ? { ...task, ...patch } : task,
    ),
  }))
}

export function endTask(key: string): void {
  tasksStore.setState(({ tasks }) => ({
    tasks: tasks.filter((task) => task.key !== key),
  }))
}

/** The running task that covers this item, if any. */
export function taskFor(
  tasks: readonly Task[],
  ids: readonly number[],
): Task | null {
  const wanted = new Set(ids)
  return (
    tasks.find(
      (task) =>
        task.ids.length === ids.length &&
        task.ids.every((id) => wanted.has(id)),
    ) ??
    tasks.find(
      (task) => ids.length === 1 && task.ids.includes(ids[0] as number),
    ) ??
    null
  )
}

/** A logout: everything goes. */
export function resetEditor(): void {
  clearSession()
  tasksStore.setState({ tasks: [] })
}
