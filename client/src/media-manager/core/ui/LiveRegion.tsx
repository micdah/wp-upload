import { VisuallyHidden } from '@mantine/core'
import { useEffect, useState } from 'react'
import { subscribeAnnouncements } from './announce'

// How long the region stays empty before new text goes in. Screen readers
// only speak a change, so clearing first makes a repeated message speak again.
const CLEAR_MS = 60

/** Messages appended while the region is empty are spoken together. */
function joined(messages: readonly string[]): string {
  return messages
    .map((message, index) =>
      index < messages.length - 1 && !/[.!?…]$/.test(message)
        ? `${message}.`
        : message,
    )
    .join(' ')
}

/** The app's one polite live region. Mount it once, near the root. */
export function LiveRegion() {
  const [text, setText] = useState('')
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending: string[] = []
    const unsubscribe = subscribeAnnouncements((message, append) => {
      pending = append ? [...pending, message] : [message]
      setText('')
      clearTimeout(timer)
      timer = setTimeout(() => {
        setText(joined(pending))
        pending = []
      }, CLEAR_MS)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [])
  return (
    <VisuallyHidden
      role='status'
      aria-live='polite'
      aria-atomic='true'
      data-mm-live-region=''
    >
      {text}
    </VisuallyHidden>
  )
}
