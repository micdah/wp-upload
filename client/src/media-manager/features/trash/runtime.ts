// What the trash commands need outside React: the media manager's
// QueryClient (bound by TrashRuntime, mounted with the toolbar), and the
// folder the user came to the Trash from, where leaving it goes (D16).

import type { QueryClient } from '@tanstack/react-query'
import type { FolderRef } from '../../../../../shared/library-api'
import { urlStore } from '../../core/url/useUrlState'

let client: QueryClient | null = null
const waiting: ((client: QueryClient) => void)[] = []
let lastFolder: Exclude<FolderRef, 'trash'> = 'all'

export function bindTrashQueryClient(next: QueryClient | null): void {
  client = next
  if (next) {
    for (const resolve of waiting.splice(0)) resolve(next)
  }
}

/** The bound client now, or null (availability checks can't wait). */
export function boundTrashQueryClient(): QueryClient | null {
  return client
}

/** The bound client; waits for the runtime when a command beats it. */
export function trashQueryClient(): Promise<QueryClient> {
  return client
    ? Promise.resolve(client)
    : new Promise((resolve) => waiting.push(resolve))
}

export function rememberFolder(folder: FolderRef): void {
  if (folder !== 'trash') {
    lastFolder = folder
  }
}

/**
 * Esc with nothing selected, or the bar's Back: the folder you came from,
 * else All files. The grid then has the keyboard.
 */
export function leaveTrash(): void {
  if (urlStore().get().folder !== 'trash') return
  urlStore().navigate({ folder: lastFolder })
  requestAnimationFrame(() => {
    const active = document.activeElement
    if (active === null || active === document.body) {
      document
        .querySelector<HTMLElement>('[data-mm-grid-scroll]')
        ?.focus({ preventScroll: true })
    }
  })
}
