import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'

/**
 * The centrepiece: a large, soft, breathing form that *is* the interface
 * rather than decoration behind it.
 *
 * A displaced sphere rather than a particle system, because a continuous
 * surface catches light and reads as a single living object - which is what
 * makes it feel like something you are singing to. Particles read as weather.
 *
 * Everything moves on noise rather than sine waves. A sine is periodic and the
 * eye locks onto the repeat within seconds, which is exactly what makes a
 * visual feel mechanical instead of alive.
 */
export interface OrbState {
  /**
   * True on screens that carry a lot of content below the object.
   *
   * The DOM and the canvas cannot see each other, so the speaker has no way to
   * know a chord chart is about to be drawn across it. The review screen packs
   * a summary, a chart, a tempo row, a key toggle, lyrics and two actions into
   * the space under it; without this it gets drawn straight through them.
   */
  dense?: boolean
  /** 0-1, how loud the singer is right now. */
  level: number
  /** 0-1 sawtooth resetting each beat. */
  beatPhase: number
  /** Semitones above the key tonic, or null when nothing is sounding. */
  chordRoot: number | null
  /** True while the guitar is playing. */
  active: boolean
  /** True while listening to the singer. */
  listening: boolean
  /**
   * Detected pitch as a MIDI note, or null in silence.
   *
   * Drives the ripple wavelength: on a real driven surface the standing-wave
   * spacing is set by the driving frequency, so a high note gives tight rings
   * and a low note wide ones. The water then shows what you sang, not merely
   * how loudly.
   */
  midi: number | null
  /** Chord symbol currently sounding, for the companion's fretting hand. */
  chord: string | null
}

export function Orb({ state }: { state: OrbState }) {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.ShaderMaterial>(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uPulse: { value: 0 },
      uHue: { value: 0 },
      uActive: { value: 0 },
      uListening: { value: 0 },
    }),
    [],
  )

  useFrame((_, delta) => {
    if (!material.current || !mesh.current) return
    const u = material.current.uniforms

    // Clamp delta so a dropped frame does not make the orb lurch.
    const step = Math.min(delta, 0.05)
    u.uTime.value += step

    // Asymmetric smoothing: rise quickly to feel responsive, fall slowly so it
    // settles rather than snaps. This one detail is most of what separates
    // "breathing" from "twitching".
    const target = state.level
    const rate = target > u.uLevel.value ? 8 : 2.2
    u.uLevel.value += (target - u.uLevel.value) * Math.min(1, step * rate)

    u.uActive.value += (Number(state.active) - u.uActive.value) * Math.min(1, step * 2)
    u.uListening.value +=
      (Number(state.listening) - u.uListening.value) * Math.min(1, step * 2)

    const pulse = Math.pow(1 - state.beatPhase, 4)
    u.uPulse.value += (pulse - u.uPulse.value) * Math.min(1, step * 10)

    const hue = state.chordRoot === null ? u.uHue.value : (state.chordRoot % 12) / 12
    u.uHue.value += (hue - u.uHue.value) * Math.min(1, step * 1.2)

    // Slow, continuous rotation on two axes at unrelated rates, so the form
    // never returns to the same pose and cannot look like a loop.
    mesh.current.rotation.y += step * 0.08
    mesh.current.rotation.x += step * 0.031
  })

  return (
    // Sits high in the frame and well back, so it reads as a distant luminous
    // body with space around it. Filling the viewport made the whole screen one
    // flat colour, which is what made every brightness change look like the
    // display flickering.
    // Pushed further up and back so it occupies the empty upper third and
    // clears the text entirely. Overlapping the copy hurt both: the type lost
    // contrast and the form lost its silhouette.
    <mesh ref={mesh} position={[0, 1.85, -2.4]}>
      {/* Detail 24 is smooth enough for the displaced silhouette to read as
          organic, at roughly 18k triangles. */}
      <icosahedronGeometry args={[1.05, 24]} />
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={VERTEX}
        fragmentShader={FRAGMENT}
        transparent
        depthWrite={false}
      />
    </mesh>
  )
}

/**
 * Classic 3D simplex noise (Ashima/Gustavson), used for the surface
 * displacement. Written out because it has to run on the GPU in both stages.
 */
const NOISE = /* glsl */ `
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);

    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);

    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;

    i = mod289(i);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));

    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;

    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);

    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);

    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);

    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));

    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);

    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;

    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }
`

