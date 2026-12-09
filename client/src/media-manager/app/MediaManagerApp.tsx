import type { QueryClient } from '@tanstack/react-query'
import { AuthGate } from './auth/AuthGate'
import { Boot } from './boot/Boot'
import { registerFeatures } from './features'
import { AppProviders } from './providers'
import { registerCoreCommands } from './runtime'

// Core first, so features see core's commands and keymap when they register.
registerCoreCommands()
registerFeatures()

// Entry of the lazily loaded media-manager chunk, which mounts its own Mantine
// provider. Order: providers → session (login) → boot (plugin check first) →
// shell.
export default function MediaManagerApp({
  queryClient,
}: {
  /** Tests pass one from createLibraryQueryClient; else one per mount. */
  queryClient?: QueryClient
}) {
  return (
    <AppProviders queryClient={queryClient}>
      <AuthGate>
        <Boot />
      </AuthGate>
    </AppProviders>
  )
}
