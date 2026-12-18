// Mounted with the toolbar (a toolbar item that renders nothing): binds the
// QueryClient for the commands, remembers the folder before the Trash, and
// keeps the Trash row's count from `GET trash`, which the rev refreshes
// (`trash` is rev-dependent).

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { notifyCommandsChanged } from '../../core/commands/registry'
import { trashSummaryQueryOptions } from '../../core/data/trash'
import { useCore } from '../../core/state'
import { useUrlState } from '../../core/url/useUrlState'
import { setTrashRowCount } from '../folders/trashRow'
import { bindTrashQueryClient, rememberFolder } from './runtime'

export default function TrashRuntime() {
  const queryClient = useQueryClient()
  useEffect(() => {
    bindTrashQueryClient(queryClient)
    return () => bindTrashQueryClient(null)
  }, [queryClient])

  const folder = useUrlState((state) => state.folder)
  useEffect(() => rememberFolder(folder), [folder])

  // Also while the Trash is off: items trashed before stay reachable
  // ("Go to Trash" reads the count).
  const ready = useCore((state) => Boolean(state.bootstrap?.site))
  const { data } = useQuery({ ...trashSummaryQueryOptions(), enabled: ready })
  const count = data?.count ?? null
  useEffect(() => {
    setTrashRowCount(count)
    notifyCommandsChanged()
  }, [count])
  return null
}
