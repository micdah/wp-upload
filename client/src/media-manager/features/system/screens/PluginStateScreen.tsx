// The blocking plugin states (plan §2.6, server-api.md §7.1 "What the client
// shows"): `outdated`, `too-new` and `forbidden`. Each says what is wrong
// and who can fix it, shows the plugin's own message, and offers Check again.

import { useId } from 'react'
import type { PluginStatus } from '../../../../../../shared/library-api'
import { Changelog } from '../shared/Changelog'
import { NoBundledZip, PluginDownload } from '../shared/PluginDownload'
import { installedVersion, requiredApi } from '../shared/plugin'
import sharedClasses from '../shared/Shared.module.css'
import { CheckAgain } from './CheckAgain'
import classes from './Screens.module.css'
import { SystemScreen } from './SystemScreen'
import type { PluginScreenProps } from './types'

export function PluginStateScreen(props: PluginScreenProps) {
  const { plugin } = props
  switch (plugin.state) {
    case 'outdated':
      return <OutdatedScreen {...props} />
    case 'too-new':
      return <TooNewScreen {...props} />
    case 'forbidden':
      return <ForbiddenScreen {...props} />
    default:
      // Boot shows the app or the onboarding in the other states.
      return null
  }
}

/** The plugin's own reason, when it gives one (e.g. D27's minimums). */
function PluginMessage({ plugin }: { plugin: PluginStatus }) {
  if (!plugin.message) {
    return null
  }
  return (
    <p className={classes.message} data-mm-plugin-message=''>
      {plugin.message}
    </p>
  )
}

function OutdatedScreen({ plugin, onCheck }: PluginScreenProps) {
  const changesId = useId()
  const changes = plugin.bundled?.changelog ?? []
  return (
    <SystemScreen title='Update the companion plugin'>
      <p className={classes.lead}>
        This app needs the companion plugin at {requiredApi(plugin)}. The
        WordPress site has version {installedVersion(plugin)}. Until it’s
        updated, the media manager can’t open.
      </p>
      <PluginMessage plugin={plugin} />
      <div className={classes.block}>
        {plugin.bundled ? (
          <div>
            <PluginDownload bundled={plugin.bundled} />
          </div>
        ) : (
          <NoBundledZip />
        )}
        <p className={classes.body}>
          In wp-admin, go to Plugins → Add New → Upload Plugin, choose the zip
          and confirm <em>Replace current with uploaded</em>. This needs an
          Administrator. If the plugin is in{' '}
          <code className={sharedClasses.code}>mu-plugins</code>, replace its
          file there instead.
        </p>
      </div>
      {changes.length > 0 && (
        <section className={classes.block} aria-labelledby={changesId}>
          <h2 id={changesId} className={classes.subhead}>
            What’s new
          </h2>
          <Changelog entries={changes} />
        </section>
      )}
      <CheckAgain
        primary
        pluginState={plugin.state}
        onCheck={onCheck}
        stillText={`still version ${plugin.version ?? 'unknown'}.`}
      />
    </SystemScreen>
  )
}

function TooNewScreen({ plugin, onCheck }: PluginScreenProps) {
  return (
    <SystemScreen title='Update this app'>
      <p className={classes.lead}>
        The companion plugin on the WordPress site, version{' '}
        {installedVersion(plugin)}, is newer than this app understands. Ask
        whoever runs this app to update it.
      </p>
      <PluginMessage plugin={plugin} />
      <CheckAgain
        pluginState={plugin.state}
        onCheck={onCheck}
        stillText='the plugin is still newer than this app.'
      />
    </SystemScreen>
  )
}

function ForbiddenScreen({ plugin, onCheck }: PluginScreenProps) {
  return (
    <SystemScreen title='This app needs a WordPress Editor account'>
      <p className={classes.lead}>
        The WordPress user this app signs in as can’t upload files, so the media
        manager can’t open. An Administrator can give that user the Editor role
        in wp-admin under Users, or whoever runs this app can switch it to an
        Editor’s Application Password.
      </p>
      <PluginMessage plugin={plugin} />
      <CheckAgain
        primary
        pluginState={plugin.state}
        onCheck={onCheck}
        stillText='the account still can’t upload files.'
      />
    </SystemScreen>
  )
}
