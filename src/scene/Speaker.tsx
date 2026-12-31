import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { OrbState } from './Orb'

/**
 * A speaker cone with a pool of water on it.
 *
 * This is the app made visible: the singer's voice drives the cone, the cone
 * drives the water, and the water shows the sound as standing waves - the
 * cymatics effect you get putting water on a real speaker. Unlike an abstract
 * blob, every part of it corresponds to something the app actually does.
 *
 * The water is a displaced disc rather than a fluid simulation. Concentric
 * ripples from radial wave functions give the same read for a tiny fraction of
 * the cost, and survive on a phone.
 */
export function Speaker({
  state,
  wide = false,
  short = false,
}: {
  state: OrbState
  /** True when the layout sets content beside the speaker rather than below. */
  wide?: boolean
  /** True on a viewport too short to give the object its full share. */
  short?: boolean
}) {
  const water = useRef<THREE.Mesh>(null)
  const waterMat = useRef<THREE.ShaderMaterial>(null)
  const cone = useRef<THREE.Mesh>(null)
  const group = useRef<THREE.Group>(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uPulse: { value: 0 },
      uHue: { value: 0.25 },
      uActive: { value: 0 },
      // Ripple wavelength, set by the sung pitch.
      uWave: { value: 34 },
    }),
    [],
  )

  useFrame((_, delta) => {
    if (!waterMat.current || !group.current || !cone.current) return
    const step = Math.min(delta, 0.05)
    const u = waterMat.current.uniforms

    u.uTime.value += step

    const damp = (v: number, t: number, lambda: number) =>
      v + (t - v) * (1 - Math.exp(-lambda * step))

    // Fast attack, slow release: the water leaps to a loud note and settles
    // back gradually, the way real water does.
    const rate = state.level > u.uLevel.value ? 9 : 2
    u.uLevel.value = damp(u.uLevel.value, state.level, rate)
    u.uActive.value = damp(u.uActive.value, Number(state.active), 2)

    const pulse = Math.pow(1 - state.beatPhase, 4)
    u.uPulse.value = damp(u.uPulse.value, pulse, 14)

    const hue = state.chordRoot === null ? u.uHue.value : (state.chordRoot % 12) / 12
    u.uHue.value = damp(u.uHue.value, hue, 0.8)

    // Higher notes give tighter rings. Mapped across the sung range (MIDI
    // 40-84) onto a wavelength band chosen so both ends stay resolvable: too
    // tight and the rings alias against the mesh, too wide and there is only
    // one visible ring. Held on the last pitch through silence, so the pattern
    // decays in place rather than snapping to a default spacing.
    if (state.midi !== null) {
      const t = Math.max(0, Math.min(1, (state.midi - 40) / 44))
      u.uWave.value = damp(u.uWave.value, 16 + t * 46, 3)
    }

    // The cone itself moves: a speaker pushes air, so it should visibly pump
    // on the beat and tremble with the voice.
    const throw_ = u.uPulse.value * 0.055 * u.uActive.value + u.uLevel.value * 0.03
    cone.current.position.y = -0.22 - throw_

    // The object sits still. A slow yaw sway was here to keep it from being
    // perfectly static, but a cylinder swinging on its vertical axis reads as
    // leaning rather than breathing - it made a machined object look unsteady.
    // The life in this scene belongs to the water, which already moves with
    // the voice; the thing holding it should be planted.
  })

  return (
    // Tilted enough to show the water surface in perspective rather than
    // edge-on, and pushed back so it fits the frame whole - clipping the rim
    // made it read as a stray shape.
    //
    // Two placements, matching the two layouts. On a phone the speaker takes
    // the upper frame and the controls stack beneath it; with real width it
    // moves into the left half and the controls sit beside it. The DOM and 3D
    // layers cannot see each other, so this has to track the CSS breakpoint
    // deliberately - see `useWide` in Scene.tsx.
    // On a short phone it also shrinks and lifts: the content there needs
    // nearly the whole viewport, and a full-size object simply gets drawn
    // through by the translucent panels above it. Better a smaller speaker
    // that stays its own object than a large one with a chord chart across
    // its face.
    <group
      ref={group}
      position={
        wide
          ? [-1.5, 0.15, -2.2]
          : short
            ? [0, 1.95, -2.6]
            : state.dense
              ? [0, 2.0, -2.5]
              : [0, 1.25, -2.2]
      }
      // X tilts the top toward the viewer so the water reads as a surface
      // rather than edge-on; at 0.30 the ripples flatten out of sight and at
      // 0.50 the object looks tipped over, so 0.38 (about 22 degrees).
      // Z rolls it clockwise, which stops the cylinder reading as a perfectly
      // symmetrical machine part set square to the frame.
      rotation={[0.38, 0, -0.06]}
      scale={!wide && (short || state.dense) ? 0.7 : 0.98}
    >
      {/* Speaker basket: a dark ring holding the cone. */}
      {/* Cylindrical body: a real enclosure with height, so the driver sits in
          a machined object rather than on a floating disc. */}
      <mesh position={[0, -0.75, 0]}>
        <cylinderGeometry args={[1.38, 1.34, 1.3, 72, 1, true]} />
        {/* Warm oak, lifted well clear of the paper's value but far from
            black. The earlier mid-brown sat too dark and too saturated: with
            only two lights it returned almost no tonal range across the
            curve, so the enclosure read as a flat brown tub rather than a
            cylinder. Raising the value and cutting the metalness lets the
            curvature do the describing. */}
        <meshStandardMaterial
          color="#b9a18a"
          metalness={0.08}
          roughness={0.75}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Base, so the cylinder reads as closed rather than a tube. */}
      <mesh position={[0, -1.4, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <circleGeometry args={[1.34, 72]} />
        <meshStandardMaterial color="#9c856f" metalness={0.08} roughness={0.8} />
      </mesh>

      {/* A single lit seam around the body: one bright line does more to
          describe a cylinder's curvature than any amount of body shading. */}
      <mesh position={[0, -1.02, 0]}>
        <cylinderGeometry args={[1.383, 1.375, 0.016, 72, 1, true]} />
        <meshBasicMaterial color="#d8b58c" side={THREE.DoubleSide} />
      </mesh>

      {/* Top face of the chassis, machined flat. */}
      <mesh position={[0, -0.13, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.2, 1.38, 72]} />
        <meshStandardMaterial
          color="#8f7a66"
          metalness={0.85}
          roughness={0.28}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Machined bevel catching a bright line along the rim: a single lit edge
          does more to sell metal than any amount of body shading. */}
      <mesh position={[0, -0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.335, 1.38, 72]} />
        <meshBasicMaterial color="#e6c199" side={THREE.DoubleSide} />
      </mesh>

      {/* Rubber surround: the torus that lets a real cone travel. This is the
          detail that most makes it read as a driver rather than a dish. */}
      <mesh ref={cone} position={[0, -0.2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.09, 0.1, 16, 72]} />
        <meshStandardMaterial color="#5a4e43" metalness={0.05} roughness={0.92} />
      </mesh>

      {/* The cone, dished downward toward the voice coil. `coneGeometry` is
          built along +Y with its apex up, so it needs flipping rather than
          laying on its side - rotated onto Z it pointed out of the basket and
          covered the water entirely. */}
      <mesh position={[0, -0.36, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[1.07, 0.26, 72, 1, true]} />
        <meshStandardMaterial
          color="#4a4038"
          metalness={0.35}
          roughness={0.6}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* The water. A ring geometry, not a circle: `circleGeometry` is a
          triangle fan with a single subdivision along the radius, so radial
          waves get interpolated away across one huge triangle and vanish
          entirely. `ringGeometry`'s second segment count subdivides radially,
          which is the axis every ripple here varies along. */}
      <mesh ref={water} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]}>
        <ringGeometry args={[0.0, 1.2, 128, 96]} />
        <shaderMaterial
          ref={waterMat}
          uniforms={uniforms}
          vertexShader={WATER_VERTEX}
          fragmentShader={WATER_FRAGMENT}
          transparent
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  )
}

