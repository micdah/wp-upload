import { describe, expect, it, vi } from 'vitest'
import { createUrlStore, type UrlChange } from './history'
import { createMemoryHistory } from './memoryHistory'

function setup(initial = 'https://example.com/wp-upload/') {
  const env = createMemoryHistory(initial)
  const store = createUrlStore(env)
  const listener = vi.fn()
  store.subscribe(listener)
  return { env, store, listener }
}

describe('URL history policy', () => {
  it('pushes when entering detail', () => {
    const { env, store } = setup()
    store.openItem(7)
    expect(env.entries()).toEqual({
      searches: ['', '?item=7'],
      index: 1,
    })
    expect(store.get().item).toBe(7)
    expect(store.isPushedDetail()).toBe(true)
  })

  it('replaces when stepping between items', () => {
    const { env, store } = setup()
    store.openItem(7)
    store.openItem(8)
    store.openItem(9)
    expect(env.entries().searches).toEqual(['', '?item=9'])
    expect(store.isPushedDetail()).toBe(true)
  })

  it('replaces on filter, sort and folder changes (D16)', () => {
    const { env, store } = setup()
    store.navigate({ q: 'beach' })
    store.navigate({ sort: 'title-asc' })
    store.navigate({ folder: 12 })
    expect(env.entries()).toEqual({
      searches: ['?folder=12&q=beach&sort=title-asc'],
      index: 0,
    })
  })

  it('leaving a pushed detail entry goes back, so Back never re-opens it', () => {
    const { env, store, listener } = setup()
    store.openItem(7)
    store.openItem(8)
    listener.mockClear()
    store.closeItem()
    // The UI closes detail at once, before popstate arrives.
    expect(store.get().item).toBeNull()
    expect(listener).toHaveBeenCalled()
    env.flush()
    expect(env.entries()).toEqual({
      searches: ['', '?item=8'],
      index: 0,
    })
    expect(store.get().item).toBeNull()
    expect(store.isPushedDetail()).toBe(false)
  })

  it('leaving detail after a filter change lands on the grid entry with the new filter', () => {
    const { env, store } = setup()
    store.openItem(7)
    store.navigate({ type: 'image' })
    store.closeItem()
    env.flush()
    expect(env.entries()).toEqual({
      searches: ['?type=image', '?type=image&item=7'],
      index: 0,
    })
    expect(store.get()).toMatchObject({ type: 'image', item: null })
  })

  it('a deep link replaces when leaving (nothing to go back to)', () => {
    const { env, store } = setup('https://example.com/wp-upload/?item=3')
    expect(store.get().item).toBe(3)
    expect(store.isPushedDetail()).toBe(false)
    store.closeItem()
    expect(env.entries()).toEqual({ searches: [''], index: 0 })
  })

  it('after a reload, leaving a detail entry pushed before it replaces instead of going back', () => {
    const env = createMemoryHistory('https://example.com/wp-upload/')
    createUrlStore(env, { documentId: 'before-reload' }).openItem(7)
    // The reload keeps history.state (with our marker) but starts a new document.
    const store = createUrlStore(env, { documentId: 'after-reload' })
    const back = vi.spyOn(env.history, 'back')
    expect(store.isPushedDetail()).toBe(false)
    store.closeItem()
    expect(back).not.toHaveBeenCalled()
    expect(env.entries()).toEqual({
      searches: ['', ''],
      index: 1,
    })
    expect(store.get().item).toBeNull()
  })

  it('navigations during the pending Back are applied once it lands', () => {
    const { env, store } = setup()
    store.openItem(7)
    store.closeItem()
    store.navigate((current) => ({ density: (current.density + 1) as 3 }))
    expect(store.get()).toMatchObject({ item: null, density: 3 })
    env.flush()
    expect(env.entries().searches[0]).toBe('?density=3')
    expect(store.get()).toMatchObject({ item: null, density: 3 })
  })

  it('follows the browser Back and Forward buttons', () => {
    const { env, store, listener } = setup()
    store.openItem(7)
    listener.mockClear()
    env.go(-1)
    env.flush()
    expect(store.get().item).toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    env.go(1)
    env.flush()
    expect(store.get().item).toBe(7)
    expect(store.isPushedDetail()).toBe(true)
  })

  it('keeps the sub-path, hash and foreign params', () => {
    const { env, store } = setup(
      'https://example.com/some/mount/?mock-scenario=pro#x',
    )
    store.navigate({ folder: 0 })
    expect(env.location.pathname).toBe('/some/mount/')
    expect(env.location.hash).toBe('#x')
    expect(env.location.search).toBe('?folder=0&mock-scenario=pro')
  })

  it('is a no-op when nothing changes', () => {
    const { store, listener } = setup()
    store.navigate({ folder: 'all' })
    expect(listener).not.toHaveBeenCalled()
  })

  it('returns a stable snapshot between changes', () => {
    const { store } = setup()
    expect(store.get()).toBe(store.get())
  })

  it('keeps foreign history.state keys on replace', () => {
    const { env, store } = setup()
    env.history.replaceState({ other: 1 }, '', '')
    store.navigate({ q: 'x' })
    expect(env.history.state).toEqual({ other: 1 })
  })
})

