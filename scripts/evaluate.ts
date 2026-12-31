/**
 * Offline evaluation of the audio pipeline against the vocadito dataset.
 *
 * vocadito is 40 solo vocal excerpts with frame-level f0 ground truth
 * (CC BY 4.0, https://doi.org/10.5281/zenodo.5578807). Running the real
 * detection code over real singing with known answers turns pipeline tuning
 * into measurement instead of guesswork: we can say whether a change made
 * pitch detection better or worse rather than judging by ear.
 *
 *   npx tsx scripts/evaluate.ts            # all tracks
 *   npx tsx scripts/evaluate.ts 3          # one track
 */

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { estimateKey, frequencyToMidi } from '../src/audio/theory'
import { TempoTracker } from '../src/audio/tempo'
import { extractPitchTrack } from '../src/analysis/pitchTrack'

const ROOT = resolve(import.meta.dirname, '..', 'testdata')

/** Minimal WAV reader: 16-bit PCM mono, which is what vocadito ships. */
function readWav(path: string): { samples: Float32Array; sampleRate: number } {
  const buf = readFileSync(path)

  // Walk the RIFF chunks rather than assuming a 44-byte header.
  let offset = 12
  let sampleRate = 44100
  let bitsPerSample = 16
  let channels = 1
  let data: Buffer | null = null

  while (offset < buf.length - 8) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)

    if (id === 'fmt ') {
      channels = buf.readUInt16LE(offset + 10)
      sampleRate = buf.readUInt32LE(offset + 12)
      bitsPerSample = buf.readUInt16LE(offset + 22)
    } else if (id === 'data') {
      data = buf.subarray(offset + 8, offset + 8 + size)
    }

    offset += 8 + size + (size % 2)
  }

  if (!data) throw new Error(`no data chunk in ${path}`)
  if (bitsPerSample !== 16) throw new Error(`expected 16-bit, got ${bitsPerSample}`)

  const count = Math.floor(data.length / 2 / channels)
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    // Mix to mono by taking the first channel; vocadito is already mono.
    samples[i] = data.readInt16LE(i * channels * 2) / 32768
  }

  return { samples, sampleRate }
}

/** Ground-truth f0 track: `time,hz` per line, 0 where unvoiced. */
function readF0(path: string): { t: number; hz: number }[] {
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => {
      const [t, hz] = line.split(',')
      return { t: Number(t), hz: Number(hz) }
    })
}

/** Ground-truth pitch at a given time, or null when unvoiced. */
function truthAt(f0: { t: number; hz: number }[], time: number): number | null {
  // Annotations are evenly spaced, so index directly rather than searching.
  const step = f0[1].t - f0[0].t
  const index = Math.round(time / step)
  const entry = f0[index]
  if (!entry || entry.hz <= 0) return null
  return frequencyToMidi(entry.hz)
}

interface TrackResult {
  id: string
  frames: number
  voiced: number
  /** Frames where we reported a pitch and truth agrees within 50 cents. */
  correct: number
  /** Frames we got wrong by roughly a whole octave. */
  octaveErrors: number
  /** Frames where truth was voiced but we reported nothing. */
  missed: number
  key: string
  bpm: number | null
  medianCentsError: number
}

function evaluateTrack(id: string): TrackResult {
  const { samples, sampleRate } = readWav(resolve(ROOT, 'Audio', `vocadito_${id}.wav`))
  const f0 = readF0(resolve(ROOT, 'Annotations', 'F0', `vocadito_${id}_f0.csv`))

  const tempo = new TempoTracker()
  const histogram = new Array<number>(12).fill(0)

  let voiced = 0
  let correct = 0
  let octaveErrors = 0
  let missed = 0
  const centsErrors: number[] = []

  // The pitch pass is the shared offline extractor, so the harness scores the
  // same code the app runs rather than a parallel reimplementation of it.
  const track = extractPitchTrack(samples, sampleRate)
  const frames = track.frames.length

  for (const frame of track.frames) {
    tempo.observe(frame.rms, frame.time)

    const truth = truthAt(f0, frame.time)

    if (frame.midi === null) {
      if (truth !== null) missed++
      continue
    }

    voiced++
    histogram[((Math.round(frame.midi) % 12) + 12) % 12] += frame.rms

    if (truth !== null) {
      const absCents = Math.abs((frame.midi - truth) * 100)
      if (absCents <= 50) {
        correct++
        centsErrors.push(absCents)
      } else if (Math.abs(absCents - 1200) <= 100) {
        octaveErrors++
      }
    }
  }

  const key = estimateKey(histogram)
  centsErrors.sort((a, b) => a - b)

  return {
    id,
    frames,
    voiced,
    correct,
    octaveErrors,
    missed,
    key: key ? `${key.tonic} ${key.mode}` : '?',
    bpm: tempo.bpm,
    medianCentsError: centsErrors[Math.floor(centsErrors.length / 2)] ?? 0,
  }
}

const only = process.argv[2]
const ids = only
  ? [only]
  : readdirSync(resolve(ROOT, 'Audio'))
      .filter((f) => f.endsWith('.wav'))
      .map((f) => f.replace(/^vocadito_|\.wav$/g, ''))
      .sort((a, b) => Number(a) - Number(b))

const results: TrackResult[] = []
for (const id of ids) {
  try {
    results.push(evaluateTrack(id))
  } catch (error) {
    console.error(`track ${id}: ${(error as Error).message}`)
  }
}

console.log(
  'track  frames  voiced%  accurate%  octaveErr%  missed%  cents  key          bpm',
)
for (const r of results) {
  const pct = (n: number, d: number) => (d ? ((n / d) * 100).toFixed(0) : '0')
  const scored = r.correct + r.octaveErrors
  console.log(
    `${r.id.padStart(4)}  ${String(r.frames).padStart(6)}  ` +
      `${pct(r.voiced, r.frames).padStart(6)}%  ` +
      `${pct(r.correct, scored).padStart(8)}%  ` +
      `${pct(r.octaveErrors, scored).padStart(9)}%  ` +
      `${pct(r.missed, r.frames).padStart(6)}%  ` +
      `${String(Math.round(r.medianCentsError)).padStart(5)}  ` +
      `${r.key.padEnd(12)} ${r.bpm ?? '-'}`,
  )
}

if (results.length > 1) {
  const sum = (f: (r: TrackResult) => number) => results.reduce((a, r) => a + f(r), 0)
  const frames = sum((r) => r.frames)
  const scored = sum((r) => r.correct) + sum((r) => r.octaveErrors)

  console.log('\n=== totals across %d tracks ===', results.length)
  console.log(`voiced:       ${((sum((r) => r.voiced) / frames) * 100).toFixed(1)}%`)
  console.log(`accurate:     ${((sum((r) => r.correct) / scored) * 100).toFixed(1)}% of scored frames`)
  console.log(`octave errors:${((sum((r) => r.octaveErrors) / scored) * 100).toFixed(1)}%`)
  console.log(`missed:       ${((sum((r) => r.missed) / frames) * 100).toFixed(1)}% of frames`)
  console.log(`tempo found:  ${results.filter((r) => r.bpm).length}/${results.length} tracks`)
}
