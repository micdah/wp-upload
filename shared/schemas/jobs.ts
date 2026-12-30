// Image operations and background jobs.

import { z } from '@hono/zod-openapi'
import { EDIT_TARGETS, JOB_STATES, LIMITS } from '../constants.ts'
import { ApiErrorSchema, ItemFailureSchema } from './errors.ts'
import { LibraryItemFullSchema, LibraryItemTileSchema } from './items.ts'
import {
  count,
  id,
  idArray,
  isoTime,
  jobIdListParam,
  named,
  orNull,
} from './primitives.ts'

// ---------------------------------------------------------------------------
// Image operations
// ---------------------------------------------------------------------------

const pixels = z.number().int().positive()

export const RotateOpSchema = named(
  'RotateOp',
  z.strictObject({
    op: z.literal('rotate'),
    // One literal each: a multi-value literal documents only its first value.
    angle: z
      .union([z.literal(90), z.literal(180), z.literal(270)], {
        error: 'must be 90, 180 or 270.',
      })
      .openapi({ description: 'Clockwise.' }),
  }),
)
export type RotateOp = z.infer<typeof RotateOpSchema>

export const FlipHOpSchema = named(
  'FlipHOp',
  z.strictObject({ op: z.literal('flipH') }),
)
export type FlipHOp = z.infer<typeof FlipHOpSchema>

export const FlipVOpSchema = named(
  'FlipVOp',
  z.strictObject({ op: z.literal('flipV') }),
)
export type FlipVOp = z.infer<typeof FlipVOpSchema>

export const CropOpSchema = named(
  'CropOp',
  z.strictObject({
    op: z.literal('crop'),
    x: count,
    y: count,
    width: pixels,
    height: pixels,
  }),
  {
    description: 'Pixels of the image as it looks after the preceding ops.',
  },
)
export type CropOp = z.infer<typeof CropOpSchema>

export const EditOpSchema = z.discriminatedUnion('op', [
  RotateOpSchema,
  FlipHOpSchema,
  FlipVOpSchema,
  CropOpSchema,
])
export type EditOp = z.infer<typeof EditOpSchema>

const expectedModified = isoTime.openapi({
  description:
    'The item’s `modifiedAt` the operation is based on. When the item changed since, the operation fails with `wpu_stale`.',
})

export const EditRequestSchema = named(
  'EditRequest',
  z
    .strictObject({
      ops: z
        .array(EditOpSchema)
        .max(LIMITS.editOps, {
          error: `at most ${LIMITS.editOps} operations.`,
        })
        .openapi({
          description: 'Applied in order. May be empty with a `scale`.',
        }),
      scale: z
        .strictObject({ width: pixels, height: pixels })
        .optional()
        .openapi({
          description: 'Applied after the ops. Proportional, and down only.',
        }),
      applyTo: z
        .enum(EDIT_TARGETS, { error: 'must be all, thumbnail or nothumb.' })
        .openapi({
          description:
            'Every size, only the thumbnail, or every size but the thumbnail.',
        }),
      expectedModified,
    })
    .superRefine((value, context) => {
      if (value.ops.length === 0 && value.scale === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['ops'],
          message: 'send at least one operation or a scale.',
        })
      }
    }),
)
export type EditRequest = z.infer<typeof EditRequestSchema>

export const ExpectedModifiedSchema = named(
  'ExpectedModified',
  z.strictObject({ expectedModified }),
)
export type ExpectedModified = z.infer<typeof ExpectedModifiedSchema>

export const RegenerateRequestSchema = named(
  'RegenerateRequest',
  z.strictObject({ ids: idArray(LIMITS.regenerateIds) }),
)
export type RegenerateRequest = z.infer<typeof RegenerateRequestSchema>

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export const JobAcceptedSchema = named(
  'JobAccepted',
  z.object({ jobId: z.string().min(1) }),
  {
    description: 'The job runs in the background; poll it with `jobs`.',
  },
)
export type JobAccepted = z.infer<typeof JobAcceptedSchema>

export const JobProgressSchema = named(
  'JobProgress',
  z.object({
    done: count,
    total: count,
    unit: z.enum(['bytes', 'items']),
  }),
)
export type JobProgress = z.infer<typeof JobProgressSchema>

export const FolderAssignmentSchema = named(
  'FolderAssignment',
  z.object({
    id: count,
    assigned: z.boolean(),
    message: z.string().nullable().openapi({
      description: 'Why it couldn’t be filed; null when assigned.',
    }),
  }),
)
export type FolderAssignment = z.infer<typeof FolderAssignmentSchema>

export const UploadJobResultSchema = named(
  'UploadJobResult',
  z.object({
    item: LibraryItemTileSchema,
    folder: orNull(FolderAssignmentSchema).openapi({
      description:
        'null when no folder was requested, or without active FileBird. A failure to file the item never fails the upload.',
    }),
    warning: z.string().optional().openapi({
      description:
        'WordPress saved the file and then refused part of the upload, so some details may be missing.',
    }),
  }),
)
export type UploadJobResult = z.infer<typeof UploadJobResultSchema>

