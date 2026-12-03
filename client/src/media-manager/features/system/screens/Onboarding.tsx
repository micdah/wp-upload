// Onboarding (system.md §3 "Plugin-missing onboarding", screens.md S14):
// `plugin.state: 'missing'`. What the plugin is and why, what it adds,
// three steps, and Check again. No link to the old upload page (D1c).

import type { ReactNode } from 'react'
import {
  DeleteIcon,
  FoldersIcon,
  RetryIcon,
  UsageIcon,
} from '../../../core/ui/icons'
import { NoBundledZip, PluginDownload } from '../shared/PluginDownload'
import sharedClasses from '../shared/Shared.module.css'
import { CheckAgain } from './CheckAgain'
import classes from './Screens.module.css'
import { SystemScreen } from './SystemScreen'
import type { PluginScreenProps } from './types'

/** What the plugin adds. */
const FEATURES: { icon: ReactNode; title: string; text: string }[] = [
  {
    icon: <FoldersIcon size={20} />,
    title: 'Folders',
    text: 'Reads and moves FileBird folders',
  },
  {
    icon: <UsageIcon size={20} />,
    title: 'Where it’s used',
    text: 'Finds the posts and pages that use each file',
  },
  {
    icon: <DeleteIcon size={20} />,
    title: 'Trash and restore',
    text: 'Restores media from the WordPress trash',
  },
  {
    icon: <RetryIcon size={20} />,
    title: 'Regenerate and replace',
    text: 'Rebuilds thumbnails and swaps files in place',
  },
]

export function Onboarding({ plugin, onCheck }: PluginScreenProps) {
  return (
    <SystemScreen title='Install the companion plugin to use the media manager'>
      <p className={classes.lead}>
        The media manager needs a small WordPress plugin for what the REST API
        doesn’t offer on its own.{' '}
        {plugin.message ?? 'It wasn’t found on the WordPress site.'}
      </p>

      <ul className={classes.features} aria-label='What the plugin adds'>
        {FEATURES.map((feature) => (
          <li key={feature.title}>
            <span className={classes.featureIcon} aria-hidden>
              {feature.icon}
            </span>
            <span className={classes.featureText}>
              <strong>{feature.title}</strong>
              <span>{feature.text}</span>
            </span>
          </li>
        ))}
      </ul>

      <ol className={classes.steps} aria-label='How to install it'>
        <li>
          <span className={classes.stepText}>
            <strong>Download the plugin</strong>
            {plugin.bundled ? (
              <span>
                A regular WordPress plugin zip with a single PHP file inside.
              </span>
            ) : (
              <NoBundledZip />
            )}
          </span>
          {plugin.bundled && (
            <span className={classes.stepAction}>
              <PluginDownload bundled={plugin.bundled} variant='default' />
            </span>
          )}
        </li>
        <li>
          <span className={classes.stepText}>
            <strong>Install it in WordPress</strong>
            <span>
              In wp-admin, go to Plugins → Add New → Upload Plugin, choose the
              zip and activate it. This needs an Administrator. The same single
              PHP file can go in{' '}
              <code className={sharedClasses.code}>wp-content/mu-plugins/</code>{' '}
              instead, so it’s always on.
            </span>
          </span>
        </li>
        <li>
          <span className={classes.stepText}>
            <strong>Check again</strong>
            <span>
              No settings needed. The media manager opens as soon as the plugin
              answers.
            </span>
          </span>
        </li>
      </ol>

      <CheckAgain
        primary
        pluginState={plugin.state}
        onCheck={onCheck}
        stillText='still not found. Is it in mu-plugins, or activated?'
      />
    </SystemScreen>
  )
}
