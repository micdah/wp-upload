// The building blocks of the contract's schemas: ids, times, texts with a
// length limit, and query parameters.

import { z } from '@hono/zod-openapi'
import { MONTH_PATTERN } from '../constants.ts'

export { z }

/** The schemas the OpenAPI document lists by name, bases before their users. */
export const namedSchemas = new Map<string, z.ZodType>()

/**
 * Gives a schema its name in the OpenAPI document. The generator takes the
 * first use of a name as its definition, so openapi.ts registers these first,
 * in the order they were declared.
 */
export function named<T extends z.ZodType>(
  name: string,
  schema: T,
  metadata: Parameters<T['openapi']>[1] = {},
): T {
  const result = schema.openapi(name, metadata) as T
  namedSchemas.set(name, result)
  return result
}

/**
 * Characters as WordPress counts them: code points, not UTF-16 units, so an
 * emoji counts once in the length limits.
 */
export function characters(text: string): number {
  let count = 0
  for (const _ of text) count++
  return count
}

/** Trims, and collapses inner whitespace to single spaces. */
export function collapseSpaces(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

/**
 * A named schema or null. With `.nullable()`, the generated document wouldn't
 * accept the null.
 */
export function orNull<T extends z.ZodType>(schema: T) {
  return z.union([schema, z.null()])
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

export const id = z.number().int().positive()
export const count = z.number().int().nonnegative()

/** ISO 8601 UTC, whole seconds, `Z` suffix */
export const isoTime = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/, {
    error: 'must be an ISO 8601 UTC time, e.g. 2026-11-22T10:15:00Z.',
  })
  .openapi({ format: 'date-time', example: '2026-11-22T10:15:00Z' })

export const rev = z
  .string()
  .regex(/^[0-9]+$/)
  .openapi({
    description: 'The library revision: opaque, compare it for equality only.',
    example: '1795867200000',
  })

export const url = z.url()
export const month = z
  .string()
  .regex(new RegExp(MONTH_PATTERN), { error: 'must be YYYY-MM.' })
  .openapi({ example: '2026-11' })
export const color = z.string().regex(/^#[0-9a-f]{6}$/)
export const version = z
  .string()
  .regex(/^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/)
export const apiLevel = z
  .string()
  .regex(/^[0-9]+\.[0-9]+$/)
  .openapi({ example: '1.2' })

// ---------------------------------------------------------------------------
// Request texts and lists
// ---------------------------------------------------------------------------

function limited(schema: z.ZodString, max: number): z.ZodString {
  return schema
    .refine((value) => characters(value) <= max, {
      error: `at most ${max} characters.`,
    })
    .openapi({ maxLength: max })
}

/** A text of at most `max` characters, kept as it is. */
export function text(max: number): z.ZodString {
  return limited(z.string(), max)
}

/** A one-line text of 1 to `max` characters after collapsing whitespace. */
export function line(max: number): z.ZodString {
  return limited(
    z
      .string()
      .overwrite(collapseSpaces)
      .min(1, { error: 'must not be empty.' }),
    max,
  )
}

/** 1 to `max` distinct entries; duplicates are dropped, the order is kept. */
function distinct<T extends z.ZodType>(entry: T, max: number) {
  return z
    .array(entry)
    .overwrite(unique)
    .min(1, { error: 'give at least one id.' })
    .max(max, { error: `at most ${max} ids per request.` })
}

/** The `ids` of a JSON body. */
export function idArray(max: number) {
  return distinct(id, max).openapi({
    description: 'Duplicates are dropped; the order is kept.',
  })
}

// ---------------------------------------------------------------------------
// Query parameters
// ---------------------------------------------------------------------------

/** An optional query parameter; an empty value counts as absent. */
export function optionalParam<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (value) => (value === '' ? undefined : value),
    schema.optional(),
  )
}

/** A query parameter or multipart field holding a positive integer. */
const idText = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{0,15}$/, { error: 'ids must be positive integers.' })
  .transform(Number)
  .refine(Number.isSafeInteger, { error: 'ids must be positive integers.' })

/** `ids=12,15,99`. */
export function idListParam(max: number) {
  return z
    .string({ error: 'is required, once.' })
    .transform((value) => value.split(','))
    .pipe(z.array(idText))
    .pipe(distinct(id, max))
    .openapi({
      type: 'string',
      description: `1 to ${max} ids, comma-separated. Duplicates are dropped; the order is kept.`,
      example: '12,15,99',
    })
}

/** `ids=` of job ids, which are opaque strings. */
export function jobIdListParam(max: number) {
  return z
    .string({ error: 'is required, once.' })
    .transform((value) => value.split(',').map((entry) => entry.trim()))
    .pipe(
      distinct(
        z.string().regex(/^[A-Za-z0-9-]{1,64}$/, {
          error: 'job ids are letters, digits and dashes.',
        }),
        max,
      ),
    )
    .openapi({
      type: 'string',
      description: `1 to ${max} job ids, comma-separated. Duplicates are dropped; the order is kept.`,
    })
}

/** The `{id}` of a path. Anything but a positive integer is a 404. */
export const IdParamsSchema = z.object({
  id: idText.openapi({ type: 'integer', minimum: 1, example: 1001 }),
})

/** The query of a route without parameters: any parameter is a 400. */
export const NoQuerySchema = z.strictObject({})
