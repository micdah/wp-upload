import { afterEach, describe, expect, it } from 'vitest'
import { installKeyLogIfRequested } from './keyLog'

const PANEL = 'wpu-mock-key-log'

function press(target: Element, key: string): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
}

describe('the key log', () => {
  afterEach(() => {
    document.getElementById(PANEL)?.remove()
    document.body.replaceChildren()
  })

  it('stays away without ?mock-keylog', () => {
    installKeyLogIfRequested('?mock-scenario=normal')
    expect(document.getElementById(PANEL)).toBeNull()
  })

  it('lists each key, newest first, with where it went and whether the app handled it', async () => {
    installKeyLogIfRequested('?mock-keylog')
    const button = document.createElement('button')
    button.setAttribute('aria-label', 'Save')
    document.body.append(button)
    button.focus()
    const handleA = (event: KeyboardEvent) => {
      if (event.key === 'a') event.preventDefault()
    }
    window.addEventListener('keydown', handleA)
    try {
      press(button, 'a')
      press(button, 'b')
      await expect
        .poll(() => document.getElementById(PANEL)?.textContent)
        .toBe(
          [
            'b → button "Save": ignored (focus button "Save")',
            'a → button "Save": handled (focus button "Save")',
          ].join('\n'),
        )
    } finally {
      window.removeEventListener('keydown', handleA)
    }
  })
})
