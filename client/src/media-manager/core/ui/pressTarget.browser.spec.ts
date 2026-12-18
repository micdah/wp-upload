import { afterEach, describe, expect, it } from 'vitest'
import { pressedInside, pressTarget } from './pressTarget'

// Where a click's press began (WebKit's touch adjustment may aim the click
// elsewhere): the pointerdown's own target, while it is recent and still in
// the page; otherwise, and for keyboard clicks, the click's target.

const made: Element[] = []
afterEach(() => {
  for (const element of made.splice(0)) element.remove()
})

function element(className: string): HTMLElement {
  const created = document.createElement('div')
  created.className = className
  document.body.append(created)
  made.push(created)
  return created
}

/** A real pointerdown on `target`; returns its timeStamp. */
function press(target: Element): number {
  const event = new PointerEvent('pointerdown', { bubbles: true })
  target.dispatchEvent(event)
  return event.timeStamp
}

describe('pressTarget', () => {
  it('is the element the press began on, for a pointer click soon after', () => {
    const picture = element('picture')
    const check = element('check')
    const at = press(picture)
    const click = { target: check, timeStamp: at + 120, detail: 1 }
    expect(pressTarget(click)).toBe(picture)
    expect(pressedInside(click, '.check')).toBe(false)
    expect(pressedInside(click, '.picture')).toBe(true)
  })

  it('ignores a press older than 1500 ms', () => {
    const picture = element('picture')
    const check = element('check')
    const at = press(picture)
    expect(
      pressTarget({ target: check, timeStamp: at + 1500, detail: 1 }),
    ).toBe(check)
    // Nor one from after the click.
    expect(pressTarget({ target: check, timeStamp: at - 1, detail: 1 })).toBe(
      check,
    )
  })

  it('ignores a press on an element that left the page', () => {
    const picture = element('picture')
    const check = element('check')
    const at = press(picture)
    picture.remove()
    expect(pressTarget({ target: check, timeStamp: at + 50, detail: 1 })).toBe(
      check,
    )
  })

  it('uses the click’s own target for a keyboard activation (detail 0)', () => {
    const picture = element('picture')
    const check = element('check')
    const at = press(picture)
    expect(pressTarget({ target: check, timeStamp: at + 50, detail: 0 })).toBe(
      check,
    )
  })

  it('is null for a target that isn’t an element', () => {
    expect(
      pressTarget({ target: document, timeStamp: 0, detail: 0 }),
    ).toBeNull()
  })
})
