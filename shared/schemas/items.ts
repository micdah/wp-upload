// Library items: the tile and full views, metadata edits and batch edits.

import { z } from '@hono/zod-openapi'
import { ITEM_VIEWS, LIMITS, MEDIA_KINDS } from '../constants.ts'
import { ItemFailureSchema } from './errors.ts'
import {
  count,
  id,
  idArray,
  idListParam,
  isoTime,
  named,
  optionalParam,
  orNull,
  rev,
  text,
  url,
} from './primitives.ts'

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

export const ImageSourceSchema = named(
  'ImageSource',
  z.object({ url, width: count, height: count }),
  { description: 'One renderable image file.' },
)
export type ImageSource = z.infer<typeof ImageSourceSchema>

export const NamedSizeSchema = named(
  'NamedSize',
  z.object({
    name: z.string().min(1).openapi({
      description: 'WordPress’s name of the size, or `full`.',
      example: 'thumbnail',
    }),
    url,
    width: count,
    height: count,
    mime: z.string(),
    filesize: count.nullable(),
  }),
)
export type NamedSize = z.infer<typeof NamedSizeSchema>

export const ItemPermsSchema = named(
  'ItemPerms',
  z.object({ edit: z.boolean(), delete: z.boolean() }),
  {
    description: 'What the WordPress user may do with the item.',
  },
)
export type ItemPerms = z.infer<typeof ItemPermsSchema>

export const TrashStateSchema = named(
  'TrashState',
  z.object({
    trashedAt: isoTime,
    daysLeft: count.nullable().openapi({
      description:
        'Days until WordPress purges it, at least 0; null when `EMPTY_TRASH_DAYS` is 0 (it never purges).',
    }),
  }),
)
export type TrashState = z.infer<typeof TrashStateSchema>

export const PostRefSchema = named(
  'PostRef',
  z.object({
    postId: id,
    postType: z.string().min(1).openapi({ example: 'page' }),
    postTypeLabel: z.string().openapi({ example: 'Page' }),
    title: z
      .string()
      .openapi({ description: 'Plain text; “(no title)” when empty.' }),
    status: z.string().min(1).openapi({ example: 'publish' }),
    editUrl: url.nullable().openapi({
      description:
        'The wp-admin edit page; null when the WordPress user is known not to be able to edit it. `posts` always gives one, because WordPress’s search can’t tell.',
    }),
    viewUrl: url
      .nullable()
      .openapi({ description: 'null when not publicly viewable.' }),
  }),
  {
    description: 'A post, page or other entry an item can be attached to.',
  },
)
export type PostRef = z.infer<typeof PostRefSchema>

// ---------------------------------------------------------------------------
// The item
// ---------------------------------------------------------------------------

const itemBaseShape = {
  id,
  kind: z.enum(MEDIA_KINDS).openapi({
    description:
      'Derived from the MIME type (docs/plugin-api.md, “Media kinds”).',
  }),
  mime: z.string().min(1),
  title: z.string().openapi({ description: 'Plain text.' }),
  filename: z.string().min(1).openapi({
    description: 'The original upload’s file name, never `-scaled`.',
    example: 'beach.jpg',
  }),
  width: count.openapi({
    description:
      'Of the file `url` points to; a video’s frame, a PDF’s preview image. 0 when unknown.',
  }),
  height: count,
  filesize: count.nullable().openapi({
    description: 'Bytes of the file `url` points to; null when unknown.',
  }),
  alt: z.string().openapi({ description: 'Empty when there is none.' }),
  uploadedAt: isoTime,
  modifiedAt: isoTime.openapi({
    description:
      'Send it as `expectedModified` with an image operation. A change of the alt text alone doesn’t move it.',
  }),
  authorId: count.openapi({
    description: '0 when the item has no author.',
  }),
  folder: count.nullable().openapi({
    description:
      'FileBird folder id, 0 for Uncategorized; null without active FileBird.',
  }),
  url: url.openapi({
    description:
      'The attached file. Image operations keep it, so add `?v=<modifiedAt>` when displaying it, never when copying it.',
  }),
  thumb: orNull(ImageSourceSchema).openapi({
    description: 'The `thumbnail` size, usually a 150 px square crop.',
  }),
  srcset: z.array(ImageSourceSchema).openapi({
    description:
      'Every uncropped size plus the full file, ascending by width, each file once. A PDF’s preview sizes. Empty without image renditions.',
  }),
  poster: orNull(ImageSourceSchema).openapi({
    description: 'The cover image of a video or audio item.',
  }),
  duration: z
    .number()
    .nonnegative()
    .nullable()
    .openapi({ description: 'Seconds, for video and audio.' }),
  pages: z
    .number()
    .int()
    .positive()
    .nullable()
    .openapi({ description: 'Page count of a PDF, when known.' }),
  sizesPending: z.boolean().openapi({
    description: 'WordPress hasn’t made every registered sub-size yet.',
  }),
  perms: ItemPermsSchema,
  trash: orNull(TrashStateSchema).openapi({
    description: 'Set while the item is in the Trash.',
  }),
}

