import { getStatus } from '../../../shared/routes/app.ts'
import {
  connectionState,
  refreshConnectionIfStale,
} from '../config/wpClient.ts'
import { addRoute, createRouter } from '../lib/router.ts'

export const statusRouter = createRouter()

addRoute(statusRouter, getStatus, (c) => {
  refreshConnectionIfStale()
  return c.json({
    connected: connectionState.connected,
    user: connectionState.user,
    reason: connectionState.reason,
  })
})
