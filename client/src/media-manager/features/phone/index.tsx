// The `phone` feature: the phone chrome below 600 px. Its parts are one
// lazy chunk (chrome.tsx) that loads only at phone width; each export here
// renders nothing at any other width. The tablet and phone layouts
// themselves are breakpoint CSS next to what they lay out.

import { type ComponentType, lazy, Suspense } from 'react'
import { useCore, viewportForWidth } from '../../core/state'
import type { Chrome } from './chrome'

let chrome: Promise<Chrome> | null = null

function load(): Promise<Chrome> {
  chrome ??= import('./chrome').then((module) => module.chrome)
  return chrome
}

function phoneOnly(part: keyof Chrome): ComponentType {
  const Part = lazy(() => load().then((parts) => ({ default: parts[part] })))
  // biome-ignore lint/correctness/noComponentHookFactories: called only at module level, so each component keeps its identity.
  return function PhoneOnly() {
    const phone = useCore((state) => state.viewport === 'phone')
    return phone ? (
      <Suspense fallback={null}>
        <Part />
      </Suspense>
    ) : null
  }
}

/** The toolbar's brand mark and current folder, after the (hidden) wordmark. */
export const PhoneBreadcrumb = phoneOnly('Breadcrumb')
/** The toolbar's More menu, last in the toolbar. */
export const PhoneMoreMenu = phoneOnly('MoreMenu')
/** The inspector sheet's grab handle, first in the sheet. */
export const SheetHandle = phoneOnly('SheetHandle')

/** The shell's mount point for phone-wide chrome; nothing needs it yet. */
export function PhoneChrome() {
  return null
}

/** Fetches the chunk at start-up on a phone, before the shell asks for it. */
export function register(): void {
  if (
    typeof window !== 'undefined' &&
    viewportForWidth(window.innerWidth) === 'phone'
  ) {
    void load()
  }
}
