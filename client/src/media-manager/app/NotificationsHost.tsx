// Mantine's notifications container, in its own lazy chunk (plan §9's
// initial-chunk budget): its component, transitions and styles are about
// 10 kB gzip and are only needed once a toast shows. `toast()` talks to
// Mantine's notifications store, which is tiny and loaded with core/ui; a
// toast raised before this chunk arrives is shown once it mounts.
//
// On a phone (system.md §5) toasts span the width (less Mantine's margins).
// The width comes from a media query. Toasts stack above the upload tray
// (NotificationsHost.module.css).

import '@mantine/core/styles/Notification.layer.css'
import '@mantine/notifications/styles.layer.css'
import { Notifications } from '@mantine/notifications'
import { useSyncExternalStore } from 'react'
import classes from './NotificationsHost.module.css'

const PHONE_QUERY = '(width < 600px)'

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

const isPhone = () => window.matchMedia(PHONE_QUERY).matches

export default function NotificationsHost() {
  const phone = useSyncExternalStore(subscribe, isPhone)
  return (
    <Notifications
      position={phone ? 'bottom-center' : 'bottom-right'}
      containerWidth={phone ? '100%' : undefined}
      classNames={{ root: classes.root }}
    />
  )
}
