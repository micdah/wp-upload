import { readFileSync } from 'node:fs'
import { PluginIdentitySchema } from '../../shared/library-api.schema.ts'
import { PLUGIN_FEATURES } from '../../shared/library-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import {
  anonymous,
  apiAtLeast,
  author,
  editor,
  expectError,
  info,
  PLUGIN,
  parse,
  resetVariant,
  setVariant,
} from '../support/plugin-api.ts'

// The companion plugin's GET /info.

/** The FileBird version dev/seed.sh installs. */
function pinnedFileBirdVersion(): string {
  const seedScript = readFileSync(
    new URL('../../dev/seed.sh', import.meta.url),
    'utf8',
  )
  const version = seedScript.match(/^filebird_version="([^"]+)"$/m)?.[1]
  if (!version) {
    throw new Error('dev/seed.sh pins no filebird_version')
  }
  return version
}

test.describe.configure({ mode: 'default' })

test.describe('GET /info', () => {
  test('identifies the plugin first, then describes the site', async () => {
    const reply = await editor.get(`${PLUGIN}/info`)
    expect(reply.status).toBe(200)
    expect(Object.keys(reply.body).slice(0, 4)).toEqual([
      'plugin',
      'version',
      'api',
      'features',
    ])
    const body = await info()
    expect(body.plugin).toBe('wp-upload-companion')
    expect(apiAtLeast(body.api, '1.0')).toBe(true)
    expect(body.version).toMatch(/^1\.0\.0/)
    expect(body.install).toBe('plugin')
    expect(body.wpVersion).toMatch(/^[0-9]+\.[0-9]+/)
  })

  test('lists the read features, in PLUGIN_FEATURES order, without unknown names', async () => {
    const { features } = await info()
    for (const feature of ['collection', 'facets', 'folders', 'maintenance']) {
      expect(features).toContain(feature)
    }
    const known: readonly string[] = PLUGIN_FEATURES
    expect(features.every((feature) => known.includes(feature))).toBe(true)
    const positions = features.map((feature) => known.indexOf(feature))
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  test('describes the Editor app user', async () => {
    const { user } = await info()
    expect(user.roles).toContain('editor')
    expect(user.caps).toEqual({
      uploadFiles: true,
      editPosts: true,
      editOthersPosts: true,
      deletePosts: true,
      deleteOthersPosts: true,
      manageOptions: false,
    })
  })

  test('reports FileBird Lite as active, not Pro, shared tree', async () => {
    const { filebird } = await info()
    expect(filebird).toEqual({
      active: true,
      version: pinnedFileBirdVersion(),
      pro: false,
      perUser: false,
    })
  })

  test('reports upload limits, image sizes, the image editor, index and rev', async () => {
    const body = await info()
    expect(body.upload.maxBytes).toBeGreaterThan(0)
    const jpeg = body.upload.mimes.find((mime) => mime.mime === 'image/jpeg')
    expect(jpeg?.extensions).toEqual(expect.arrayContaining(['jpg', 'jpeg']))
    expect(body.imageSizes.map((size) => size.name)).toEqual(
      expect.arrayContaining(['thumbnail', 'medium', 'large']),
    )
    expect(body.imageEditor.mimes).toContain('image/jpeg')
    expect(body.imageEditor.bigImageThreshold).toBe(2560)
    expect(body.index.media.state).toBe('ready')
    expect(body.index.media.done).toBe(body.index.media.total)
    expect(body.index.media.total).toBeGreaterThan(0)
    expect(body.rev).toMatch(/^[0-9]+$/)
  })

  test('answers 403 wpu_forbidden with identification, never 401, without upload_files', async () => {
    const reply = await anonymous.get(`${PLUGIN}/info`)
    expectError(reply, 403, 'wpu_forbidden')
    parse(PluginIdentitySchema.omit({ features: true }), reply.body.data)
    expect(reply.body.data.plugin).toBe('wp-upload-companion')
    expect(apiAtLeast(reply.body.data.api, '1.0')).toBe(true)
    expect(reply.headers.get('www-authenticate')).toBeNull()
  })

  test('describes an Author', async () => {
    const { user } = await info(author)
    expect(user.roles).toContain('author')
    expect(user.caps.uploadFiles).toBe(true)
    expect(user.caps.editOthersPosts).toBe(false)
    expect(user.caps.deleteOthersPosts).toBe(false)
  })
})

test.describe('GET /info with FileBird variants', () => {
  test.afterEach(() => resetVariant())

  test('reports FileBird installed but inactive', async () => {
    await setVariant({ filebird: 'off' })
    const { filebird } = await info()
    expect(filebird).toEqual({
      active: false,
      version: pinnedFileBirdVersion(),
      pro: false,
      perUser: false,
    })
  })

  test('reports per-user mode', async () => {
    await setVariant({ peruser: 'on' })
    const { filebird } = await info()
    expect(filebird?.perUser).toBe(true)
  })

  test('reports the Trash when MEDIA_TRASH is on', async () => {
    await setVariant({ trash: 'on' })
    const { trash } = await info()
    expect(trash.enabled).toBe(true)
    expect(trash.days).toBeGreaterThan(0)
  })
})
