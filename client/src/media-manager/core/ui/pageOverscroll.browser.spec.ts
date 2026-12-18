import { afterEach, describe, expect, it } from 'vitest'
import { lockPageOverscroll } from './pageOverscroll'

afterEach(() => {
  document.documentElement.style.overscrollBehaviorY = ''
  document.body.style.overscrollBehaviorY = ''
})

describe('lockPageOverscroll', () => {
  it('sets overscroll-behavior-y: none on <html> and <body>, and only the y axis', () => {
    const unlock = lockPageOverscroll()
    for (const element of [document.documentElement, document.body]) {
      expect(getComputedStyle(element).overscrollBehaviorY).toBe('none')
      expect(getComputedStyle(element).overscrollBehaviorX).toBe('auto')
    }
    unlock()
  })

  it('puts back what was there before', () => {
    document.body.style.overscrollBehaviorY = 'contain'
    const unlock = lockPageOverscroll()
    expect(document.body.style.overscrollBehaviorY).toBe('none')
    unlock()
    expect(document.body.style.overscrollBehaviorY).toBe('contain')
    expect(document.documentElement.style.overscrollBehaviorY).toBe('')
    expect(getComputedStyle(document.documentElement).overscrollBehaviorY).toBe(
      'auto',
    )
  })
})
