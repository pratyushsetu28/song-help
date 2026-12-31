import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { OrbState } from './Orb'

/**
 * Drifting motes around the orb.
 *
 * Analytic rather than simulated: each mote's position is a pure function of
 * its seed and the clock, evaluated in the vertex shader. No ping-pong FBOs, no
 * per-frame state, frame-rate independent by construction - and for drifting
 * specks it looks near-identical to a real curl-noise sim at a fraction of the
 * complexity.
 *
 * The count is deliberately modest and the sprites deliberately small: on
 * tile-based mobile GPUs it is fill rate, not particle count, that kills the
 * frame budget.
 */
const COUNT = 1400

export function Motes({ state }: { state: OrbState }) {
  const points = useRef<THREE.Points>(null)
  const material = useRef<THREE.ShaderMaterial>(null)

  const geometry = useMemo(() => {
    const seeds = new Float32Array(COUNT * 3)
    const scatter = new Float32Array(COUNT)
    const random = seededRandom(0x5eed)

    for (let i = 0; i < COUNT; i++) {
      // Seeds are a position on a shell around the orb; the shader turns them
      // into drifting orbits.
      const theta = random() * Math.PI * 2
      const phi = Math.acos(2 * random() - 1)
      const radius = 2.1 + random() * 3.4

      seeds[i * 3] = Math.sin(phi) * Math.cos(theta) * radius
      seeds[i * 3 + 1] = Math.cos(phi) * radius * 0.7
      seeds[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * radius
      scatter[i] = random()
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(seeds, 3))
    geo.setAttribute('scatter', new THREE.BufferAttribute(scatter, 1))
    return geo
  }, [])

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uHue: { value: 0.25 },
      // How gathered the motes are: they draw in toward the orb when the
      // singer is clear, and disperse when there is nothing to hold them.
      uCoherence: { value: 0 },
    }),
    [],
  )

  useFrame((_, delta) => {
    if (!material.current || !points.current) return
    const u = material.current.uniforms
    const step = Math.min(delta, 0.05)

    u.uTime.value += step

    // Exponential damping, frame-rate independent.
    const damp = (current: number, target: number, lambda: number) =>
      current + (target - current) * (1 - Math.exp(-lambda * step))

    u.uLevel.value = damp(u.uLevel.value, state.level, 3)
    u.uCoherence.value = damp(
      u.uCoherence.value,
      state.active || state.listening ? 1 : 0,
      0.8,
    )

    const hue = state.chordRoot === null ? u.uHue.value : (state.chordRoot % 12) / 12
    u.uHue.value = damp(u.uHue.value, hue, 0.6)

    points.current.rotation.y += step * 0.02
  })

  return (
    <points ref={points} geometry={geometry}>
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={VERTEX}
        fragmentShader={FRAGMENT}
        transparent
        depthWrite={false}
      />
    </points>
  )
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const VERTEX = /* glsl */ `
  precision mediump float;
  attribute float scatter;

  uniform float uTime;
  uniform float uLevel;
  uniform float uCoherence;

  varying float vScatter;
  varying float vFade;

  void main() {
    vScatter = scatter;

    vec3 pos = position;
    float phase = scatter * 6.2831;

    // Each mote drifts on its own slow orbit. Unrelated frequencies on the
    // three axes mean the paths never synchronise into a visible pattern.
    pos.x += sin(uTime * 0.11 + phase) * 0.42;
    pos.y += cos(uTime * 0.083 + phase * 1.7) * 0.36;
    pos.z += sin(uTime * 0.097 + phase * 0.6) * 0.42;

    // Coherence draws them inward: singing gathers the field, silence lets it
    // disperse. This is the cheapest gesture in the scene and the most legible.
    pos *= mix(1.16, 0.93, uCoherence);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float depth = -mv.z;

    // Fade motes that drift behind the camera plane or too far out.
    vFade = smoothstep(0.4, 2.0, depth) * smoothstep(14.0, 6.0, depth);

    gl_PointSize = (1.0 + scatter * 2.2) * (1.0 + uLevel * 1.1) * (22.0 / max(depth, 0.7));
    gl_Position = projectionMatrix * mv;
  }
`

const FRAGMENT = /* glsl */ `
  precision mediump float;

  uniform float uHue;
  uniform float uLevel;

  varying float vScatter;
  varying float vFade;

  vec3 harmony(float h) {
    // Warm motes, like dust caught in lamplight. On a light ground these are
    // drawn dark rather than bright: an additive glow is invisible on paper,
    // so the specks read as fine shadow instead.
    vec3 amber = vec3(0.62, 0.44, 0.26);
    vec3 clay  = vec3(0.55, 0.40, 0.32);
    vec3 slate = vec3(0.40, 0.42, 0.46);
    if (h < 0.5) return mix(amber, clay, h * 2.0);
    return mix(clay, slate, (h - 0.5) * 2.0);
  }

  void main() {
    // Round sprite with a soft falloff. Discarding outside the circle keeps
    // overdraw down, which is the real cost of an additive field.
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    // Kept deliberately faint. Additive sprites stack their brightness where
    // they overlap, and a field of bright ones over a transparent orb shimmers
    // as the overlaps change - which reads as flicker rather than atmosphere.
    float core = pow(smoothstep(0.5, 0.0, d), 2.0);
    float alpha = core * vFade * (0.05 + vScatter * 0.12) * (0.7 + uLevel * 0.3);

    gl_FragColor = vec4(harmony(uHue), alpha);
  }
`
