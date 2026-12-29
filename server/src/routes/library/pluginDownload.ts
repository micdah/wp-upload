import fs from 'node:fs'
import path from 'node:path'
import { PLUGIN_SLUG } from '../../../../shared/plugin-api.ts'
import { downloadPlugin } from '../../../../shared/routes/library.ts'
import { matchesIfNoneMatch } from '../../lib/library/cache.ts'
import { LibraryError } from '../../lib/library/errors.ts'
import { addRoute, createRouter, streamAnswer } from '../../lib/router.ts'
import { bundledPlugin, bundledPluginDir } from './bootstrap.ts'

// GET plugin/download: the companion plugin zip
// bundled with the app, for onboarding and the update screens. It
// answers whatever state the plugin on the site is in (no plugin guard).
// The zip and its `plugin.json` sit in the bundle directory bootstrap reads
// (env.pluginBundleDir: WPU_PLUGIN_BUNDLE_DIR, default plugin/dist).

export const pluginDownloadRouter = createRouter()

/** The zip the plugin build writes (plugin/scripts/build.mjs). */
export function bundledZipPath(): string {
  return path.join(bundledPluginDir(), `${PLUGIN_SLUG}.zip`)
}

function notBundled(): LibraryError {
  return new LibraryError(
    404,
    'plugin_not_bundled',
    'This installation of the app has no companion plugin zip to offer.',
  )
}

/** The zip's size, or null when there is no regular file. */
async function zipSize(zipPath: string): Promise<number | null> {
  try {
    const stat = await fs.promises.stat(zipPath)
    return stat.isFile() ? stat.size : null
  } catch {
    return null
  }
}

addRoute(pluginDownloadRouter, downloadPlugin, async (c) => {
  // The version comes from plugin.json, read once at startup.
  const version = bundledPlugin()?.version
  const zipPath = bundledZipPath()
  const size = version ? await zipSize(zipPath) : null
  if (!version || size === null) throw notBundled()

  const etag = `"${version}"`
  const caching = {
    'Cache-Control': 'private, max-age=0, must-revalidate',
    ETag: etag,
  }
  if (matchesIfNoneMatch(c, etag)) return c.body(null, 304, caching)

  const safeVersion = version.replace(/[^0-9A-Za-z.+-]/g, '')
  return streamAnswer(c, fs.createReadStream(zipPath), {
    ...caching,
    'Content-Type': 'application/zip',
    'Content-Length': String(size),
    'Content-Disposition': `attachment; filename="${PLUGIN_SLUG}-${safeVersion}.zip"`,
  })
})
