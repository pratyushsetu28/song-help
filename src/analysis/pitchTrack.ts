import { PitchDetector } from 'pitchy'
import {
  FRAME_SIZE,
  HOP_SIZE,
  MAX_MIDI,
  MIN_CLARITY,
  MIN_MIDI,
  SILENCE_RMS,
} from '../audio/constants'
import { frequencyToMidi } from '../audio/theory'
import type { PitchFrame, PitchTrack } from './types'

/**
 * Run pitch detection across a whole recording.
 *
 * This is the offline counterpart to `AccompanimentEngine.onFrame`, and it is
 * deliberately simpler: there is no octave-correction state, no histogram decay
 * and no warm-up. Every one of those exists in the live engine only because it
 * cannot see the future, and offline we can.
 *
 * Pure: no Web Audio, no DOM. That is what lets the same code run in a worker,
 * in Node under the benchmark harness, and on the main thread.
 */
export function extractPitchTrack(
  samples: Float32Array,
  sampleRate: number,
  onProgress?: (fraction: number) => void,
): PitchTrack {
  const detector = PitchDetector.forFloat32Array(FRAME_SIZE)
  const frames: PitchFrame[] = []
  const total = Math.max(1, Math.floor((samples.length - FRAME_SIZE) / HOP_SIZE))

  let index = 0
  for (let start = 0; start + FRAME_SIZE <= samples.length; start += HOP_SIZE) {
    const window = samples.subarray(start, start + FRAME_SIZE)
    const time = start / sampleRate

    let sumSquares = 0
    for (let i = 0; i < FRAME_SIZE; i++) sumSquares += window[i] * window[i]
    const rms = Math.sqrt(sumSquares / FRAME_SIZE)

    frames.push({ time, rms, ...detectPitch(detector, window, sampleRate, rms) })

    // Reporting every frame would cost more than the detection does.
    if (onProgress && ++index % 200 === 0) onProgress(index / total)
  }

  onProgress?.(1)

  return {
    frames,
    hopSeconds: HOP_SIZE / sampleRate,
    sampleRate,
    duration: samples.length / sampleRate,
  }
}

/** Apply the shared gates to one window. Silent frames skip detection entirely. */
function detectPitch(
  detector: PitchDetector<Float32Array>,
  window: Float32Array,
  sampleRate: number,
  rms: number,
): { midi: number | null; clarity: number } {
  if (rms < SILENCE_RMS) return { midi: null, clarity: 0 }

  const [hz, clarity] = detector.findPitch(window, sampleRate)
  if (hz <= 0 || clarity < MIN_CLARITY) return { midi: null, clarity }

  const midi = frequencyToMidi(hz)
  if (midi < MIN_MIDI || midi > MAX_MIDI) return { midi: null, clarity }

  return { midi, clarity }
}

/** Frames that carry a usable pitch. */
export function voicedFrames(track: PitchTrack): PitchFrame[] {
  return track.frames.filter((f) => f.midi !== null)
}
