import { createAdaptorServer } from '@hono/node-server'
import { app } from './app.ts'
import { env } from './config/env.ts'
import { checkConnection } from './config/wpClient.ts'
import { SERVER_OPTIONS } from './lib/router.ts'

await checkConnection()

createAdaptorServer({ fetch: app.fetch, ...SERVER_OPTIONS }).listen(
  env.port,
  env.host,
  () => {
    console.log(`Server listening on http://${env.host}:${env.port}`)
  },
)
