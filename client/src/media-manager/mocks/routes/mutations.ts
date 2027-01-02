// Metadata, delete and trash mutations: PATCH items/:id, items/batch,
// items/delete, trash/restore, trash/empty.

import * as routes from '../../../../../shared/routes/library'
import { answer } from '../respond'
import { libraryRoute } from './define'

export const mutationRoutes = [
  libraryRoute(routes.patchItem, ({ library, params, body: patch }) => {
    const body = library.patchItem(params.id, patch)
    return answer(routes.patchItem, body, { rev: body.rev })
  }),

  libraryRoute(routes.batchItems, ({ library, body: batch }) => {
    const body = library.batch(batch)
    return answer(routes.batchItems, body, { rev: body.rev })
  }),

  libraryRoute(routes.deleteItems, ({ library, body: deletion }) => {
    const body = library.deleteItems(deletion)
    return answer(routes.deleteItems, body, { rev: body.rev })
  }),

  libraryRoute(routes.restoreItems, ({ library, body: { ids } }) => {
    const body = library.restore(ids)
    return answer(routes.restoreItems, body, { rev: body.rev })
  }),

  libraryRoute(routes.emptyTrash, ({ library }) => {
    const body = library.emptyTrashStep()
    return answer(routes.emptyTrash, body, { rev: body.rev })
  }),
]