describe('an old `?view=library` bookmark', () => {
  it('opens the library and drops the parameter without a history entry', () => {
    const bookmark =
      'https://example.com/some/mount/?view=library&folder=12&mock-scenario=pro#x'
    const env = createMemoryHistory(bookmark)
    env.history.replaceState({ other: 1 }, '', bookmark)
    const store = createUrlStore(env)
    expect(env.entries()).toEqual({
      searches: ['?folder=12&mock-scenario=pro'],
      index: 0,
    })
    expect(env.location.pathname).toBe('/some/mount/')
    expect(env.location.hash).toBe('#x')
    expect(env.history.state).toEqual({ other: 1 })
    expect(store.get().folder).toBe(12)
  })

  it('leaves a URL without it untouched', () => {
    const env = createMemoryHistory('https://example.com/wp-upload/?folder=12')
    const replace = vi.spyOn(env.history, 'replaceState')
    createUrlStore(env)
    expect(replace).not.toHaveBeenCalled()
  })
})

describe('URL guards', () => {
  function holdAll() {
    let proceed: (() => void) | null = null
    const guard = vi.fn((_change: UrlChange, next: () => void) => {
      proceed = next
      return false
    })
    return { guard, proceed: () => proceed?.() }
  }

  it('asks before a change; a held change applies later without asking again', () => {
    const { env, store, listener } = setup()
    const { guard, proceed } = holdAll()
    store.guard(guard)
    store.navigate({ folder: 12 })
    expect(guard).toHaveBeenCalledWith(
      expect.objectContaining({
        from: expect.objectContaining({ folder: 'all' }),
        to: expect.objectContaining({ folder: 12 }),
      }),
      expect.any(Function),
    )
    expect(store.get().folder).toBe('all')
    expect(listener).not.toHaveBeenCalled()
    proceed()
    expect(guard).toHaveBeenCalledTimes(1)
    expect(store.get().folder).toBe(12)
    expect(env.entries()).toEqual({
      searches: ['?folder=12'],
      index: 0,
    })
  })

  it('lets a change go when the guard allows it, and stops asking once removed', () => {
    const { store } = setup()
    const guard = vi.fn(() => true)
    const remove = store.guard(guard)
    store.navigate({ folder: 12 })
    expect(store.get().folder).toBe(12)
    remove()
    store.navigate({ folder: 13 })
    expect(guard).toHaveBeenCalledTimes(1)
    expect(store.get().folder).toBe(13)
  })

  it('is not asked when nothing changes, nor for the Back that closing detail starts', () => {
    const { env, store } = setup()
    store.openItem(7)
    const guard = vi.fn(() => true)
    store.guard(guard)
    store.navigate({ folder: 'all' })
    expect(guard).not.toHaveBeenCalled()
    store.closeItem()
    env.flush()
    expect(guard).toHaveBeenCalledTimes(1)
    expect(store.get().item).toBeNull()
  })

  it('asks about a navigation made while closing detail once Back lands', () => {
    const { env, store } = setup()
    store.openItem(7)
    store.closeItem()
    const { guard, proceed } = holdAll()
    store.guard(guard)
    store.navigate({ folder: 12 })
    expect(guard).not.toHaveBeenCalled()
    env.flush()
    expect(guard).toHaveBeenCalledTimes(1)
    expect(store.get().folder).toBe('all')
    proceed()
    expect(store.get()).toMatchObject({ folder: 12, item: null })
    expect(env.entries().searches[0]).toBe('?folder=12')
  })

  it('puts a held Back out of detail back, without a history loop, and applies it on proceed', () => {
    const { env, store, listener } = setup()
    store.openItem(7)
    const { guard, proceed } = holdAll()
    store.guard(guard)
    listener.mockClear()
    env.go(-1)
    env.flush()
    expect(guard).toHaveBeenCalledWith(
      expect.objectContaining({
        from: expect.objectContaining({ item: 7 }),
        to: expect.objectContaining({ item: null }),
      }),
      expect.any(Function),
    )
    // The detail entry is back on top of the grid entry; the app never moved.
    expect(env.entries()).toEqual({
      searches: ['', '?item=7'],
      index: 1,
    })
    expect(store.get().item).toBe(7)
    expect(store.isPushedDetail()).toBe(true)
    expect(listener).not.toHaveBeenCalled()

    proceed()
    env.flush()
    expect(store.get().item).toBeNull()
    expect(env.entries()).toEqual({
      searches: ['', '?item=7'],
      index: 0,
    })
    expect(guard).toHaveBeenCalledTimes(1)
  })

  it('puts a held Forward back by going back, keeping Forward', () => {
    const { env, store } = setup()
    store.openItem(7)
    store.closeItem()
    env.flush()
    const { guard, proceed } = holdAll()
    store.guard(guard)
    env.go(1)
    env.flush()
    // Back on the grid entry, the detail entry still ahead, no duplicate.
    expect(env.entries()).toEqual({
      searches: ['', '?item=7'],
      index: 0,
    })
    expect(store.get().item).toBeNull()
    expect(store.isPushedDetail()).toBe(false)
    // The back() it took was not another user Back: asked once.
    expect(guard).toHaveBeenCalledTimes(1)
    proceed()
    expect(store.get().item).toBe(7)
    expect(store.isPushedDetail()).toBe(true)
    expect(env.entries()).toEqual({
      searches: ['', '?item=7'],
      index: 1,
    })
  })

  it('runs onApplied when the change applies: at once, or once a held one proceeds', () => {
    const { store } = setup()
    const applied = vi.fn()
    store.navigate({ folder: 3 }, { onApplied: applied })
    expect(applied).toHaveBeenCalledTimes(1)

    const { guard, proceed } = holdAll()
    const remove = store.guard(guard)
    const held = vi.fn()
    store.navigate({ folder: 4 }, { onApplied: held })
    expect(held).not.toHaveBeenCalled()
    proceed()
    expect(store.get().folder).toBe(4)
    expect(held).toHaveBeenCalledTimes(1)

    // A held change that is dropped never runs it; nor does a no-op.
    const dropped = vi.fn()
    store.navigate({ folder: 5 }, { onApplied: dropped })
    remove()
    store.navigate({ folder: 4 }, { onApplied: dropped })
    expect(dropped).not.toHaveBeenCalled()
  })

  it('runs onApplied when leaving detail, before Back has landed', () => {
    const { env, store } = setup()
    store.openItem(7)
    const applied = vi.fn()
    store.navigate({ item: null, folder: 2 }, { onApplied: applied })
    expect(applied).toHaveBeenCalledTimes(1)
    env.flush()
    expect(store.get()).toMatchObject({ item: null, folder: 2 })
  })

  it('lets Back and Forward through when the guard allows them', () => {
    const { env, store } = setup()
    store.openItem(7)
    store.guard(() => true)
    env.go(-1)
    env.flush()
    expect(store.get().item).toBeNull()
    expect(env.entries().index).toBe(0)
  })
})
