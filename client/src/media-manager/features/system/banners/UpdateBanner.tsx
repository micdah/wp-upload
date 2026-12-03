// `plugin.state: 'update-available'` (plan §2.6): the app runs, and this
// notice offers the update: the version, what the missing optional features
// would give, the zip and the change list. Dismissed until the bundled
// version changes (D83).

import { Button } from '@mantine/core'
import { useId, useState } from 'react'
import type { PluginStatus } from '../../../../../../shared/library-api'
import { PluginIcon } from '../../../core/ui/icons'
import { Changelog } from '../shared/Changelog'
import { PluginDownload } from '../shared/PluginDownload'
import { bundleIsNewer, missingFeaturesText } from '../shared/plugin'
import { Banner } from './Banner'
import classes from './Banners.module.css'

export function UpdateBanner({
  plugin,
  onDismiss,
}: {
  plugin: PluginStatus
  onDismiss: () => void
}) {
  const changesId = useId()
  const [showChanges, setShowChanges] = useState(false)
  const changes = plugin.bundled?.changelog ?? []
  const newer = bundleIsNewer(plugin) ? plugin.bundled : null
  const missing = missingFeaturesText(plugin.missingFeatures)
  return (
    <Banner
      kind='update'
      tone='neutral'
      label='Plugin update'
      icon={<PluginIcon size={18} />}
      onDismiss={onDismiss}
      dismissLabel='Dismiss the plugin update notice'
      actions={
        <>
          {changes.length > 0 && (
            <Button
              type='button'
              size='xs'
              variant='subtle'
              color='gray'
              aria-expanded={showChanges}
              aria-controls={changesId}
              onClick={() => setShowChanges((open) => !open)}
            >
              What’s new
            </Button>
          )}
          {plugin.bundled && (
            <PluginDownload
              bundled={plugin.bundled}
              size='xs'
              variant='default'
            />
          )}
        </>
      }
    >
      <p className={classes.text}>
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
      {showChanges && (
        <div id={changesId} className={classes.changes}>
          <Changelog entries={changes} />
        </div>
      )}
    </Banner>
  )
}
