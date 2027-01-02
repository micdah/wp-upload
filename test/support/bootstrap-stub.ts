import type { Page } from '@playwright/test'
import { bootstrapPluginMissing } from '../../shared/fixtures/bootstrap.ts'
import type { Bootstrap } from '../../shared/schemas/index.ts'

// Plugin states the stack's WordPress can't be put in cheaply (no plugin, an update waiting):
// the page's `api/library/bootstrap` answers are the real ones, changed by `change`. Every other
// request, `plugin/download` included, reaches the real app.

export async function stubBootstrap(
  page: Page,
  change: (real: Bootstrap) => Bootstrap,
): Promise<void> {
  await page.route(
    (url) => url.pathname.endsWith('/api/library/bootstrap'),
    async (route) => {
      const response = await route.fetch()
      const real = (await response.json()) as Bootstrap
      await route.fulfill({ response, json: change(real) })
    },
  )
}

/** No companion plugin (onboarding), offering the zip the app really bundles. */
export function pluginMissing(real: Bootstrap): Bootstrap {
  return {
    ...bootstrapPluginMissing,
    plugin: {
      ...bootstrapPluginMissing.plugin,
      bundled: real.plugin?.bundled ?? null,
    },
  }
}

/** The installed plugin is older than the bundled zip (the update banner). */
export function pluginUpdateAvailable(real: Bootstrap): Bootstrap {
  if (!real.plugin) {
    throw new Error('the stack reports no plugin to stub an update for')
  }
  return {
    ...real,
    plugin: {
      ...real.plugin,
      state: 'update-available',
      version: '0.0.1',
      message: 'A newer version of the companion plugin is available.',
    },
  }
}
