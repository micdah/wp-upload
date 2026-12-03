import { describe, expect, it } from 'vitest'
import { NO_CONTEXT } from '../../core/keymap/dispatch'
import { type CanvasKeyTarget, canvasKeyAction } from './keys'

const PLAIN: CanvasKeyTarget = { ...NO_CONTEXT, radio: false, cropBox: false }

function key(
  value: string,
  modifiers: Partial<{ ctrl: boolean; meta: boolean; shift: boolean }> = {},
) {
  return {
    key: value,
    ctrlKey: modifiers.ctrl ?? false,
    metaKey: modifiers.meta ?? false,
    shiftKey: modifiers.shift ?? false,
    altKey: false,
  }
}

describe('the canvas’s keys', () => {
  it('claims the app keys that would act on hidden items', () => {
    for (const value of [
      'ArrowLeft',
      'ArrowDown',
      'x',
      'X',
      'Delete',
      'Backspace',
      'm',
      'a',
      'u',
      ' ',
      'g',
      'Home',
      'PageDown',
      'l',
      '+',
      '-',
      'z',
    ]) {
      expect(canvasKeyAction(key(value), PLAIN), value).toBe('claim')
    }
    expect(canvasKeyAction(key('a', { meta: true }), PLAIN)).toBe('claim')
    expect(canvasKeyAction(key('a', { ctrl: true }), PLAIN)).toBe('claim')
  })

  it('lets F, ?, Tab, Esc, Mod+K, I and E through', () => {
    for (const value of ['f', 'F', '?', 'Tab', 'Escape', 'i', 'e', 'Shift']) {
      expect(canvasKeyAction(key(value), PLAIN), value).toBe('pass')
    }
    expect(canvasKeyAction(key('k', { meta: true }), PLAIN)).toBe('pass')
    expect(canvasKeyAction(key('k', { ctrl: true }), PLAIN)).toBe('pass')
  })

  it('undoes and redoes the session with Mod+Z, Mod+Shift+Z and Mod+Y', () => {
    expect(canvasKeyAction(key('z', { meta: true }), PLAIN)).toBe('undo')
    expect(canvasKeyAction(key('z', { ctrl: true }), PLAIN)).toBe('undo')
    expect(canvasKeyAction(key('Z', { meta: true, shift: true }), PLAIN)).toBe(
      'redo',
    )
    expect(canvasKeyAction(key('y', { ctrl: true }), PLAIN)).toBe('redo')
    // Also from the crop box, but not in a text field.
    const crop = { ...PLAIN, cropBox: true }
    expect(canvasKeyAction(key('z', { meta: true }), crop)).toBe('undo')
    const field = { ...PLAIN, textField: true }
    expect(canvasKeyAction(key('z', { meta: true }), field)).toBe('pass')
  })

  it('saves on Enter unless it activates a control', () => {
    expect(canvasKeyAction(key('Enter'), PLAIN)).toBe('save')
    expect(canvasKeyAction(key('Enter'), { ...PLAIN, control: true })).toBe(
      'pass',
    )
    expect(canvasKeyAction(key(' '), { ...PLAIN, control: true })).toBe('pass')
  })

  it('leaves text fields, the crop box, dialogs and menus alone', () => {
    const field = { ...PLAIN, textField: true }
    for (const value of ['ArrowLeft', 'x', 'Enter', '5', 'Backspace']) {
      expect(canvasKeyAction(key(value), field), value).toBe('pass')
    }
    // The crop box handles its arrows, Enter and Esc; the rest as anywhere.
    const crop = { ...PLAIN, cropBox: true }
    for (const value of ['ArrowLeft', 'Enter', 'Escape', 'e', 'i', 'f']) {
      expect(canvasKeyAction(key(value), crop), value).toBe('pass')
    }
    expect(canvasKeyAction(key('x'), crop)).toBe('claim')
    for (const context of [
      { ...PLAIN, modal: true },
      { ...PLAIN, popup: true },
    ]) {
      expect(canvasKeyAction(key('x'), context)).toBe('pass')
      expect(canvasKeyAction(key('z', { meta: true }), context)).toBe('pass')
    }
  })

  it('keeps a radio’s arrows to itself', () => {
    const radio = { ...PLAIN, radio: true, control: true }
    expect(canvasKeyAction(key('ArrowDown'), radio)).toBe('stop')
    expect(canvasKeyAction(key(' '), radio)).toBe('pass')
  })

  it('ignores keys already handled, IME composition and Alt', () => {
    expect(
      canvasKeyAction({ ...key('x'), defaultPrevented: true }, PLAIN),
    ).toBe('pass')
    expect(canvasKeyAction({ ...key('x'), isComposing: true }, PLAIN)).toBe(
      'pass',
    )
    expect(canvasKeyAction({ ...key('x'), altKey: true }, PLAIN)).toBe('pass')
  })
})
