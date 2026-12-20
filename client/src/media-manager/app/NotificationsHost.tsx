// Mantine's notifications container, in its own lazy chunk (the
// initial chunk has a size budget): its component, transitions and styles are about
// 10 kB gzip and are only needed once a toast shows. `toast()` talks to
// Mantine's notifications store, which is tiny and loaded with core/ui; a
// toast raised before this chunk arrives is shown once it mounts.
//
// On a phone toasts span the width (less Mantine's margins).
// The width comes from a media query. Toasts stack above the upload tray
// (NotificationsHost.module.css).

import '@mantine/core/styles/Notification.layer.css'
import '@mantine/notifications/styles.layer.css'
import { Notifications } from '@mantine/notifications'
import { useEffect, useSyncExternalStore } from 'react'
import classes from './NotificationsHost.module.css'

const PHONE_QUERY = '(width < 600px)'

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

const isPhone = () => window.matchMedia(PHONE_QUERY).matches

/** The inspector keeps focused controls clear of the toasts by this. */
const TOASTS_OFFSET_VAR = '--mm-toasts-h'

// The room the toasts take at the bottom of the viewport, on <html>, while
// any show. The stack also moves when the tray under it grows (a `bottom`
// transition), hence transitionend. Mantine's portal mounts the stack after
// this component's effects have run, so it is waited for.
function useToastsOffset(position: string) {
  useEffect(() => {
    const root = document.documentElement
    const selector = `.${classes.root}[data-position="${position}"]`
    let detach: (() => void) | null = null
    const attach = (stack: HTMLElement) => {
      const update = () => {
        if (stack.offsetHeight === 0) {
          root.style.removeProperty(TOASTS_OFFSET_VAR)
          return
        }
        const room = window.innerHeight - stack.getBoundingClientRect().top
        root.style.setProperty(TOASTS_OFFSET_VAR, `${Math.max(0, room)}px`)
      }
      update()
      const observer = new ResizeObserver(update)
      observer.observe(stack)
      stack.addEventListener('transitionend', update)
      window.addEventListener('resize', update)
      detach = () => {
        observer.disconnect()
        stack.removeEventListener('transitionend', update)
        window.removeEventListener('resize', update)
      }
    }
    const found = document.querySelector<HTMLElement>(selector)
    const waiting = new MutationObserver(() => {
      const stack = document.querySelector<HTMLElement>(selector)
      if (stack) {
        waiting.disconnect()
        attach(stack)
      }
    })
    if (found) {
      attach(found)
    } else {
      waiting.observe(document.body, { childList: true, subtree: true })
    }
    return () => {
      waiting.disconnect()
      detach?.()
      root.style.removeProperty(TOASTS_OFFSET_VAR)
    }
  }, [position])
}

export default function NotificationsHost() {
  const phone = useSyncExternalStore(subscribe, isPhone)
  const position = phone ? 'bottom-center' : 'bottom-right'
  useToastsOffset(position)
  return (
    <Notifications
      position={position}
      zIndex='var(--z-toast)'
      containerWidth={phone ? '100%' : undefined}
      classNames={{ root: classes.root }}
    />
  )
}