const VERTEX = /* glsl */ `
  precision mediump float;
  ${NOISE}

  uniform float uTime;
  uniform float uLevel;
  uniform float uPulse;
  uniform float uActive;
  uniform float uListening;

  varying vec3 vNormal;
  varying vec3 vPosition;
  varying float vDisplace;

  void main() {
    vec3 pos = position;

    // Two octaves: a large slow swell for the breathing shape, and a finer
    // faster layer for surface life. One octave alone looks like a wobbling
    // ball; two read as a living surface.
    float slow = snoise(pos * 0.9 + vec3(0.0, uTime * 0.14, 0.0));
    float fast = snoise(pos * 2.6 + vec3(uTime * 0.25, 0.0, uTime * 0.18));

    // Singing pushes the surface out and roughens it.
    // Displacement is kept gentle. Large audio-driven swings change the
    // silhouette faster than the eye settles, which reads as jitter rather
    // than as breathing.
    float amount =
      slow * (0.14 + uLevel * 0.10 + uListening * 0.02) +
      fast * (0.03 + uLevel * 0.04);

    // The beat travels outward as a ripple rather than scaling the whole form,
    // so a chord change feels like something moving through it.
    float ripple = sin(pos.y * 3.2 - uTime * 2.2) * uPulse * 0.02 * uActive;

    vDisplace = amount + ripple;
    pos += normal * vDisplace;

    vNormal = normalize(normalMatrix * normal);
    vPosition = pos;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`

const FRAGMENT = /* glsl */ `
  precision mediump float;

  uniform float uHue;
  uniform float uLevel;
  uniform float uActive;
  uniform float uListening;
  uniform float uTime;

  varying vec3 vNormal;
  varying vec3 vPosition;
  varying float vDisplace;

  // Emerald through teal to a soft violet. Stays in the app's existing accent
  // family: analogous colours read as calm where complementary ones read as
  // alarming, which matters for something you look at while singing.
  vec3 harmonyColour(float hue) {
    vec3 emerald = vec3(0.29, 0.87, 0.62);
    vec3 teal    = vec3(0.22, 0.72, 0.85);
    vec3 indigo  = vec3(0.42, 0.50, 0.92);
    vec3 rose    = vec3(0.78, 0.48, 0.80);

    if (hue < 0.33) return mix(emerald, teal, hue / 0.33);
    if (hue < 0.66) return mix(teal, indigo, (hue - 0.33) / 0.33);
    return mix(indigo, rose, (hue - 0.66) / 0.34);
  }

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 view = normalize(-vPosition);

    // Fresnel: the rim glows where the surface turns away. This is what makes
    // a shaded sphere read as luminous and translucent rather than solid.
    float fresnel = pow(1.0 - abs(dot(normal, view)), 2.2);

    // Two lights, not one. A single key light gives a flat shaded ball; the
    // second, warmer and from below-behind, is what carves out volume and
    // reads as light wrapping around a body.
    float key = 0.5 + 0.5 * dot(normal, normalize(vec3(0.45, 0.85, 0.5)));
    float fill = 0.5 + 0.5 * dot(normal, normalize(vec3(-0.6, -0.35, -0.4)));

    vec3 base = harmonyColour(uHue);
    // A warm counter-light against the cool body: the temperature difference
    // does more for depth than any amount of extra brightness.
    vec3 warm = vec3(0.98, 0.72, 0.52);

    // Ridges pick up light, troughs fall away - so the displacement is visible
    // as form rather than only as silhouette.
    // The counter-light has to be strong enough to survive against the rim
    // glow, or the form reads as one soft dark mass with no light direction.
    vec3 lit =
      base * (0.22 + pow(key, 1.6) * 1.35 + vDisplace * 1.6) +
      warm * pow(fill, 3.0) * 0.85;

    // The rim brightens a little when the singer is loud. Kept small on
    // purpose: a big swing here makes the object appear to flash rather than
    // respond, and the shape already carries the reaction.
    vec3 rim = mix(base, vec3(0.85, 0.98, 0.94), 0.55);
    vec3 colour = lit + rim * fresnel * (0.7 + uLevel * 0.25);

    // Mostly transparent through the middle with a bright rim: that is what
    // reads as a luminous, hollow body rather than a solid painted ball. A
    // high flat alpha turned the whole screen one colour.
    //
    // Opacity never oscillates. Animating a transparent surface's alpha makes
    // the whole object pulse in and out of visibility, which is flicker. Life
    // comes from geometry moving and light travelling across it.
    // Enough body for the shading to be visible, still translucent enough to
    // read as luminous rather than as a painted solid. Too little and the
    // lighting work is invisible; too much and the screen flattens.
    float alpha = 0.26 + pow(fresnel, 1.3) * 0.55;
    gl_FragColor = vec4(colour, clamp(alpha, 0.0, 1.0));
  }
`
