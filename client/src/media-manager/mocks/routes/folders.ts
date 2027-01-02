// Folder mutations: create, update (rename, move, reorder, colour), delete,
// assign. `GET folders` is in read.ts.

import * as routes from '../../../../../shared/routes/library'
import { answer } from '../respond'
import { libraryRoute } from './define'

export const folderRoutes = [
  libraryRoute(routes.assignFolder, ({ library, body: { folder, ids } }) => {
    const body = library.assign(folder, ids)
    return answer(routes.assignFolder, body, { rev: body.rev })
  }),

  libraryRoute(routes.createFolder, ({ library, body: create }) => {
    const body = library.createFolder(create)
    return answer(routes.createFolder, body, { rev: body.rev })
  }),

  libraryRoute(routes.updateFolder, ({ library, params, body: update }) => {
    const body = library.updateFolder(params.id, update)
    return answer(routes.updateFolder, body, { rev: body.rev })
  }),

  libraryRoute(routes.deleteFolder, ({ library, params }) => {
    const body = library.deleteFolder(params.id)
    return answer(routes.deleteFolder, body, { rev: body.rev })
  }),
]
