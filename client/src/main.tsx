import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// No provider and no CSS here: the media manager is a lazy chunk, so the entry
// stays small, and it mounts its own Mantine provider, theme and styles. It
// renders once that chunk has loaded rather than through React.lazy: a lazy
// root commits its empty fallback first, and React then holds the app back
// until 300 ms after that fallback appeared, which delayed every load.
const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element #root not found')

void import('./media-manager/app/MediaManagerApp').then(
  ({ default: MediaManagerApp }) => {
    createRoot(rootElement).render(
      <StrictMode>
        <MediaManagerApp />
      </StrictMode>,
    )
  },
)
