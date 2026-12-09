import { lazy, Suspense } from 'react'

// Lazy, so the entry chunk stays small and holds no media-manager code.
const MediaManagerApp = lazy(
  () => import('./media-manager/app/MediaManagerApp'),
)

export default function App() {
  return (
    <Suspense fallback={null}>
      <MediaManagerApp />
    </Suspense>
  )
}