const WATER_VERTEX = /* glsl */ `
  precision mediump float;

  uniform float uTime;
  uniform float uLevel;
  uniform float uPulse;
  uniform float uActive;
  uniform float uWave;

  varying float vHeight;
  varying float vRadius;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec2 vUv;

  /**
   * Height of the water surface at a point.
   *
   * Factored out so the normal can be found by sampling it at neighbouring
   * points. Without real normals the surface has shape but no direction to
   * catch light from, which is why it reads as a flat glowing disc rather than
   * as liquid - this is the single thing that makes it look like water.
   */
  float waveHeight(vec2 p) {
    float r = length(p);

    // Concentric standing waves, the way water behaves on a driven surface.
    // Two frequencies so the interference is not one regular ring.
    float w1 = sin(r * 26.0 - uTime * 5.0);
    float w2 = sin(r * 15.0 - uTime * 3.2);

    float voice = uLevel * 0.055;
    // The beat only shows on the water when there is sound to carry it. Gating
    // on uActive alone made the surface pulse in an empty room the moment
    // recording started.
    float beat = uPulse * uActive * uLevel * 0.30 * smoothstep(1.2, 0.0, r);

    // Strongest over the middle where the cone drives hardest, dying toward
    // the rim where surface tension holds the water still.
    float edge = smoothstep(1.25, 0.45, r);

    float h = (w1 * voice + w2 * voice * 0.55 + beat * w1) * edge;

    // The fine ripple texture that carries the visible ring pattern. Gated on
    // the input, so silence leaves the pool genuinely still: the rings then
    // mean something - they exist because someone is singing - instead of
    // being ambient decoration that happens to be there.
    // Driven by the VOICE alone. Multiplying uPulse by uActive here meant the
    // water started jumping the instant you pressed Record, because uActive is
    // simply "recording" and uPulse oscillates on its own - so the surface
    // reacted to the app's state rather than to any sound in the room.
    // (No backticks in these comments: this is inside a template literal.)
    float driven = smoothstep(0.004, 0.09, uLevel);
    driven = clamp(driven, 0.0, 1.0);

    // Spacing follows the sung pitch. The harmonics are multiples of the
    // fundamental, exactly as a driven surface behaves, so a single sung note
    // produces one coherent interference pattern rather than three unrelated
    // ring sets.
    h += sin(r * uWave - uTime * 2.2) * 0.020 * edge * driven;
    h += sin(r * uWave * 0.56 + uTime * 1.4) * 0.014 * edge * driven;
    h += sin(r * uWave * 1.53 - uTime * 3.1) * 0.008 * edge * driven;

    return h;
  }

  void main() {
    vUv = uv;

    vec3 pos = position;
    float r = length(pos.xy);
    vRadius = r;

    float h = waveHeight(pos.xy);
    vHeight = h;
    pos.z += h;

    // Analytic normal: sample the height field either side on both axes and
    // take the cross product of the resulting tangents.
    float e = 0.012;
    float hx = waveHeight(pos.xy + vec2(e, 0.0));
    float hy = waveHeight(pos.xy + vec2(0.0, e));
    vec3 tangentX = normalize(vec3(e, 0.0, hx - h));
    vec3 tangentY = normalize(vec3(0.0, e, hy - h));
    vNormal = normalize(normalMatrix * normalize(cross(tangentX, tangentY)));

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = mv.xyz;

    gl_Position = projectionMatrix * mv;
  }
`

