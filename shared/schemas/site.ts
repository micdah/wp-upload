// `bootstrap` and `rev`: the site, the plugin's state and the library revision.

import { z } from '@hono/zod-openapi'
import { INDEX_STATES, PLUGIN_STATES, WP_STATES } from '../constants.ts'
import {
  apiLevel,
  count,
  id,
  named,
  orNull,
  rev,
  version,
} from './primitives.ts'

export const WpUserCapsSchema = z.object({
  uploadFiles: z.boolean(),
  editPosts: z.boolean(),
  editOthersPosts: z.boolean(),
  deletePosts: z.boolean(),
  deleteOthersPosts: z.boolean(),
  manageOptions: z.boolean(),
})
export type WpUserCaps = z.infer<typeof WpUserCapsSchema>

export const WpUserSchema = named(
  'WpUser',
  z.object({
    id,
    name: z.string(),
    roles: z.array(z.string()),
    caps: WpUserCapsSchema,
  }),
  {
    description: 'The WordPress user behind the Application Password.',
  },
)
export type WpUser = z.infer<typeof WpUserSchema>

export const FileBirdInfoSchema = named(
  'FileBirdInfo',
  z.object({
    active: z.boolean().openapi({
      description: 'false: installed but inactive, so without folders.',
    }),
    version: z.string(),
    pro: z.boolean(),
    perUser: z.boolean(),
  }),
)
export type FileBirdInfo = z.infer<typeof FileBirdInfoSchema>

export const TrashConfigSchema = named(
  'TrashConfig',
  z.object({
    enabled: z.boolean().openapi({
      description: '`MEDIA_TRASH` is on and `EMPTY_TRASH_DAYS` is above 0.',
    }),
    days: count.openapi({ description: '`EMPTY_TRASH_DAYS`.' }),
  }),
)
export type TrashConfig = z.infer<typeof TrashConfigSchema>

export const MimeTypeDefSchema = z.object({
  extensions: z
    .array(z.string().regex(/^[a-z0-9]+$/))
    .min(1)
    .openapi({
      description: 'Lowercase, without dots.',
      example: ['jpg', 'jpeg', 'jpe'],
    }),
  mime: z.string().min(1),
})
export type MimeTypeDef = z.infer<typeof MimeTypeDefSchema>

export const UploadConfigSchema = z.object({
  maxBytes: count.openapi({
    description:
      'The smaller of WordPress’s upload limit and the server’s `MAX_FILE_SIZE_MB`.',
  }),
  mimes: z.array(MimeTypeDefSchema),
})
export type UploadConfig = z.infer<typeof UploadConfigSchema>

export const SiteUploadConfigSchema = named(
  'SiteUploadConfig',
  z.object({
    ...UploadConfigSchema.shape,
    concurrency: z.number().int().positive().openapi({
      description:
        'How many uploads and image jobs the server runs against WordPress at once (`UPLOAD_CONCURRENCY`).',
    }),
  }),
)
export type SiteUploadConfig = z.infer<typeof SiteUploadConfigSchema>

export const ImageSizeDefSchema = z.object({
  name: z.string().min(1),
  width: count,
  height: count,
  crop: z.boolean(),
})
export type ImageSizeDef = z.infer<typeof ImageSizeDefSchema>

export const ImageEditorConfigSchema = z.object({
  mimes: z.array(z.string()).openapi({
    description: 'MIME types the site’s image editor can edit in place.',
  }),
  bigImageThreshold: count.nullable().openapi({
    description: '`big_image_size_threshold`; null when disabled.',
  }),
})
export type ImageEditorConfig = z.infer<typeof ImageEditorConfigSchema>

export const IndexPartSchema = z.object({
  state: z.enum(INDEX_STATES),
  done: count.openapi({
    description: 'Items (media) or posts (usage) indexed so far.',
  }),
  total: count,
})
export type IndexPart = z.infer<typeof IndexPartSchema>

export const IndexStatusSchema = named(
  'IndexStatus',
  z.object({ media: IndexPartSchema, usage: IndexPartSchema }),
  {
    description:
      'The plugin’s indexes. While one isn’t `ready`, the server builds it in the background.',
  },
)
export type IndexStatus = z.infer<typeof IndexStatusSchema>

