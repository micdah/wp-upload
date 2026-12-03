// The QueryClient for the editor's commands (outside React). EditorOverlay,
// which the shell always mounts, binds it.

import type { QueryClient } from '@tanstack/react-query'

let client: QueryClient | null = null

export function bindEditorClient(next: QueryClient | null): void {
  client = next
}

export function editorClient(): QueryClient | null {
  return client
}
