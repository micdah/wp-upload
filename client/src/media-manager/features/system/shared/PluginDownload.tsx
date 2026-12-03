import { Button } from '@mantine/core'
import type { BundledPlugin } from '../../../../../../shared/library-api'
import { libraryApi } from '../../../core/data/api'
import { DownloadIcon } from '../../../core/ui/icons'
import classes from './Shared.module.css'

/** The bundled plugin zip (`plugin/download`). */
export function PluginDownload({
  bundled,
  size = 'sm',
  variant = 'filled',
}: {
  bundled: BundledPlugin
  size?: 'xs' | 'sm'
  variant?: 'filled' | 'default'
}) {
  return (
    <Button
      component='a'
      href={libraryApi.pluginDownloadUrl()}
      download
      size={size}
      variant={variant}
      leftSection={<DownloadIcon size={16} aria-hidden />}
    >
      Download plugin {bundled.version}
    </Button>
  )
}

/**
 * Without a bundled zip (dev builds: `bundled: null`, and `plugin/download`
 * answers 404 `plugin_not_bundled`), where the plugin comes from instead.
 */
export function NoBundledZip() {
  return (
    <span className={classes.note} data-mm-no-zip=''>
      This build of the app has no plugin zip. Build one from the app’s source
      with <code className={classes.code}>npm run build -w plugin</code>, or use
      an app image that bundles it.
    </span>
  )
}