// ---------------------------------------------------------------------------
// bootstrap
// ---------------------------------------------------------------------------

export const ChangelogEntrySchema = z.object({
  version,
  date: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  changes: z.array(z.string()),
})
export type ChangelogEntry = z.infer<typeof ChangelogEntrySchema>

export const BundledPluginSchema = named(
  'BundledPlugin',
  z.object({
    version,
    api: apiLevel,
    features: z.array(z.string()),
    changelog: z.array(ChangelogEntrySchema).openapi({
      description:
        'Entries newer than the installed version; all of them when the plugin is missing.',
    }),
  }),
  {
    description: 'The plugin zip bundled in this app’s image.',
  },
)
export type BundledPlugin = z.infer<typeof BundledPluginSchema>

export const PluginStatusSchema = named(
  'PluginStatus',
  z.object({
    state: z.enum(PLUGIN_STATES).openapi({
      description: [
        '- `ok`: usable.',
        '- `update-available`: usable; a newer version is bundled, or `missingFeatures` isn’t empty.',
        '- `missing`: WordPress doesn’t know the plugin’s routes.',
        '- `forbidden`: the WordPress user may not upload files.',
        '- `outdated`, `too-new`: its API level doesn’t fit `required`.',
      ].join('\n'),
    }),
    version: version
      .nullable()
      .openapi({ description: 'The installed version; null when missing.' }),
    api: apiLevel.nullable().openapi({
      description: 'The installed API level; null when missing.',
    }),
    features: z.array(z.string()),
    missingFeatures: z.array(z.string()).openapi({
      description: 'Optional features this server wants and the plugin lacks.',
    }),
    required: z.object({ major: count, minMinor: count }).openapi({
      description:
        'The API level the server needs: this major, any minor from `minMinor`.',
    }),
    bundled: orNull(BundledPluginSchema).openapi({
      description: 'null without a bundled zip, e.g. in development.',
    }),
    message: z
      .string()
      .nullable()
      .openapi({ description: 'Why, for any state but `ok`.' }),
  }),
)
export type PluginStatus = z.infer<typeof PluginStatusSchema>

export const SiteInfoSchema = named(
  'SiteInfo',
  z.object({
    user: WpUserSchema,
    filebird: orNull(FileBirdInfoSchema).openapi({
      description: 'null when FileBird isn’t installed.',
    }),
    trash: TrashConfigSchema,
    upload: SiteUploadConfigSchema,
    imageSizes: z.array(ImageSizeDefSchema),
    imageEditor: ImageEditorConfigSchema,
    index: IndexStatusSchema,
  }),
)
export type SiteInfo = z.infer<typeof SiteInfoSchema>

export const BootstrapSchema = named(
  'Bootstrap',
  z.object({
    wp: z.object({
      state: z.enum(WP_STATES).openapi({
        description:
          '`auth_failed`: WordPress rejected the Application Password. `unreachable`: any other failure to get an answer.',
      }),
      message: z.string().nullable(),
    }),
    plugin: orNull(PluginStatusSchema).openapi({
      description: 'null unless `wp.state` is `ok`.',
    }),
    site: orNull(SiteInfoSchema).openapi({
      description: 'null unless `plugin.state` is `ok` or `update-available`.',
    }),
    rev: rev.nullable().openapi({ description: 'null when `site` is null.' }),
  }),
)
export type Bootstrap = z.infer<typeof BootstrapSchema>

// ---------------------------------------------------------------------------
// rev
// ---------------------------------------------------------------------------

/** The plugin's `GET /rev` (docs/plugin-api.md). */
export const PluginRevResponseSchema = z.object({
  rev,
  index: IndexStatusSchema,
})
export type PluginRevResponse = z.infer<typeof PluginRevResponseSchema>

export const RevResponseSchema = named(
  'RevResponse',
  z.object({
    ...PluginRevResponseSchema.shape,
    uploads: z.string().min(1).nullable().openapi({
      description:
        'Opaque. Changes whenever the server’s list of upload jobs gains or loses a job, and with every restart; null while the list is empty.',
    }),
  }),
)
export type RevResponse = z.infer<typeof RevResponseSchema>