export const ImageJobResultSchema = named(
  'ImageJobResult',
  z.object({
    item: LibraryItemFullSchema.openapi({
      description: 'The item after the operation.',
    }),
    sizesRegenerated: count,
    urlChanged: z.boolean().openapi({
      description:
        'The operation couldn’t keep the file’s URL, so posts that embed the old one need updating.',
    }),
  }),
)
export type ImageJobResult = z.infer<typeof ImageJobResultSchema>

export const RegenerateItemSuccessSchema = z.object({
  id,
  ok: z.literal(true),
  sizesRegenerated: count,
})
export type RegenerateItemSuccess = z.infer<typeof RegenerateItemSuccessSchema>

export const RegenerateItemResultSchema = z.union([
  RegenerateItemSuccessSchema,
  ItemFailureSchema,
])
export type RegenerateItemResult = z.infer<typeof RegenerateItemResultSchema>

export const RegenerateJobResultSchema = named(
  'RegenerateJobResult',
  z.object({ results: z.array(RegenerateItemResultSchema) }),
)
export type RegenerateJobResult = z.infer<typeof RegenerateJobResultSchema>

const jobBaseShape = {
  id: z.string().min(1),
  state: z.enum(JOB_STATES).openapi({
    description: [
      '- `queued`: waiting for one of the server’s slots for WordPress calls.',
      '- `running`: talking to WordPress; an upload is sending bytes.',
      '- `processing`: uploads only; every byte is sent and WordPress is making sub-sizes, which can take minutes.',
      '- `succeeded`: `result` is set.',
      '- `failed`: `error` is set.',
    ].join('\n'),
  }),
  createdAt: isoTime,
  updatedAt: isoTime,
  progress: orNull(JobProgressSchema),
  error: orNull(ApiErrorSchema).openapi({
    description:
      'With `details.applied` true, the operation succeeded in WordPress but reading the item `details.itemId` back failed: refetch it, don’t retry.',
  }),
}

export const UploadJobSchema = named(
  'UploadJob',
  z.object({
    ...jobBaseShape,
    kind: z.literal('upload'),
    filename: z.string().min(1),
    folder: id.nullable().openapi({ description: 'null for Uncategorized.' }),
    size: count.openapi({ description: 'Bytes.' }),
    mime: z.string(),
    width: id.max(LIMITS.uploadDimension).nullable().openapi({
      description: 'As the browser measured it; null when unknown.',
    }),
    height: id.max(LIMITS.uploadDimension).nullable(),
    batch: z
      .string()
      .min(1)
      .nullable()
      .openapi({ description: 'Groups the files of one drop.' }),
    result: orNull(UploadJobResultSchema),
  }),
)
export type UploadJob = z.infer<typeof UploadJobSchema>

export const ImageJobSchema = named(
  'ImageJob',
  z.object({
    ...jobBaseShape,
    kind: z.enum(['edit', 'edit-undo', 'restore', 'replace']),
    itemId: id,
    result: orNull(ImageJobResultSchema),
  }),
)
export type ImageJob = z.infer<typeof ImageJobSchema>

export const RegenerateJobSchema = named(
  'RegenerateJob',
  z.object({
    ...jobBaseShape,
    kind: z.literal('regenerate'),
    itemIds: z.array(id).min(1),
    result: orNull(RegenerateJobResultSchema),
  }),
)
export type RegenerateJob = z.infer<typeof RegenerateJobSchema>

export const JobSchema = z.union([
  UploadJobSchema,
  ImageJobSchema,
  RegenerateJobSchema,
])
export type Job = z.infer<typeof JobSchema>

export const JobNotFoundSchema = named(
  'JobNotFound',
  z.object({ id: z.string().min(1), state: z.literal('not_found') }),
  {
    description: 'Unknown, expired, or lost when the server restarted.',
  },
)
export type JobNotFound = z.infer<typeof JobNotFoundSchema>

export const JobDismissedSchema = named(
  'JobDismissed',
  z.object({ id: z.string().min(1), state: z.literal('dismissed') }),
  {
    description:
      'An upload a user removed from the list, until it would have expired.',
  },
)
export type JobDismissed = z.infer<typeof JobDismissedSchema>

export const JobLookupSchema = z.union([
  JobSchema,
  JobNotFoundSchema,
  JobDismissedSchema,
])
export type JobLookup = z.infer<typeof JobLookupSchema>

export const JobsParamsSchema = z.strictObject({
  ids: jobIdListParam(LIMITS.jobIds),
})

export const JobsResponseSchema = named(
  'JobsResponse',
  z.object({
    jobs: z
      .array(JobLookupSchema)
      .openapi({ description: 'In request order.' }),
  }),
)
export type JobsResponse = z.infer<typeof JobsResponseSchema>
