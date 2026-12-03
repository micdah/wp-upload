// The banners row's content (system.md §3), a lazy chunk SystemBanners loads
// only when something is due: the loading hairline on top, then offline
// above update-available above Author.

import { Button } from '@mantine/core'
import { useState } from 'react'
import { useCore } from '../../../core/state'
import { AuthorBanner } from './AuthorBanner'
import classes from './Banners.module.css'
import {
  authorBannerDismissed,
  dismissAuthorBanner,
  dismissedUpdateVersion,
  dismissUpdate,
  updateKey,
} from './dismissal'
import { bannerId } from './focus'
import { OfflineBanner } from './OfflineBanner'
import { UpdateBanner } from './UpdateBanner'

export default function Banners({ loading }: { loading: boolean }) {
  const offline = useCore((state) => state.connectivity.state !== 'online')
  const plugin = useCore((state) => state.bootstrap?.plugin ?? null)
  const author = useCore(
    (state) => state.bootstrap?.site?.user.caps.editOthersPosts === false,
  )
  const [dismissedUpdate, setDismissedUpdate] = useState(dismissedUpdateVersion)
  const [authorDismissed, setAuthorDismissed] = useState(authorBannerDismissed)

  const [expanded, setExpanded] = useState(false)

  const update =
    plugin?.state === 'update-available'
      ? updateKey(plugin.bundled?.version ?? null, plugin.version)
      : null
  const showUpdate = update !== null && update !== dismissedUpdate
  const showAuthor = author && !authorDismissed
  const shown = [
    offline && 'offline',
    showUpdate && 'update',
    showAuthor && 'author',
  ].filter((kind) => kind !== false)
  // Down to one banner: a later one mustn't arrive already expanded.
  if (expanded && shown.length <= 1) {
    setExpanded(false)
  }

  return (
    <div
      className={classes.row}
      data-mm-banners=''
      data-expanded={expanded || undefined}
    >
      {loading && <LoadingHairline />}
      {offline && <OfflineBanner />}
      {plugin && showUpdate && (
        <UpdateBanner
          plugin={plugin}
          onDismiss={() => {
            dismissUpdate(update)
            setDismissedUpdate(update)
          }}
        />
      )}
      {showAuthor && (
        <AuthorBanner
          onDismiss={() => {
            dismissAuthorBanner()
            setAuthorDismissed(true)
          }}
        />
      )}
      {shown.length > 1 && (
        // Phone only (CSS): the first banner shows, the rest on request.
        // The name stays put; aria-expanded tells the state.
        <div className={classes.more} data-mm-no-select=''>
          <Button
            variant='subtle'
            color='gray'
            size='compact-xs'
            aria-expanded={expanded}
            aria-controls={shown.slice(1).map(bannerId).join(' ')}
            onClick={() => setExpanded(!expanded)}
            rightSection={
              <span className={classes.moreCount} aria-hidden>
                {shown.length - 1}
              </span>
            }
          >
            More notices
          </Button>
        </div>
      )}
    </div>
  )
}

/**
 * The 2 px accent hairline while the current view's collection or facets
 * load for the first time (never for rev refetches); static under reduced
 * motion. Never a spinner in content.
 */
function LoadingHairline() {
  return (
    <div
      className={classes.hairline}
      role='progressbar'
      aria-label='Loading this view'
      data-mm-hairline=''
    >
      <div className={classes.hairlineBar} />
    </div>
  )
}
