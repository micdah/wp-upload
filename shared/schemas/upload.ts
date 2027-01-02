// Uploads: the multipart fields, the upload list and the duplicate check.

import { z } from '@hono/zod-openapi'
import { DOWNLOAD_VARIANTS, LIMITS } from '../constants.ts'
import { ImageSourceSchema } from './items.ts'
import { ExpectedModifiedSchema, UploadJobSchema } from './jobs.ts'
import {
  characters,
  id,
  jobIdListParam,
  named,
  optionalParam,
  orNull,
} from './primitives.ts'

const pixelRule = `must be a whole number of pixels from 1 to ${LIMITS.uploadDimension}.`

const pixels = optionalParam(
  z
    .string()
    .regex(/^[1-9][0-9]{0,5}$/, { error: pixelRule })
    .transform(Number)
    .refine((value) => value <= LIMITS.uploadDimension, { error: pixelRule }),
).openapi({
  type: 'integer',
  minimum: 1,
  maximum: LIMITS.uploadDimension,
  description:
    'The image’s size in pixels as the browser measured it, for other tabs’ placeholders.',
})

/** The text fields of `POST upload`; other fields are ignored. */
export const UploadFieldsSchema = z.object({
  folder: optionalParam(
    z
      .string()
      .regex(/^(0|[1-9][0-9]{0,15})$/, {
        error: 'must be a folder id (a non-negative integer).',
      })
      .transform(Number),
  ).openapi({
    type: 'integer',
    minimum: 0,
    description:
      'The folder to file it in; left out or 0 = Uncategorized. Ignored without active FileBird.',
  }),
  batch: optionalParam(
    z.string().regex(/^[A-Za-z0-9-]{1,64}$/, {
      error: 'must be 1–64 letters, digits and dashes.',
    }),
  ).openapi({
    description: 'Groups the files of one drop in the upload list.',
  }),
  width: pixels,
  height: pixels,
})
export type UploadFields = z.infer<typeof UploadFieldsSchema>

/** The text fields of `POST items/{id}/replace`; other fields are ignored. */
export const ReplaceFieldsSchema = z.object(ExpectedModifiedSchema.shape)

export const UploadJobsParamsSchema = z.strictObject({
  ids: jobIdListParam(LIMITS.jobIds).optional(),
})

export const UploadJobParamsSchema = z.object({ id: z.string() })

/** `GET upload/jobs` without `ids`: every upload job the server still knows. */
export const UploadJobListSchema = named(
  'UploadJobList',
  z.object({ jobs: z.array(UploadJobSchema) }),
)
export type UploadJobList = z.infer<typeof UploadJobListSchema>

const filenameRule = `must be 1–${LIMITS.filenameLength} characters.`

export const UploadCheckParamsSchema = z.strictObject({
  filename: z
    .string({ error: filenameRule })
    .min(1, { error: filenameRule })
    .refine((value) => characters(value) <= LIMITS.filenameLength, {
      error: filenameRule,
    })
    .openapi({ maxLength: LIMITS.filenameLength, example: 'beach.jpg' }),
})

export const DuplicateMatchSchema = named(
  'DuplicateMatch',
  z.object({
    id,
    title: z.string(),
    filename: z.string(),
    thumb: orNull(ImageSourceSchema),
  }),
)
export type DuplicateMatch = z.infer<typeof DuplicateMatchSchema>

export const UploadCheckResponseSchema = named(
  'UploadCheckResponse',
  z.object({
    duplicate: z.boolean(),
    matches: z.array(DuplicateMatchSchema).max(LIMITS.duplicateMatches),
  }),
)
export type UploadCheckResponse = z.infer<typeof UploadCheckResponseSchema>

export const DownloadParamsSchema = z.strictObject({
  variant: optionalParam(
    z.enum(DOWNLOAD_VARIANTS, { error: 'must be file or original.' }),
  ).openapi({
    description:
      '`file` (default) is the file the item’s `url` points to; `original` the untouched upload, or `file` when there is none.',
  }),
})
