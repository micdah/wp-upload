// The collection query, and what `collection` and `facets` answer.

import { z } from '@hono/zod-openapi'
import {
  ALT_FILTERS,
  FOLDER_PARAM_PATTERN,
  LIMITS,
  MAX_SEARCH_TERMS,
  ORIENTATIONS,
  ROW_STRIDE,
  SIZE_FILTERS,
  SORT_KEYS,
  TYPE_FILTERS,
} from '../constants.ts'
import {
  characters,
  collapseSpaces,
  count,
  month,
  named,
  optionalParam,
  rev,
} from './primitives.ts'

function oneOf<const T extends readonly [string, ...string[]]>(values: T) {
  return z.enum(values, { error: `must be one of: ${values.join(', ')}.` })
}

const searchText = z
  .string({ error: 'give the parameter once.' })
  .overwrite(collapseSpaces)
  .refine((value) => characters(value) <= LIMITS.queryLength, {
    error: `at most ${LIMITS.queryLength} characters.`,
  })
  .openapi({ maxLength: LIMITS.queryLength })

/** The `search` parameter of the post picker, normalised like `q`. */
export const SearchParamSchema = searchText

/** The query parameters of `collection` and `facets`. */
export const CollectionParamsSchema = z.strictObject({
  folder: optionalParam(
    z.string().regex(new RegExp(FOLDER_PARAM_PATTERN), {
      error: 'must be all, trash, 0 or a folder id.',
    }),
  ).openapi({
    description:
      '`all` (default), `trash`, `0` for Uncategorized, or the id of a FileBird folder (its own files, not those of its subfolders). `trash` lists trashed items, newest first, and ignores every other filter and the sort. Every other value leaves trashed items out.',
    example: 'all',
  }),
  q: optionalParam(
    searchText.refine((value) => value.split(' ').length <= MAX_SEARCH_TERMS, {
      error: `at most ${MAX_SEARCH_TERMS} search terms.`,
    }),
  ).openapi({
    description: `Search. Split on whitespace into at most ${MAX_SEARCH_TERMS} terms, which must all match. A term matches when it is a case-insensitive part of the title, caption, description, alt text, original file name, stored file path, or the EXIF keywords, title or caption.`,
  }),
  type: optionalParam(oneOf(TYPE_FILTERS)).openapi({
    description:
      '`image` includes SVG; `document` includes archives and every other kind.',
  }),
  alt: optionalParam(oneOf(ALT_FILTERS)).openapi({
    description: 'Images and SVGs whose alt text is empty.',
  }),
  size: optionalParam(oneOf(SIZE_FILTERS)).openapi({
    description: 'Files larger than 1 000 000 or 5 000 000 bytes.',
  }),
  orient: optionalParam(oneOf(ORIENTATIONS)).openapi({
    description:
      'With r = width / height: landscape r > 1.1, portrait r < 0.9, square otherwise. Items of unknown size never match.',
  }),
  month: optionalParam(month).openapi({
    description: 'Uploaded in this month, in the site’s time zone.',
  }),
  sort: optionalParam(oneOf(SORT_KEYS)).openapi({
    description:
      'Default `date-desc`. Every sort ends with the id as the tiebreaker, so the order is total and stable. `name-asc` sorts by original file name, `dimensions-desc` by pixel count, `type-asc` by MIME type, then newest first. Unknown sizes and dimensions sort last.',
  }),
})
export type CollectionParams = z.infer<typeof CollectionParamsSchema>

export const CollectionQuerySchema = named(
  'CollectionQuery',
  z.object({
    folder: z.union([z.literal('all'), z.literal('trash'), count]).openapi({
      description: '0 is Uncategorized.',
    }),
    q: z.string().min(1).nullable(),
    type: z.enum(TYPE_FILTERS).nullable(),
    alt: z.enum(ALT_FILTERS).nullable(),
    size: z.enum(SIZE_FILTERS).nullable(),
    orient: z.enum(ORIENTATIONS).nullable(),
    month: month.nullable(),
    sort: z.enum(SORT_KEYS),
  }),
  {
    description:
      'The normalised query, echoed with every default filled in. For the Trash, the ignored filters are null.',
  },
)
export type CollectionQuery = z.infer<typeof CollectionQuerySchema>

export const CollectionResponseSchema = named(
  'CollectionResponse',
  z
    .object({
      rev,
      query: CollectionQuerySchema,
      total: count,
      rows: z.array(z.number().int().nonnegative()).openapi({
        description:
          'Flat `[id, width, height, kindCode, …]`, four numbers per item, in collection order. Width and height are those of the item’s file, 0 when unknown. `kindCode` is the position in the list of media kinds; treat an unknown code as `other`.',
        example: [1029, 2560, 1207, 0, 1090, 0, 0, 3],
      }),
      indexComplete: z.boolean().openapi({
        description:
          'false while the plugin’s media index is building: every item is listed, but those not indexed yet have size 0, sort last by size and dimensions, and may be missed by filters and search.',
      }),
    })
    .refine((value) => value.rows.length === value.total * ROW_STRIDE, {
      error: 'rows must hold exactly 4 numbers per item',
    }),
)
export type CollectionResponse = z.infer<typeof CollectionResponseSchema>

// ---------------------------------------------------------------------------
// facets
// ---------------------------------------------------------------------------

export const TypeCountsSchema = named(
  'TypeCounts',
  z.object({ image: count, video: count, audio: count, document: count }),
)
export type TypeCounts = z.infer<typeof TypeCountsSchema>

export const FacetCountsSchema = named(
  'FacetCounts',
  z.object({
    total: count,
    bytes: count.openapi({
      description: 'Sum of the file sizes; unknown sizes count 0.',
    }),
    types: TypeCountsSchema,
    missingAlt: count.openapi({
      description: 'Images and SVGs without alt text.',
    }),
    unused: count.openapi({
      description: 'Items the usage index knows no use of.',
    }),
    editable: count.openapi({
      description: 'Items the WordPress user may edit.',
    }),
  }),
)
export type FacetCounts = z.infer<typeof FacetCountsSchema>

export const MonthCountSchema = named(
  'MonthCount',
  z.object({ month, count: z.number().int().positive() }),
)
export type MonthCount = z.infer<typeof MonthCountSchema>

export const FacetControlsSchema = named(
  'FacetControls',
  z.object({
    types: TypeCountsSchema,
    missingAlt: count,
    months: z.array(MonthCountSchema),
    sizes: z.object({ gt1: count, gt5: count }),
    orients: z.object({ landscape: count, portrait: count, square: count }),
  }),
  {
    description:
      'Counts for the filter controls. Each dimension is counted with the folder, the search and every other active filter, but without its own. Absent when the plugin lacks the `facets-controls` feature.',
  },
)
export type FacetControls = z.infer<typeof FacetControlsSchema>

export const FacetsSchema = named(
  'Facets',
  z.object({
    rev,
    query: CollectionQuerySchema,
    view: FacetCountsSchema.openapi({
      description: 'Exactly the items `collection` returns for this query.',
    }),
    folder: FacetCountsSchema.openapi({
      description: 'The folder alone, without any other filter.',
    }),
    months: z.array(MonthCountSchema).openapi({
      description:
        'The folder’s months that have items, newest first. Empty for the Trash.',
    }),
    controls: FacetControlsSchema.optional(),
    indexComplete: z.boolean(),
    usageComplete: z.boolean().openapi({
      description:
        'false while the usage index is building: `unused` may be too high.',
    }),
  }),
)
export type Facets = z.infer<typeof FacetsSchema>
