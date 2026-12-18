// Copying to the clipboard, with a toast that says whether it worked.

import { toast } from './toast'

/** Copies text to the clipboard, also where the async API isn't there. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Denied or unavailable: try the old way.
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.append(area)
  area.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  area.remove()
  return copied
}

export async function copyUrl(url: string): Promise<void> {
  if (await copyText(url)) {
    toast({ message: 'URL copied', tone: 'success' })
  } else {
    toast({ message: 'Couldn’t copy the URL', tone: 'error' })
  }
}
