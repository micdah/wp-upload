import { compress } from 'hono/compress'
import { createRouter, type Middleware } from '../../lib/router.ts'
import { batchRouter } from './batch.ts'
import { bootstrapRouter, requireUsablePlugin } from './bootstrap.ts'
import { collectionRouter } from './collection.ts'
import { deleteRouter } from './delete.ts'
import { downloadRouter } from './download.ts'
import { facetsRouter } from './facets.ts'
import { foldersRouter } from './folders.ts'
import { imagesRouter } from './images.ts'
import { itemsRouter } from './items.ts'
import { jobsRouter } from './jobs.ts'
import { pluginDownloadRouter } from './pluginDownload.ts'
import { postsRouter } from './posts.ts'
import { revRouter } from './rev.ts'
import { trashRouter } from './trash.ts'
import { uploadRouter } from './upload.ts'
import { usageRouter } from './usage.ts'

// All media-manager API routes, mounted at /api/library by app.ts (behind
// requireSession). Each area lives in its own router file. Routers with literal
// /items/<word> paths are mounted before itemsRouter so `/items/:id` never
// shadows them.
export const libraryRouter = createRouter()

const compressJson = compress({
  threshold: 1024,
  contentTypeFilter: /^application\/json\b/,
})

// Downloads go out byte for byte, a JSON file included.
const compressAnswers: Middleware = (c, next) =>
  c.req.path.endsWith('/download') ? next() : compressJson(c, next)

libraryRouter.use(compressAnswers)

// Always answer, whatever state the plugin is in.
libraryRouter.route('/', bootstrapRouter)
libraryRouter.route('/', pluginDownloadRouter)

// Every other route needs a plugin the app can use.
libraryRouter.use(requireUsablePlugin)

libraryRouter.route('/', revRouter)
libraryRouter.route('/', collectionRouter)
libraryRouter.route('/', facetsRouter)
libraryRouter.route('/', batchRouter)
libraryRouter.route('/', deleteRouter)
libraryRouter.route('/', imagesRouter)
libraryRouter.route('/', downloadRouter)
libraryRouter.route('/', itemsRouter)
libraryRouter.route('/', foldersRouter)
libraryRouter.route('/', jobsRouter)
libraryRouter.route('/', trashRouter)
libraryRouter.route('/', usageRouter)
libraryRouter.route('/', uploadRouter)
libraryRouter.route('/', postsRouter)
