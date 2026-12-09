// The update-available wording the banner, the toolbar's update popover and
// the outdated screen share.

import type { PluginStatus } from '../../../../../../shared/library-api'
import { bundleIsNewer, missingFeaturesText } from './plugin'
import classes from './Shared.module.css'

/** The versions (installed → available) and what the update would add. */
export function UpdateSummary({
  plugin,
  className,
}: {
  plugin: PluginStatus
  className?: string
}) {
  const newer = bundleIsNewer(plugin) ? plugin.bundled : null
  const missing = missingFeaturesText(plugin.missingFeatures)
  return (
    <p className={className}>
      {newer ? (
        <>
          <strong>Companion plugin {newer.version} is available.</strong> This
          site has {plugin.version ?? 'an older version'}.
        </>
      ) : (
        !missing && plugin.message
      )}
      {missing && <> {missing}</>}
    </p>
  )
}

/** How to install an update from the zip. */
export function UpdateSteps({ className }: { className?: string }) {
  return (
    <p className={className}>
      In wp-admin, go to Plugins → Add New → Upload Plugin, choose the zip and
      confirm <em>Replace current with uploaded</em>. This needs an
      Administrator. If the plugin is in{' '}
      <code className={classes.code}>mu-plugins</code>, replace its file there
      instead.
    </p>
  )
}
