// The system feature's data (track B4): what the loading hairline watches.
// The offline banner's probe helpers are in its lazy chunk
// (features/system/banners/probe.ts), to keep this one small (D82).

import type { Query } from '@tanstack/react-query'
import { keyResource } from './keys'

const VIEW_RESOURCES: ReadonlySet<string> = new Set([
  'collection',
  'facets',
  'trash',
])

/**
 * A view's collection, facets or Trash list loading for the first time:
 * shown on screen (observed), with nothing cached yet. A rev refetch of a
 * view already on screen has data, so it never counts.
 */
export function isFirstViewLoad(query: Query): boolean {
  return (
    query.state.data === undefined &&
    query.getObserversCount() > 0 &&
    VIEW_RESOURCES.has(keyResource(query.queryKey) ?? '')
  )
}