const WATER_FRAGMENT = /* glsl */ `
  precision mediump float;

  uniform float uHue;
  uniform float uLevel;

  varying float vHeight;
  varying float vRadius;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec2 vUv;

  vec3 harmony(float h) {
    // Real water is nearly colourless: it takes its look from what it
    // reflects, not from a pigment of its own. Tinting it warm to match the
    // clay made it vanish into the body - a pool has to differ in *value* from
    // what holds it. So: pale and bright, reflecting the paper around it, with
    // only a breath of hue to track the harmony.
    vec3 pale   = vec3(0.90, 0.93, 0.94);
    vec3 sky    = vec3(0.86, 0.91, 0.95);
    vec3 warm   = vec3(0.94, 0.91, 0.87);
    vec3 blush  = vec3(0.94, 0.89, 0.89);
    if (h < 0.34) return mix(warm, pale, h / 0.34);
    if (h < 0.67) return mix(pale, sky, (h - 0.34) / 0.33);
    return mix(sky, blush, (h - 0.67) / 0.33);
  }

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 view = normalize(-vViewPos);

    // Two lights at a glancing angle. Water is mostly seen through what it
    // reflects, so the angle matters more than the intensity.
    vec3 keyDir = normalize(vec3(-0.45, 0.65, 0.62));
    vec3 rimDir = normalize(vec3(0.6, -0.2, 0.5));

    // Specular lobes. A very tight lobe only lights up where a ripple normal
    // points exactly at the half-vector, which at this viewing angle is almost
    // nowhere - the surface detail existed but was invisible. A broader lobe
    // catches the whole ridge of each ripple instead of a single point on it.
    vec3 halfKey = normalize(keyDir + view);
    float specular = pow(max(dot(normal, halfKey), 0.0), 18.0);

    vec3 halfRim = normalize(rimDir + view);
    float specular2 = pow(max(dot(normal, halfRim), 0.0), 9.0) * 0.5;

    // Fresnel: water turns mirror-like at glancing angles and transparent
    // looking straight down. Schlick's approximation.
    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(normal, view), 0.0), 5.0);

    // Diffuse body of the pool, lit softly.
    float diffuse = 0.35 + 0.65 * max(dot(normal, keyDir), 0.0);

    vec3 base = harmony(uHue);
    // Deeper water toward the middle where the cone dishes down.
    vec3 deep = base * 0.28;
    vec3 shallow = base * 0.85;
    vec3 body = mix(deep, shallow, smoothstep(0.0, 1.1, vRadius)) * diffuse;

    // Reflected sky: brighter and cooler than the body, mixed in by fresnel.
    vec3 sky = mix(base, vec3(0.75, 0.92, 0.98), 0.6);

    // Shade directly from the wave height as well as from the normals. Relying
    // on specular alone leaves the concentric pattern invisible except where a
    // highlight happens to land; banding by height makes every ring legible as
    // light and dark, which is what the cymatics image actually looks like.
    float ring = vHeight / 0.03;
    float bands = 0.5 + 0.5 * clamp(ring, -1.0, 1.0);

    vec3 colour =
      mix(body, sky, fresnel * 0.7) * (0.62 + bands * 0.66) +
      vec3(1.0) * specular * (0.5 + uLevel * 0.9) +
      sky * specular2;

    // The surface fades at the very rim so it sits into the basket rather than
    // ending on a hard circle.
    float alpha = smoothstep(1.22, 1.08, vRadius) * (0.72 + fresnel * 0.28);

    gl_FragColor = vec4(colour, alpha);
  }
`
