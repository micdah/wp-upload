// Where items are used, and the post picker.

import { z } from '@hono/zod-openapi'
import { DEFAULT_POSTS_LIMIT, LIMITS, USAGE_CONTEXTS } from '../constants.ts'
import { SearchParamSchema } from './collection.ts'
import { PostRefSchema } from './items.ts'
import {
  count,
  id,
  idArray,
  idListParam,
  named,
  optionalParam,
  rev,
} from './primitives.ts'

/** The most places listed per item. */
const MAX_REFS = 200

export const UsageRefSchema = named(
  'UsageRef',
  z.object({
    ...PostRefSchema.shape,
    postId: id
      .nullable()
      .openapi({ description: 'null for a site-level use.' }),
    postType: z.string().min(1).openapi({
      description: 'The post type, or `site` for a site-level use.',
      example: 'page',
    }),
    contexts: z.array(z.enum(USAGE_CONTEXTS)).min(1).openapi({
      description:
        'How the item is used there. `content` is a URL or a `wp-image-N` class in other content. `shortcode-gallery` includes a `[gallery]` without ids, which shows a post’s attached images. `visual-portfolio` covers its galleries, saved layouts and “no image” placeholder.',
    }),
  }),
  { description: 'One place an item is used.' },
)
export type UsageRef = z.infer<typeof UsageRefSchema>

export const ItemUsageSchema = named(
  'ItemUsage',
  z.object({
    id,
    count: count.openapi({
      description: 'Distinct places, `unreadable` included.',
    }),
    unreadable: count.openapi({
      description:
        'Places in posts the user can’t read: counted, never listed.',
    }),
    refs: z.array(UsageRefSchema).max(MAX_REFS).openapi({
      description:
        'Site-level uses first, then featured images, then by post title.',
    }),
  }),
)
export type ItemUsage = z.infer<typeof ItemUsageSchema>

export const UsageParamsSchema = z.strictObject({
  ids: idListParam(LIMITS.usageIds),
})

export const UsageRequestSchema = named(
  'UsageRequest',
  z.strictObject({ ids: idArray(LIMITS.usageIds) }),
)
export const UsageResponseSchema = named(
  'UsageResponse',
  z.object({
    rev,
    complete: z.boolean().openapi({
      description:
        'false while the usage index is building: uses may be missing.',
    }),
    items: z.array(ItemUsageSchema).openapi({
      description:
        'In request order. An unknown id is returned with a count of 0.',
    }),
  }),
)
export type UsageResponse = z.infer<typeof UsageResponseSchema>

// ---------------------------------------------------------------------------
// posts
// ---------------------------------------------------------------------------

const limitRule = `must be a whole number from 1 to ${LIMITS.postsLimit}.`

export const PostsParamsSchema = z.strictObject({
  search: optionalParam(SearchParamSchema).openapi({
    description: 'Empty: the most recent posts.',
  }),
  limit: optionalParam(
    z
      .string()
      .regex(/^[0-9]{1,3}$/, { error: limitRule })
      .transform(Number)
      .refine((value) => value >= 1 && value <= LIMITS.postsLimit, {
        error: limitRule,
      }),
  ).openapi({
    type: 'integer',
    minimum: 1,
    maximum: LIMITS.postsLimit,
    default: DEFAULT_POSTS_LIMIT,
  }),
})

export const PostsResponseSchema = named(
  'PostsResponse',
  z.object({ posts: z.array(PostRefSchema) }),
)
export type PostsResponse = z.infer<typeof PostsResponseSchema>
