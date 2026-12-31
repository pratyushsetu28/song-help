import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'

/**
 * Full-screen gradient behind everything.
 *
 * One quad, one pass, no overdraw - and it carries more of the calm than any
 * geometry does. Large soft gradients on dark backgrounds band badly at 8-bit,
 * so it is dithered; that one line is the difference between "atmospheric" and
 * "visibly stepped".
 */
export function Atmosphere({
  hue,
  energy,
}: {
  hue: number
  energy: number
}) {
  const material = useRef<THREE.ShaderMaterial>(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uHue: { value: 0 },
      uEnergy: { value: 0 },
    }),
    [],
  )

  useFrame((_, delta) => {
    if (!material.current) return
    const u = material.current.uniforms
    const step = Math.min(delta, 0.05)

    u.uTime.value += step
    // Frame-rate independent damping, so this behaves the same at 60 and 120Hz.
    u.uHue.value += (hue - u.uHue.value) * (1 - Math.exp(-0.7 * step))
    u.uEnergy.value += (energy - u.uEnergy.value) * (1 - Math.exp(-1.2 * step))
  })

  return (
    <mesh position={[0, 0, -8]} scale={[40, 40, 1]}>
      <planeGeometry />
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={VERTEX}
        fragmentShader={FRAGMENT}
        depthWrite={false}
      />
    </mesh>
  )
}

const VERTEX = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const FRAGMENT = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform float uHue;
  uniform float uEnergy;

  varying vec2 vUv;

  // Cheap value noise. Enough for slow drifting fields; a full simplex would be
  // wasted on something this low-frequency.
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  vec3 harmony(float h) {
    // A near-white world. The hues are barely-there tints rather than colours:
    // on a light ground, saturation reads as loud almost immediately, so the
    // calm comes from keeping everything close to paper and letting the
    // lamplight be the only warm thing in the frame.
    vec3 paper = vec3(0.976, 0.969, 0.957);
    vec3 warm  = vec3(0.980, 0.961, 0.933);
    vec3 cool  = vec3(0.957, 0.965, 0.973);
    vec3 blush = vec3(0.980, 0.957, 0.949);

    vec3 a = mix(warm, paper, smoothstep(0.0, 0.34, h));
    vec3 b = mix(paper, cool, smoothstep(0.30, 0.68, h));
    vec3 c = mix(cool, blush, smoothstep(0.64, 1.0, h));

    return h < 0.34 ? a : (h < 0.68 ? b : c);
  }

  void main() {
    vec2 uv = vUv;

    // Two slow drifting fields at unrelated rates, so the light never settles
    // into a visible loop.
    float a = noise(uv * 2.2 + vec2(uTime * 0.02, uTime * 0.014));
    float b = noise(uv * 1.3 - vec2(uTime * 0.011, uTime * 0.018));

    vec3 base = harmony(uHue);

    // On paper the depth cue inverts: the edges fall into a soft shadow rather
    // than the centre lighting up. Very shallow, because a strong vignette on
    // white reads as a photograph filter instead of as a room.
    float centre = 1.0 - length(uv - 0.5) * 1.15;
    float shade = smoothstep(0.0, 1.0, centre);

    // Barely-there paper grain, so the expanse is not a flat fill.
    float grain = (a * 0.5 + b * 0.5 - 0.5) * 0.012;

    vec3 colour = base * (0.955 + shade * 0.045 + grain) - uEnergy * 0.004;

    // Dither: 8-bit quantisation bands badly across gradients this large and
    // this dark. Sub-LSB noise breaks the contours for essentially free.
    colour += (hash(gl_FragCoord.xy) - 0.5) / 255.0;

    gl_FragColor = vec4(colour, 1.0);
  }
`
