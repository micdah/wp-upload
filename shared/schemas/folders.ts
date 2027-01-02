// FileBird's folders.

import { z } from '@hono/zod-openapi'
import { LIMITS } from '../constants.ts'
import { ItemFailureSchema } from './errors.ts'
import { color, count, id, idArray, line, named, rev } from './primitives.ts'

export const FolderSchema = named(
  'Folder',
  z.object({
    id,
    name: z.string().min(1).openapi({ description: 'Plain text.' }),
    parent: count.openapi({ description: '0 = top level.' }),
    ord: z
      .number()
      .int()
      .openapi({ description: 'FileBird’s order among siblings.' }),
    color: color.nullable().openapi({
      description: 'Always null without FileBird Pro.',
      example: '#7c5cff',
    }),
    count: count.openapi({
      description: 'Files directly in it, without trashed ones.',
    }),
  }),
)
export type Folder = z.infer<typeof FolderSchema>

export const FolderModeSchema = z.object({
  pro: z.boolean(),
  perUser: z.boolean(),
  readOnly: z.boolean().openapi({
    description: 'Changes are refused (per-user mode).',
  }),
  colorsWritable: z.boolean(),
})
export type FolderMode = z.infer<typeof FolderModeSchema>

export const FolderTreeSchema = named(
  'FolderTree',
  z.object({
    rev,
    mode: FolderModeSchema,
    folders: z.array(FolderSchema).openapi({
      description: 'Flat; sorted by parent, then `ord`, then id.',
    }),
    counts: z.object({ all: count, uncategorized: count }),
  }),
  {
    description:
      'In per-user mode, the WordPress user’s own folders, with counts relative to them.',
  },
)
export type FolderTree = z.infer<typeof FolderTreeSchema>

const folderName = line(LIMITS.folderNameLength).openapi({
  description: 'Trimmed, with inner whitespace collapsed.',
})
const parentFolder = count.openapi({ description: '0 = top level.' })

export const FolderCreateRequestSchema = named(
  'FolderCreateRequest',
  z.strictObject({ name: folderName, parent: parentFolder }),
)
export type FolderCreateRequest = z.infer<typeof FolderCreateRequestSchema>

export const FolderUpdateRequestSchema = named(
  'FolderUpdateRequest',
  z
    .strictObject({
      name: folderName.optional(),
      parent: parentFolder.optional(),
      position: count.optional().openapi({
        description:
          'The 0-based index among the siblings under the (new) parent, counted without the moved folder. Larger, or left out with a new `parent`: last. To undo a move, send the old parent and the index the folder had there, counted the same way.',
      }),
      color: z
        .string()
        .toLowerCase()
        .regex(/^#[0-9a-f]{6}$/, { error: 'must be #rrggbb or null.' })
        .nullable()
        .optional()
        .openapi({
          description:
            '`#rrggbb`, or null for none. Only when `mode.colorsWritable`.',
        }),
    })
    .refine((value) => Object.keys(value).length > 0, {
      error: 'send at least one field to change.',
    }),
  {
    description:
      'At least one field. `parent` and `position` together are one move.',
    minProperties: 1,
  },
)
export type FolderUpdateRequest = z.infer<typeof FolderUpdateRequestSchema>

export const FolderMutationResponseSchema = named(
  'FolderMutationResponse',
  z.object({
    rev,
    folder: FolderSchema.openapi({ description: 'As stored.' }),
    renamed: z.boolean().openapi({
      description:
        'The stored name differs from the requested one, e.g. “Name (1)” because the name was taken.',
    }),
    requestedName: z.string().nullable().openapi({
      description: 'null when no name was sent.',
    }),
    tree: FolderTreeSchema.openapi({
      description: 'The whole tree after the change.',
    }),
  }),
)
export type FolderMutationResponse = z.infer<
  typeof FolderMutationResponseSchema
>

export const FolderDeleteResponseSchema = named(
  'FolderDeleteResponse',
  z.object({
    rev,
    deletedIds: z.array(id).min(1).openapi({
      description: 'The folder and its subfolders.',
    }),
    movedFiles: count.openapi({
      description: 'Files that moved to Uncategorized.',
    }),
    tree: FolderTreeSchema,
  }),
)
export type FolderDeleteResponse = z.infer<typeof FolderDeleteResponseSchema>

export const FolderAssignRequestSchema = named(
  'FolderAssignRequest',
  z.strictObject({
    folder: count.openapi({
      description: '0 = Uncategorized: removes them from their folder.',
    }),
    ids: idArray(LIMITS.assignIds),
  }),
)
export type FolderAssignRequest = z.infer<typeof FolderAssignRequestSchema>

export const FolderCountsSchema = z.object({
  all: count,
  uncategorized: count,
  byId: z.record(z.string().regex(/^[1-9][0-9]*$/), count).openapi({
    description: 'Folder id → files directly in it.',
  }),
})
export type FolderCounts = z.infer<typeof FolderCountsSchema>

export const FolderAssignResponseSchema = named(
  'FolderAssignResponse',
  z.object({
    rev,
    previous: z.array(z.object({ id, folder: count })).openapi({
      description:
        'The folder each item was in before, also for items already there. To undo, assign them back, one request per folder.',
    }),
    skipped: z.array(ItemFailureSchema),
    moved: count.openapi({
      description: 'Items whose folder actually changed.',
    }),
    counts: FolderCountsSchema,
  }),
)
export type FolderAssignResponse = z.infer<typeof FolderAssignResponseSchema>
