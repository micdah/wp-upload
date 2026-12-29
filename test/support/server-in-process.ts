import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { getRequestListener } from '@hono/node-server'
import { stack } from './env.ts'

// The app server's own modules, loaded into the test process against the
// stack's WordPress, for checks that must steer or watch the server itself
// (its tunables, its WordPress client). Everything else goes through the
// production app.
//
// The server's config reads the env once, when it first loads: call
// `useStackEnv()` before the first `await import()` of a server module.

export function useStackEnv(): void {
  Object.assign(process.env, {
    WP_URL: stack.wordpressUrl,
    WP_USERNAME: stack.appUser,
    WP_APP_PASSWORD: stack.appPassword,
    AUTH_USERNAME: stack.loginUser,
    AUTH_PASSWORD: stack.loginPassword,
  })
}

export type RunningServer = { baseURL: string; stop(): Promise<void> }

/** Serves the server's app on a free local port. */
export async function startServer(): Promise<RunningServer> {
  useStackEnv()
  const { app } = await import('../../server/src/app.ts')
  const { SERVER_OPTIONS } = await import('../../server/src/lib/router.ts')
  const listener = getRequestListener(app.fetch, {
    ...SERVER_OPTIONS,
    // This process is the test runner's.
    overrideGlobalObjects: false,
  })
  const server = createServer(listener)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return {
    baseURL: `http://127.0.0.1:${port}/`,
    stop: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
  }
}
