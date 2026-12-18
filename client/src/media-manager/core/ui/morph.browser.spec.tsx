import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTask } from '../../test/settle'
import {
  isMorphing,
  MORPH_ATTRIBUTE,
  MORPHING_ATTRIBUTE,
  type MorphEnvironment,
  morphWith,
} from './morph'

// The morph on real elements: a ghost of the hero's picture flies to the
// target, which stays transparent until it lands; layers fade.

const PICTURE =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/%3E'

function env(overrides: Partial<MorphEnvironment> = {}): MorphEnvironment {
  return {
    reducedMotion: () => false,
    flush: (update) => update(),
    timeoutMs: 150,
    ...overrides,
  }
}

function box(
  tag: 'img' | 'div',
  rect: { left: number; top: number; width: number; height: number },
): HTMLElement {
  const element = document.createElement(tag)
  if (element instanceof HTMLImageElement) element.src = PICTURE
  Object.assign(element.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  })
  document.body.append(element)
  return element
}

function ghosts(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`img[${MORPH_ATTRIBUTE}]`)]
}

beforeEach(() => {
  document.documentElement.style.setProperty('--dur-morph', '60ms')
  document.documentElement.style.setProperty('--dur-1', '30ms')
})

afterEach(() => {
  document.body.replaceChildren()
  document.documentElement.style.removeProperty('--dur-morph')
  document.documentElement.style.removeProperty('--dur-1')
})

describe('morph', () => {
  it('runs the update before the first await, then flies a ghost onto the target', async () => {
    const from = box('img', { left: 10, top: 10, width: 40, height: 30 })
    const to = box('div', { left: 100, top: 50, width: 200, height: 150 })
    const log: string[] = []
    const done = morphWith(env(), () => log.push('update'), {
      from: () => from,
      to: () => {
        log.push('to')
        return to
      },
    })
    expect(log).toEqual(['update', 'to'])
    expect(isMorphing()).toBe(true)
    expect(document.documentElement.hasAttribute(MORPHING_ATTRIBUTE)).toBe(true)
    // `to` answered at once: its promise chain is done in the next task.
    await nextTask()
    const [ghost] = ghosts()
    expect(ghost?.getAttribute('src')).toBe(PICTURE)
    expect(ghost?.getAnimations()).toHaveLength(1)
    expect(to.style.opacity).toBe('0')

    await done
    expect(ghosts()).toEqual([])
    expect(to.style.opacity).toBe('')
    expect(isMorphing()).toBe(false)
    expect(document.documentElement.hasAttribute(MORPHING_ATTRIBUTE)).toBe(
      false,
    )
  })

  it('gives up on the ghost when the target takes too long, and still resolves', async () => {
    const from = box('img', { left: 10, top: 10, width: 40, height: 30 })
    let called = false
    await morphWith(env({ timeoutMs: 20 }), () => {}, {
      from: () => from,
      to: () => {
        called = true
        return new Promise<Element | null>(() => {})
      },
    })
    expect(called).toBe(true)
    expect(ghosts()).toEqual([])
    expect(isMorphing()).toBe(false)
  })

  it('flies no ghost from a hero partly off screen', async () => {
    const from = box('img', { left: -20, top: 10, width: 40, height: 30 })
    const to = box('div', { left: 100, top: 50, width: 200, height: 150 })
    const done = morphWith(env(), () => {}, {
      from: () => from,
      to: () => to,
    })
    expect(ghosts()).toEqual([])
    await done
    expect(to.style.opacity).toBe('')
  })

  it('under reduced motion only fades the entering layer', async () => {
    const from = box('img', { left: 10, top: 10, width: 40, height: 30 })
    const to = box('div', { left: 100, top: 50, width: 200, height: 150 })
    const layer = box('div', { left: 0, top: 0, width: 400, height: 300 })
    const done = morphWith(env({ reducedMotion: () => true }), () => {}, {
      from: () => from,
      to: () => to,
      enter: () => layer,
    })
    expect(ghosts()).toEqual([])
    const [fade] = layer.getAnimations()
    expect(fade?.effect?.getComputedTiming().duration).toBe(30)
    await done
    expect(layer.getAnimations()).toEqual([])
  })

  it('covers the leaving layer with a veil of its colour that fades out', async () => {
    const layer = box('div', { left: 0, top: 0, width: 400, height: 300 })
    const surface = document.createElement('div')
    surface.style.background = 'rgb(1, 2, 3)'
    layer.append(surface)
    const done = morphWith(env(), () => layer.remove(), {
      leave: () => layer,
    })
    const veil = document.querySelector<HTMLElement>(`div[${MORPH_ATTRIBUTE}]`)
    expect(veil?.style.background).toBe('rgb(1, 2, 3)')
    expect(veil?.getBoundingClientRect().width).toBe(400)
    await done
    expect(document.querySelector(`[${MORPH_ATTRIBUTE}]`)).toBeNull()
  })

  it('a new morph ends the running one at its end state', async () => {
    const from = box('img', { left: 10, top: 10, width: 40, height: 30 })
    const to = box('div', { left: 100, top: 50, width: 200, height: 150 })
    const first = morphWith(env(), () => {}, {
      from: () => from,
      to: () => to,
    })
    // `to` answered at once: its promise chain is done in the next task.
    await nextTask()
    expect(ghosts()).toHaveLength(1)

    const second = morphWith(env(), () => {}, {})
    expect(to.style.opacity).toBe('')
    expect(ghosts()).toEqual([])
    await first
    await second
    expect(isMorphing()).toBe(false)
  })
})
