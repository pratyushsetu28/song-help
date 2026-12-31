import { buildBeatGrid } from './grid'
import { analyzeKey } from './key'
import { extractPitchTrack } from './pitchTrack'
import { segmentChords } from './segment'
import type { AnalysisResult } from './types'

export type ProgressListener = (stage: string, fraction: number) => void

/**
 * Turn a recording into a chord chart.
 *
 * Pure and synchronous: no Web Audio, no DOM. That is what lets the same code
 * run in a worker, in Node under the benchmark harness, and on the main thread
 * for a short take.
 */
export function analyzeRecording(
  samples: Float32Array,
  sampleRate: number,
  onProgress?: ProgressListener,
): AnalysisResult | null {
  onProgress?.('Listening back', 0)
  const pitchTrack = extractPitchTrack(samples, sampleRate, (fraction) =>
    onProgress?.('Listening back', fraction * 0.7),
  )

  onProgress?.('Finding the key', 0.75)
  const key = analyzeKey(pitchTrack)
  // Nothing sung, or nothing loud enough to detect.
  if (!key) return null

  onProgress?.('Finding the beat', 0.85)
  const grid = buildBeatGrid(pitchTrack)

  onProgress?.('Working out the chords', 0.95)
  const chart = segmentChords(pitchTrack, grid, key.key)

  onProgress?.('Done', 1)

  return {
    version: 1,
    duration: pitchTrack.duration,
    key: key.key,
    grid,
    chart,
    pitchTrack,
    diagnostics: {
      voicedFrames: pitchTrack.frames.filter((f) => f.midi !== null).length,
      totalFrames: pitchTrack.frames.length,
      keyAlternative: key.alternative,
      tempoCandidates: grid.candidates,
    },
  }
}

/** Re-derive the chart after the user corrects the key or tempo. */
export function reanalyzeChart(
  result: AnalysisResult,
  overrides: { key?: AnalysisResult['key']; bpm?: number },
): AnalysisResult {
  const key = overrides.key ?? result.key

  let grid = result.grid
  if (overrides.bpm && overrides.bpm !== grid.bpm) {
    const period = 60 / overrides.bpm
    const start = grid.beats[0] ?? 0
    const beats: number[] = []
    for (let t = start; t < result.duration; t += period) beats.push(t)
    grid = { ...grid, bpm: overrides.bpm, beats }
  }

  return {
    ...result,
    key,
    grid,
    chart: segmentChords(result.pitchTrack, grid, key),
  }
}
