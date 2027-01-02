// Deleting, the Trash, and restoring from it.

import { z } from '@hono/zod-openapi'
import { DELETE_MODES, LIMITS } from '../constants.ts'
import { ItemFailureSchema } from './errors.ts'
import { TrashStateSchema } from './items.ts'
import { count, id, idArray, named, orNull, rev } from './primitives.ts'

export const DeleteRequestSchema = named(
  'DeleteRequest',
  z.strictObject({
    ids: idArray(LIMITS.deleteIds),
    mode: z.enum(DELETE_MODES, { error: 'must be trash or delete.' }).openapi({
      description:
        '`trash` needs the site’s media trash. `delete` removes the files and every size for good, whether or not the item is in the Trash.',
    }),
  }),
)
export type DeleteRequest = z.infer<typeof DeleteRequestSchema>

export const DeleteItemSuccessSchema = z.object({
  id,
  ok: z.literal(true),
  trash: orNull(TrashStateSchema).openapi({
    description: 'Set for mode `trash`, null for `delete`.',
  }),
})
export type DeleteItemSuccess = z.infer<typeof DeleteItemSuccessSchema>

export const DeleteItemResultSchema = z.union([
  DeleteItemSuccessSchema,
  ItemFailureSchema,
])
export type DeleteItemResult = z.infer<typeof DeleteItemResultSchema>

export const DeleteResponseSchema = named(
  'DeleteResponse',
  z.object({
    rev,
    results: z
      .array(DeleteItemResultSchema)
      .openapi({ description: 'One per item, in request order.' }),
  }),
)
export type DeleteResponse = z.infer<typeof DeleteResponseSchema>

export const TrashSummarySchema = named(
  'TrashSummary',
  z.object({
    rev,
    enabled: z.boolean(),
    days: count.openapi({
      description: 'WordPress purges an item after this many days.',
    }),
    count,
    bytes: count,
  }),
)
export type TrashSummary = z.infer<typeof TrashSummarySchema>

export const RestoreRequestSchema = named(
  'RestoreRequest',
  z.strictObject({ ids: idArray(LIMITS.deleteIds) }),
)
export type RestoreRequest = z.infer<typeof RestoreRequestSchema>

export const RestoreItemSuccessSchema = z.object({
  id,
  ok: z.literal(true),
  folder: count.nullable().openapi({
    description: 'The folder it is back in.',
  }),
})
export type RestoreItemSuccess = z.infer<typeof RestoreItemSuccessSchema>

export const RestoreItemResultSchema = z.union([
  RestoreItemSuccessSchema,
  ItemFailureSchema,
])
export type RestoreItemResult = z.infer<typeof RestoreItemResultSchema>

export const RestoreResponseSchema = named(
  'RestoreResponse',
  z.object({
    rev,
    results: z
      .array(RestoreItemResultSchema)
      .openapi({ description: 'One per item, in request order.' }),
  }),
)
export type RestoreResponse = z.infer<typeof RestoreResponseSchema>

export const EmptyTrashRequestSchema = named(
  'EmptyTrashRequest',
  z.strictObject({}),
)
export const EmptyTrashResponseSchema = named(
  'EmptyTrashResponse',
  z.object({
    rev,
    deleted: count,
    remaining: count.openapi({
      description:
        'Trashed items the user may delete that are still there: call again while it is above 0.',
    }),
    skipped: count.openapi({
      description: 'Trashed items the user may not delete; they stay.',
    }),
  }),
)
export type EmptyTrashResponse = z.infer<typeof EmptyTrashResponseSchema>
