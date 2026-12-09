import { Router } from 'express'
import {
  connectionState,
  refreshConnectionIfStale,
} from '../config/wpClient.ts'

export const statusRouter = Router()

statusRouter.get('/status', (_req, res) => {
  refreshConnectionIfStale()
  res.json({
    connected: connectionState.connected,
    user: connectionState.user,
    reason: connectionState.reason,
  })
})
