// Wording about the companion plugin shared by the screens and banners.

import type { PluginStatus } from '../../../../../../shared/library-api'
import { PLUGIN_FEATURES_MISSING_MESSAGE } from '../../../../../../shared/plugin-api'

/** What an optional plugin feature gives the user, by `features[]` name. */
const FEATURE_NAMES: Record<string, string> = {
  'facets-controls': 'filter counts that follow the other active filters',
}

/** bootstrap's message for missing optional features, in the user's terms. */
export function missingFeaturesText(missing: readonly string[]): string | null {
  if (missing.length === 0) {
    return null
  }
  const names = missing.map((feature) => FEATURE_NAMES[feature] ?? feature)
  return PLUGIN_FEATURES_MISSING_MESSAGE.replace('{features}', names.join(', '))
}

/** "1.0.3 (API 1.1)", or just the version when the API level is unknown. */
export function installedVersion(plugin: PluginStatus): string {
  if (plugin.version === null) {
    return 'unknown'
  }
  return plugin.api ? `${plugin.version} (API ${plugin.api})` : plugin.version
}

/** "API 1.1 or newer": what this app needs. */
export function requiredApi(plugin: PluginStatus): string {
  return `API ${plugin.required.major}.${plugin.required.minMinor} or newer`
}

/** `major.minor.patch` as numbers; a pre-release suffix is ignored. */
function versionParts(version: string): number[] {
  const release = version.split('-')[0] ?? ''
  return release.split('.').map((part) => Number.parseInt(part, 10) || 0)
}

/** The bundled zip is a newer version than the installed plugin (semver). */
export function bundleIsNewer(plugin: PluginStatus): boolean {
  if (plugin.bundled === null) {
    return false
  }
  if (plugin.version === null) {
    return true
  }
  const bundled = versionParts(plugin.bundled.version)
  const installed = versionParts(plugin.version)
  for (let index = 0; index < 3; index += 1) {
    const difference = (bundled[index] ?? 0) - (installed[index] ?? 0)
    if (difference !== 0) {
      return difference > 0
    }
  }
  return false
}
