import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { libraryKeys } from './keys'
import { hasFirstViewLoad, isFirstViewLoad } from './system'

const query = {
  folder: 'all',
  q: null,
  type: null,
  alt: null,
  size: null,
  orient: null,
  month: null,
  sort: 'date-desc',
} as never

let client: QueryClient

afterEach(() => {
  client?.clear()
})

/** A query observed like a view observes it, its fetch held open. */
function observe(queryKey: readonly unknown[]): {
  release: (data: unknown) => void
  unsubscribe: () => void
} {
  let release: (data: unknown) => void = () => {}
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () =>
      new Promise((resolve) => {
        release = resolve
      }),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const unsubscribe = observer.subscribe(() => {})
  return { release: (data) => release(data), unsubscribe }
}

function firstLoads(): number {
  const count = client.isFetching({ predicate: isFirstViewLoad })
  // The hairline's tracker, kept from cache events, agrees with the walk.
  expect(hasFirstViewLoad(client.getQueryCache())).toBe(count > 0)
  return count
}

describe('isFirstViewLoad', () => {
  it('counts a view’s collection, facets and Trash list while nothing is cached', async () => {
    client = new QueryClient()
    const collection = observe(libraryKeys.collection(query))
    const facets = observe(libraryKeys.facets(query))
    const trash = observe(libraryKeys.trash())
    expect(firstLoads()).toBe(3)
    collection.release({ rows: [] })
    facets.release({})
    trash.release([])
    await vi.waitFor(() => expect(firstLoads()).toBe(0))
  })

  it('ignores refetches of a view that has data (rev polls)', async () => {
    client = new QueryClient()
    const collection = observe(libraryKeys.collection(query))
    collection.release({ rows: [] })
    await vi.waitFor(() => expect(firstLoads()).toBe(0))
    void client.refetchQueries({ queryKey: libraryKeys.collections() })
    expect(client.isFetching()).toBe(1)
    expect(firstLoads()).toBe(0)
  })

  it('ignores other resources and queries nobody shows (prefetches)', () => {
    client = new QueryClient()
    observe(libraryKeys.item('tile', 1))
    observe(libraryKeys.rev())
    void client.prefetchQuery({
      queryKey: libraryKeys.collection({
        ...(query as object),
        q: 'x',
      } as never),
      queryFn: () => new Promise(() => {}),
    })
    expect(client.isFetching()).toBe(3)
    expect(firstLoads()).toBe(0)
  })

  it('tracks loads that start, end and go away after the tracker exists', async () => {
    client = new QueryClient()
    expect(firstLoads()).toBe(0)
    const collection = observe(libraryKeys.collection(query))
    expect(firstLoads()).toBe(1)
    collection.release({ rows: [] })
    await vi.waitFor(() => expect(firstLoads()).toBe(0))

    // Unobserved mid-load: a view left before its list came.
    const trash = observe(libraryKeys.trash())
    expect(firstLoads()).toBe(1)
    trash.unsubscribe()
    expect(firstLoads()).toBe(0)

    const facets = observe(libraryKeys.facets(query))
    expect(firstLoads()).toBe(1)
    client.removeQueries({ queryKey: libraryKeys.facets(query) })
    expect(firstLoads()).toBe(0)
    facets.unsubscribe()
  })
})
