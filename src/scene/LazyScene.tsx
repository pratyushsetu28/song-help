import { Suspense, lazy } from 'react'
import type { SceneState } from './Scene'

/**
 * Three.js is the largest thing in the bundle, so it is split out and fetched
 * only when there is something to look at. The CSS gradient underneath stays
 * as the fallback, which means a slow connection sees a finished-looking
 * interface immediately rather than a blank space.
 */
const Scene = lazy(() =>
  import('./Scene').then((module) => ({ default: module.Scene })),
)

export function LazyScene({ state }: { state: SceneState }) {
  // Under reduced motion the scene is skipped entirely: a constantly drifting
  // field is exactly what that preference exists to suppress, and the CSS
  // gradient alone still looks intentional.
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return null
  }

  return (
    <Suspense fallback={null}>
      <Scene state={state} />
    </Suspense>
  )
}

export type { SceneState }