export const LibraryItemTileSchema = named(
  'LibraryItemTile',
  z.object({ ...itemBaseShape, view: z.literal('tile') }),
  {
    description: 'What the grid, the filmstrip and the selection need.',
  },
)
export type LibraryItemTile = z.infer<typeof LibraryItemTileSchema>

export const ExifInfoSchema = named(
  'ExifInfo',
  z.object({
    camera: z.string().nullable(),
    lens: z.string().nullable(),
    focalLength: z
      .number()
      .positive()
      .nullable()
      .openapi({ description: 'Millimetres.' }),
    aperture: z
      .number()
      .positive()
      .nullable()
      .openapi({ description: 'f-number.' }),
    shutter: z
      .string()
      .nullable()
      .openapi({ description: 'Formatted.', example: '1/60' }),
    iso: z.number().int().positive().nullable(),
    takenAt: isoTime.nullable(),
    credit: z.string().nullable(),
    copyright: z.string().nullable(),
    keywords: z.array(z.string()),
  }),
)
export type ExifInfo = z.infer<typeof ExifInfoSchema>

export const MediaFileInfoSchema = named(
  'MediaFileInfo',
  z.object({
    format: z.string().nullable(),
    codec: z.string().nullable(),
    bitrate: count.nullable().openapi({ description: 'Bits per second.' }),
    sampleRate: count.nullable().openapi({ description: 'Hz.' }),
    channels: count.nullable(),
  }),
)
export type MediaFileInfo = z.infer<typeof MediaFileInfoSchema>

export const OriginalFileSchema = named(
  'OriginalFile',
  z.object({
    url,
    width: count,
    height: count,
    filename: z.string().min(1),
  }),
)
export type OriginalFile = z.infer<typeof OriginalFileSchema>

export const LibraryItemFullSchema = named(
  'LibraryItemFull',
  z.object({
    ...itemBaseShape,
    view: z.literal('full'),
    caption: z
      .string()
      .openapi({ description: 'As stored; may contain HTML.' }),
    description: z
      .string()
      .openapi({ description: 'As stored; may contain HTML.' }),
    author: z.object({ id: count, name: z.string() }).openapi({
      description: 'Id 0 and an empty name when the item has no author.',
    }),
    attachedTo: orNull(PostRefSchema).openapi({
      description:
        'null when not attached, or attached to a post the user can’t read.',
    }),
    attachedToUnreadable: z.boolean().openapi({
      description:
        'Attached to a post the user can’t read. Nothing else about that post is sent; detaching works as usual.',
    }),
    original: orNull(OriginalFileSchema).openapi({
      description: 'The untouched upload, when WordPress scaled or rotated it.',
    }),
    sizes: z.array(NamedSizeSchema).openapi({
      description:
        'Every generated size: the registered ones in the site’s order, then others by pixel count, ending with `full`. Empty for video, audio and archives.',
    }),
    exif: orNull(ExifInfoSchema),
    media: orNull(MediaFileInfoSchema).openapi({
      description: 'For video and audio.',
    }),
    edited: z
      .boolean()
      .openapi({ description: 'Edited in place at least once.' }),
    editedAt: isoTime.nullable().openapi({
      description: 'When it was last edited in place; null if never.',
    }),
    undoable: z
      .boolean()
      .openapi({ description: 'The last in-place edit can be undone.' }),
    restorable: z
      .boolean()
      .openapi({ description: 'The original image can be restored.' }),
    usageCount: count.nullable().openapi({
      description:
        'Places that use it; null while the usage index doesn’t cover it.',
    }),
    links: z.object({ edit: url, view: url.nullable() }).openapi({
      description:
        '`edit` is the wp-admin page. `view` is null unless the site is known to have attachment pages.',
    }),
  }),
  {
    description: 'Everything the inspector and detail mode need.',
  },
)
export type LibraryItemFull = z.infer<typeof LibraryItemFullSchema>

