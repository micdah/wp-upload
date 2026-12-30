// The error envelope and per-item failures.

import { z } from '@hono/zod-openapi'
import { id, named } from './primitives.ts'

export const ApiErrorSchema = named(
  'ApiError',
  z.object({
    code: z.string().min(1).openapi({
      description:
        'What went wrong, for programs. WordPress core codes may pass through, so expect codes this document doesn’t list.',
    }),
    message: z
      .string()
      .openapi({ description: 'Human-readable, safe to show.' }),
    details: z.record(z.string(), z.unknown()).optional().openapi({
      description:
        '`param` names the parameter or field of an `invalid_request`; `upstreamStatus` and `upstreamCode` say what WordPress or the plugin answered; plugin codes bring their own keys.',
    }),
  }),
  {
    description: 'The body of every non-2xx JSON response.',
  },
)
export type ApiError = z.infer<typeof ApiErrorSchema>

export const ItemErrorSchema = named(
  'ItemError',
  z.object({ code: z.string().min(1), message: z.string() }),
)
export type ItemError = z.infer<typeof ItemErrorSchema>

export const ItemFailureSchema = named(
  'ItemFailure',
  z.object({ id, ok: z.literal(false), error: ItemErrorSchema }),
  {
    description:
      'A failed entry of a per-item result list. It never fails the whole request.',
  },
)
export type ItemFailure = z.infer<typeof ItemFailureSchema>
