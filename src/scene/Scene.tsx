import { Canvas } from '@react-three/fiber'
import { useEffect, useState } from 'react'
import { Atmosphere } from './Atmosphere'
import { Motes } from './Motes'
import type { OrbState } from './Orb'
import { Speaker } from './Speaker'

export type SceneState = OrbState

/**
 * True once there is room to set the speaker beside the controls instead of
 * above them.
 *
 * This has to agree with the breakpoint in App.css, where the same width
 * switches the content into a right-hand column. The two layers cannot see
 * each other, so if they disagree the speaker and the panels end up in the
 * same half of the frame - which is exactly how the review screen came to be
 * drawn across the speaker's face.
 */
const WIDE = '(min-width: 48rem) and (min-height: 34rem)'

/**
 * Short viewports, where the content cannot spare the room the object wants.
 *
 * Mirrors the floor in `--stage-top`: below this height the CSS stops
 * reserving a share of the viewport and starts reserving what is left over
 * after the content, so the speaker has to give way rather than be drawn
 * across the chord chart.
 */
const SHORT = '(max-height: 47.5rem)'

function useMatch(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  )

  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])

  return matches
}

/**
 * The whole visual world: atmosphere behind, orb at the centre, motes drifting
 * through. This is the interface itself rather than a background for one - the
 * UI floats over it, so the scene is what you are actually looking at.
 */
export function Scene({ state }: { state: SceneState }) {
  const wide = useMatch(WIDE)
  const short = useMatch(SHORT)

  return (
    <div className="scene" aria-hidden="true">
      <Canvas
        // Cap DPR at 1.5: phones report 3+ and the extra fragments are
        // invisible on soft, low-frequency visuals like these.
        dpr={[1, 1.5]}
        camera={{ position: [0, 0, 5], fov: 55 }}
        gl={{
          antialias: false,
          powerPreference: 'high-performance',
          alpha: false,
        }}
      >
        <Atmosphere hue={hueOf(state)} energy={state.level} />
        {/* Two lights only, no shadows: the speaker's metal needs a direction
            to catch, and anything more is wasted on a scene this dark. */}
        {/* Warm key, cooler fill. The key was a mint tint left over from the
            dark theme, which turned every warm material sage-green - the
            companion's skin most visibly. Light colour tints everything it
            touches, so it has to belong to the palette too. */}
        <ambientLight intensity={0.55} color="#fff6ec" />
        <directionalLight position={[-3, 5, 4]} intensity={2.1} color="#fff1e0" />
        <directionalLight position={[4, -1, 2]} intensity={0.5} color="#e8d8e4" />
        <Speaker state={state} wide={wide} short={short && !wide} />
        <Motes state={state} />
      </Canvas>
    </div>
  )
}

/** Chord root as a 0-1 hue position, held steady while nothing is sounding. */
function hueOf(state: SceneState): number {
  return state.chordRoot === null ? 0.25 : (state.chordRoot % 12) / 12
}
