import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'
import type { FolderTree } from '../../../../../shared/library-api'
import { libraryKeys } from '../../core/data/keys'

/** The folder tree in the cache, without fetching it: the folder column does. */
export function useCachedFolderTree(): FolderTree | undefined {
  const client = useQueryClient()
  const subscribe = useCallback(
    (listener: () => void) => client.getQueryCache().subscribe(listener),
    [client],
  )
  return useSyncExternalStore(subscribe, () =>
    client.getQueryData<FolderTree>(libraryKeys.folders()),
  )
}
