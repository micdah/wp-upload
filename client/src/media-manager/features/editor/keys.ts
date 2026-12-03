// The canvas's keys (inspector.md §6, interaction-spec §8 "Local keys").
//
// While the canvas is open, a document capture listener runs before the
// keymap's window bubble listener:
// - Mod+Z, Mod+Shift+Z and Mod+Y undo and redo the session (not core's
//   toast undo), except in a text field;
// - Enter saves, unless it activates a focused control;
// - app keys that would act on the items hidden behind the canvas (arrows,
//   X, Delete, M, A, U, Space, G, Mod+A, …) are claimed with
//   preventDefault(), which the dispatcher skips;
// - F, ?, Tab, Mod+K and Esc pass; I and E pass too and reach the core
//   store's leave guard (the discard prompt);
// - an arrow on a radio button stops there: the browser moves the radio,
//   and the grid's focus doesn't move behind the canvas.
// The crop box claims its own keys (arrows, Enter, Esc) with
// preventDefault() in its handler, like the folder tree, rather than
// [data-mm-local-keys]: the keymap's I, E, F, ? and Mod+K still work there.

import {
  type FocusContext,
  type KeyEventLike,
  keyEventElement,
  readFocusContext,
} from '../../core/keymap/dispatch'

export type CanvasKeyAction =
  | 'undo'
  | 'redo'
  | 'save'
  | 'claim'
  | 'stop'
  | 'pass'

export interface CanvasKeyTarget extends FocusContext {
  radio: boolean
  cropBox: boolean
}

const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])
/** Keys that do something harmless or wanted while the canvas is open. */
const PASSING = new Set([
  'Tab',
  'Escape',
  'f',
  '?',
  'i',
  'e',
  'Shift',
  'Control',
  'Meta',
  'Alt',
  'AltGraph',
  'CapsLock',
])

export function canvasKeyAction(
  event: KeyEventLike,
  target: CanvasKeyTarget,
): CanvasKeyAction {
  if (event.defaultPrevented || event.isComposing || event.altKey) {
    return 'pass'
  }
  if (target.modal || target.popup || target.suspended) {
    return 'pass'
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  const mod = event.ctrlKey || event.metaKey
  if (mod) {
    if (target.textField) {
      return 'pass'
    }
    if (key === 'z') {
      return event.shiftKey ? 'redo' : 'undo'
    }
    if (key === 'y') {
      return 'redo'
    }
    return key === 'a' ? 'claim' : 'pass'
  }
  const cropKey =
    target.cropBox && (ARROWS.has(key) || key === 'Enter' || key === 'Escape')
  if (target.textField || cropKey || PASSING.has(key)) {
    return 'pass'
  }
  if (target.localKeys) {
    return 'pass'
  }
  if (ARROWS.has(key) && target.radio) {
    return 'stop'
  }
  if (key === 'Enter') {
    return target.control ? 'pass' : 'save'
  }
  if (key === ' ' && target.control) {
    return 'pass'
  }
  return 'claim'
}

export function readCanvasKeyTarget(
  target: EventTarget | null,
): CanvasKeyTarget {
  const element = keyEventElement(target)
  return {
    ...readFocusContext(target),
    radio: element?.matches('input[type="radio"], [role="radio"]') ?? false,
    cropBox: Boolean(element?.closest('[data-mm-crop]')),
  }
}

export interface CanvasKeyHandlers {
  undo(): void
  redo(): void
  save(): void
}

/** Installs the capture listener; returns its removal. */
export function installCanvasKeys(handlers: CanvasKeyHandlers): () => void {
  const listener = (event: KeyboardEvent) => {
    const action = canvasKeyAction(event, readCanvasKeyTarget(event.target))
    switch (action) {
      case 'pass':
        return
      case 'stop':
        event.stopPropagation()
        return
      case 'claim':
        event.preventDefault()
        return
      default:
        event.preventDefault()
        handlers[action]()
    }
  }
  document.addEventListener('keydown', listener, true)
  return () => document.removeEventListener('keydown', listener, true)
}
