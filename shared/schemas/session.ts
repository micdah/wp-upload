// The app's own login, and whether the server reaches WordPress.

import { z } from '@hono/zod-openapi'
import { named } from './primitives.ts'

export const LoginRequestSchema = named(
  'LoginRequest',
  z.object({ username: z.string(), password: z.string() }),
)
export const SessionResponseSchema = named(
  'SessionResponse',
  z.object({ username: z.string() }),
)
export type SessionResponse = z.infer<typeof SessionResponseSchema>

export const StatusResponseSchema = named(
  'StatusResponse',
  z.object({
    connected: z.boolean(),
    user: z.string().nullable().openapi({
      description: 'The WordPress user behind the Application Password.',
    }),
    reason: z
      .string()
      .nullable()
      .openapi({ description: 'Why it isn’t connected.' }),
  }),
)
export type StatusResponse = z.infer<typeof StatusResponseSchema>
