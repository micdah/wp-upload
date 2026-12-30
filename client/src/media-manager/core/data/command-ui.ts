// The command palette's media search: `collection?q=`
// over All files without filters, the first few hydrated with `items?ids=`.
// It has its own query key, so the grid's collection query is untouched, and
// passes TanStack's signal on, so a superseded search is cancelled once
// nothing observes it.

import { type QueryClient, queryOptions } from '@tanstack/react-query'
import { DEFAULT_SORT, ROW_STRIDE } from '../../../../../shared/constants'
import type { LibraryItemTile } from '../../../../../shared/schemas'
import { libraryApi } from './api'
import { LIBRARY_ROOT, libraryKeys } from './keys'

export interface MediaSearchResult {
  /** Everything the search matched. */
  total: number
  /** The first `limit`, in collection order (newest first). */
  items: LibraryItemTile[]
}

export async function searchMedia(
  queryClient: QueryClient,
  q: string,
  limit: number,
  signal?: AbortSignal,
): Promise<MediaSearchResult> {
  const collection = await libraryApi.collection(
    {
      folder: 'all',
      q,
      type: null,
      alt: null,
      size: null,
      orient: null,
      month: null,
      sort: DEFAULT_SORT,
    },
    { signal },
  )
  const ids: number[] = []
  for (
    let index = 0;
    index < collection.rows.length && ids.length < limit;
    index += ROW_STRIDE
  ) {
    ids.push(collection.rows[index] ?? 0)
  }
  const cached = new Map<number, LibraryItemTile>()
  for (const id of ids) {
    const item = queryClient.getQueryData<LibraryItemTile | null>(
      libraryKeys.item('tile', id),
    )
    if (item) {
      cached.set(id, item)
    }
  }
  const missing = ids.filter((id) => !cached.has(id))
  if (missing.length > 0) {
    const response = await libraryApi.items(missing, 'tile', { signal })
    for (const item of response.items) {
      cached.set(item.id, item)
    }
  }
  return {
    total: collection.total,
    items: ids.flatMap((id) => cached.get(id) ?? []),
  }
}

export function mediaSearchQueryOptions(
  queryClient: QueryClient,
  q: string,
  limit: number,
) {
  return queryOptions({
    queryKey: [LIBRARY_ROOT, 'command-ui', 'media', q, limit] as const,
    queryFn: ({ signal }) => searchMedia(queryClient, q, limit, signal),
    // Not rev-dependent (invalidate.ts): always refetched when shown again.
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
  })
}