export const LibraryItemSchema = z.discriminatedUnion('view', [
  LibraryItemTileSchema,
  LibraryItemFullSchema,
])
export type LibraryItem = z.infer<typeof LibraryItemSchema>

/** An item in the Trash view (`folder=trash`): `trash` is always set. */
export const TrashItemSchema = z.object({
  ...LibraryItemTileSchema.shape,
  trash: TrashStateSchema,
})
export type TrashItem = z.infer<typeof TrashItemSchema>

// ---------------------------------------------------------------------------
// GET items
// ---------------------------------------------------------------------------

export const ItemsParamsSchema = z.strictObject({
  ids: idListParam(LIMITS.itemIds),
  view: optionalParam(
    z.enum(ITEM_VIEWS, { error: 'must be tile or full.' }),
  ).openapi({ description: 'Default `tile`.' }),
})

const missing = z.array(id).openapi({
  description:
    'Ids that don’t exist (any more) or that WordPress doesn’t show this user.',
})

export const ItemsTileResponseSchema = named(
  'ItemsTileResponse',
  z.object({ rev, items: z.array(LibraryItemTileSchema), missing }),
)
export type ItemsTileResponse = z.infer<typeof ItemsTileResponseSchema>

export const ItemsFullResponseSchema = named(
  'ItemsFullResponse',
  z.object({ rev, items: z.array(LibraryItemFullSchema), missing }),
)
export type ItemsFullResponse = z.infer<typeof ItemsFullResponseSchema>

// ---------------------------------------------------------------------------
// PATCH items/{id}
// ---------------------------------------------------------------------------

export const ItemMetaSchema = z.object({
  title: z.string(),
  alt: z.string(),
  caption: z.string(),
  description: z.string(),
  post: id.nullable().openapi({
    description: 'The post it is attached to; null when not attached.',
  }),
})
export type ItemMeta = z.infer<typeof ItemMetaSchema>

export const ItemMetaSnapshotSchema = named(
  'ItemMetaSnapshot',
  z.object({ ...ItemMetaSchema.shape, modifiedAt: isoTime }),
)
export type ItemMetaSnapshot = z.infer<typeof ItemMetaSnapshotSchema>

const PreviousMetaSchema = named('PreviousMeta', ItemMetaSchema.partial(), {
  description:
    'The old values of the changed fields only: send them back to undo.',
})
/** The metadata changes of one item; possibly none. */
export const ItemPatchSchema = named(
  'ItemPatch',
  z.strictObject({
    title: text(LIMITS.titleLength).optional(),
    alt: text(LIMITS.altLength).optional(),
    caption: text(LIMITS.captionLength)
      .optional()
      .openapi({ description: 'May contain HTML.' }),
    description: text(LIMITS.descriptionLength)
      .optional()
      .openapi({ description: 'May contain HTML.' }),
    post: id
      .nullable()
      .optional()
      .openapi({ description: 'Attach to this post; null detaches.' }),
  }),
)
export type ItemPatch = z.infer<typeof ItemPatchSchema>

