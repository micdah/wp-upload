// The system feature's data (track B4): what the loading hairline watches.
// The offline banner's probe helpers are in its lazy chunk
// (features/system/banners/probe.ts), to keep this one small (D82).

import {
  notifyManager,
  type Query,
  type QueryCache,
  useQueryClient,
} from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'
import { keyResource } from './keys'

const VIEW_RESOURCES: ReadonlySet<string> = new Set([
  'collection',
  'facets',
  'trash',
])

function isViewQuery(query: Query): boolean {
  return VIEW_RESOURCES.has(keyResource(query.queryKey) ?? '')
}

/**
 * A view's collection, facets or Trash list loading for the first time:
 * shown on screen (observed), with nothing cached yet. A rev refetch of a
 * view already on screen has data, so it never counts.
 */
export function isFirstViewLoad(query: Query): boolean {
  return (
    query.state.data === undefined &&
    query.getObserversCount() > 0 &&
    isViewQuery(query)
  )
}

interface FirstViewLoads {
  /** The view queries in a first load now. */
  loading: Set<Query>
  listeners: Set<() => void>
}

const trackers = new WeakMap<QueryCache, FirstViewLoads>()

/**
 * The first view loads in a cache, kept up to date from its events.
 * `isFetching({ predicate })` walks every query, and at 50k the cache holds
 * an item query per tile: walked on every cache event, select all made a
 * long task (M4).
 */
function firstViewLoads(cache: QueryCache): FirstViewLoads {
  let tracker = trackers.get(cache)
  if (tracker) {
    return tracker
  }
  const loading = new Set(
    cache.findAll({ fetchStatus: 'fetching', predicate: isFirstViewLoad }),
  )
  const created: FirstViewLoads = { loading, listeners: new Set() }
  tracker = created
  trackers.set(cache, created)
  cache.subscribe(({ type, query }) => {
    if (!isViewQuery(query)) {
      return
    }
    const was = created.loading.size > 0
    if (
      type !== 'removed' &&
      query.state.fetchStatus === 'fetching' &&
      isFirstViewLoad(query)
    ) {
      created.loading.add(query)
    } else {
      created.loading.delete(query)
    }
    if (was !== created.loading.size > 0) {
      for (const listener of created.listeners) {
        listener()
      }
    }
  })
  return created
}

/** isFetching({ predicate: isFirstViewLoad }) > 0, without walking the cache. */
export function hasFirstViewLoad(cache: QueryCache): boolean {
  return firstViewLoads(cache).loading.size > 0
}

/** Some view on screen is loading for the first time (the hairline). */
export function useFirstViewLoading(): boolean {
  const cache = useQueryClient().getQueryCache()
  const subscribe = useCallback(
    (onChange: () => void) => {
      const { listeners } = firstViewLoads(cache)
      // Batched like useIsFetching: a cache event can come during a render.
      const listener = notifyManager.batchCalls(onChange)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    [cache],
  )
  const loading = () => hasFirstViewLoad(cache)
  return useSyncExternalStore(subscribe, loading, loading)
}
