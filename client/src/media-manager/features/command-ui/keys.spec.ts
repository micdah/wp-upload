import { describe, expect, it } from 'vitest'
import { chordParts, chordText } from './keys'

describe('chordParts', () => {
  it('shows the modifier as Ctrl off a Mac and ⌘ on one', () => {
    expect(chordParts({ key: 'k', mod: true }, false)).toEqual(['Ctrl', 'K'])
    expect(chordParts({ key: 'k', mod: true }, true)).toEqual(['⌘', 'K'])
  })

  it('orders Shift as each platform does', () => {
    expect(chordParts({ key: 'z', mod: true, shift: true }, false)).toEqual([
      'Ctrl',
      'Shift',
      'Z',
    ])
    expect(chordParts({ key: 'z', mod: true, shift: true }, true)).toEqual([
      '⇧',
      '⌘',
      'Z',
    ])
    expect(chordParts({ key: 'Delete', shift: true }, false)).toEqual([
      'Shift',
      'Del',
    ])
  })

  it('names keys with arrows, Esc, Del, Space and Menu', () => {
    const label = (key: string, mac = false) => chordParts({ key }, mac)
    expect(label('ArrowLeft')).toEqual(['←'])
    expect(label('ArrowRight')).toEqual(['→'])
    expect(label('ArrowUp')).toEqual(['↑'])
    expect(label('ArrowDown')).toEqual(['↓'])
    expect(label('Escape')).toEqual(['Esc'])
    expect(label('Delete')).toEqual(['Del'])
    expect(label(' ')).toEqual(['Space'])
    expect(label('ContextMenu')).toEqual(['Menu'])
    expect(label('PageUp')).toEqual(['PgUp'])
    expect(label('Home')).toEqual(['Home'])
    expect(label('Enter')).toEqual(['Enter'])
    // Backspace (the Delete alias): ⌫ on a Mac keyboard.
    expect(label('Backspace')).toEqual(['Backspace'])
    expect(label('Backspace', true)).toEqual(['⌫'])
  })

  it('shows characters as typed, letters upper case', () => {
    expect(chordParts({ key: 'x' }, false)).toEqual(['X'])
    expect(chordParts({ key: '?' }, false)).toEqual(['?'])
    expect(chordParts({ key: '+' }, false)).toEqual(['+'])
    expect(chordParts({ key: '-' }, false)).toEqual(['-'])
  })
})

describe('chordText', () => {
  it('joins with + off a Mac and runs together on one', () => {
    expect(chordText({ key: 'k', mod: true }, false)).toBe('Ctrl+K')
    expect(chordText({ key: 'k', mod: true }, true)).toBe('⌘K')
  })
})