/** The body of `PATCH items/{id}`. */
export const NonEmptyItemPatchSchema = named(
  'ItemPatchRequest',
  ItemPatchSchema.refine((value) => Object.keys(value).length > 0, {
    error: 'send at least one field to change.',
  }),
  { minProperties: 1 },
)
export const ItemPatchResponseSchema = named(
  'ItemPatchResponse',
  z.object({
    rev,
    id,
    previous: PreviousMetaSchema,
    item: ItemMetaSnapshotSchema,
  }),
)
export type ItemPatchResponse = z.infer<typeof ItemPatchResponseSchema>

// ---------------------------------------------------------------------------
// POST items/batch
// ---------------------------------------------------------------------------

const appendDescription = text(LIMITS.descriptionLength)
  .min(1, { error: 'must not be empty.' })
  .optional()
  .openapi({
    description:
      'Adds this text to the description as a new paragraph. Not together with `set.description`.',
  })

/** A change sets at least one field or appends, and never does both to the description. */
function checkChange(
  value: { set: ItemPatch; appendDescription?: string | undefined },
  context: z.core.$RefinementCtx,
): void {
  const appends = value.appendDescription !== undefined
  if (appends && value.set.description !== undefined) {
    context.addIssue({
      code: 'custom',
      path: ['appendDescription'],
      message: 'send either this or set.description, not both.',
    })
  } else if (!appends && Object.keys(value.set).length === 0) {
    context.addIssue({
      code: 'custom',
      path: ['set'],
      message: 'set at least one field, or send appendDescription.',
    })
  }
}

export const BatchItemChangeSchema = named(
  'BatchItemChange',
  z
    .strictObject({ id, set: ItemPatchSchema, appendDescription })
    .superRefine(checkChange),
)
export type BatchItemChange = z.infer<typeof BatchItemChangeSchema>

export const BatchSameRequestSchema = named(
  'BatchSameRequest',
  z
    .strictObject({
      ids: idArray(LIMITS.batchItems),
      set: ItemPatchSchema,
      appendDescription,
    })
    .superRefine(checkChange),
  {
    description: 'The same change for every id.',
  },
)
export type BatchSameRequest = z.infer<typeof BatchSameRequestSchema>

const batchItems = z
  .array(BatchItemChangeSchema)
  .min(1, { error: 'give at least one item.' })
  .max(LIMITS.batchItems, {
    error: `at most ${LIMITS.batchItems} items per request.`,
  })
  .superRefine((items, context) => {
    const seen = new Set<number>()
    items.forEach((item, index) => {
      if (seen.has(item.id)) {
        context.addIssue({
          code: 'custom',
          path: [index, 'id'],
          message: `item ${item.id} is listed twice.`,
        })
      }
      seen.add(item.id)
    })
  })

export const BatchEachRequestSchema = named(
  'BatchEachRequest',
  z.strictObject({ items: batchItems }),
  {
    description: 'A different change per item, e.g. to undo a batch.',
  },
)
export type BatchEachRequest = z.infer<typeof BatchEachRequestSchema>

export const BatchRequestSchema = named(
  'BatchRequest',
  z.union([BatchSameRequestSchema, BatchEachRequestSchema]),
)
export type BatchRequest = z.infer<typeof BatchRequestSchema>

export const BatchItemSuccessSchema = z.object({
  id,
  ok: z.literal(true),
  previous: PreviousMetaSchema,
  item: ItemMetaSnapshotSchema,
})
export type BatchItemSuccess = z.infer<typeof BatchItemSuccessSchema>

export const BatchItemResultSchema = z.union([
  BatchItemSuccessSchema,
  ItemFailureSchema,
])
export type BatchItemResult = z.infer<typeof BatchItemResultSchema>

export const BatchResponseSchema = named(
  'BatchResponse',
  z.object({
    rev,
    results: z
      .array(BatchItemResultSchema)
      .openapi({ description: 'One per item, in request order.' }),
  }),
)
export type BatchResponse = z.infer<typeof BatchResponseSchema>
