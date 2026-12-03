// What the user dismissed (D83): the "update available" notice until the
// bundled plugin version changes (localStorage, keyed by that version), the
// Author banner for the browser session (sessionStorage) or until a logout
// (D88). Blocked storage just means the banner shows again.

import { onSessionReset } from '../../../core/state/sessionReset'

export const UPDATE_DISMISSED_KEY = 'wpu-mm-plugin-update-dismissed'
export const AUTHOR_DISMISSED_KEY = 'wpu-mm-author-banner-dismissed'

type StorageKind = 'localStorage' | 'sessionStorage'

function read(kind: StorageKind, key: string): string | null {
  try {
    return window[kind].getItem(key)
  } catch {
    return null
  }
}

function write(kind: StorageKind, key: string, value: string): void {
  try {
    window[kind].setItem(key, value)
  } catch {
    // Storage blocked: dismissed until the page reloads.
  }
}

/** The version the update notice was dismissed for, if any. */
export function dismissedUpdateVersion(): string | null {
  return read('localStorage', UPDATE_DISMISSED_KEY)
}

export function dismissUpdate(version: string): void {
  write('localStorage', UPDATE_DISMISSED_KEY, version)
}

export function authorBannerDismissed(): boolean {
  return read('sessionStorage', AUTHOR_DISMISSED_KEY) !== null
}

export function dismissAuthorBanner(): void {
  write('sessionStorage', AUTHOR_DISMISSED_KEY, '1')
}

export function clearAuthorDismissal(): void {
  try {
    window.sessionStorage.removeItem(AUTHOR_DISMISSED_KEY)
  } catch {
    // Storage blocked: nothing was stored.
  }
}

// Registered when this chunk loads, which dismissing needs (D88).
onSessionReset(clearAuthorDismissal)

/**
 * What an update notice is remembered by: the bundled version, or (without
 * a bundled zip, when only optional features are missing) the installed one.
 */
export function updateKey(
  bundledVersion: string | null,
  installed: string | null,
): string {
  return bundledVersion ?? `installed-${installed ?? 'unknown'}`
}
