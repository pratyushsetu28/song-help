/**
 * Development-only preview of the later screens.
 *
 * The review and sing-along screens are only reachable after a real recording,
 * and a headless browser's fake audio device produces a test tone that never
 * passes pitch detection. Rather than design those screens blind, this mounts
 * them with a synthetic analysis result so they can be rendered and inspected.
 *
 * Reached at `?preview=review` or `?preview=singing`. Never shipped: the entry
 * point only imports it when that parameter is present.
 */
import type { AnalysisResult, ChordSpan } from './analysis/types'

const BPM = 96
const BEATS = 64

function span(symbol: string, startBeat: number, lengthBeats: number): ChordSpan {
  return {
    id: `s${startBeat}`,
    symbol,
    startBeat,
    lengthBeats,
    confidence: 0.8,
    edited: false,
  }
}

/** A plausible progression in D major, shaped like a real analysis result. */
export function previewResult(): AnalysisResult {
  const beats: number[] = []
  for (let i = 0; i < BEATS; i++) beats.push((i * 60) / BPM)

  return {
    version: 1,
    duration: (BEATS * 60) / BPM,
    key: { tonic: 'D', mode: 'major', confidence: 0.82 },
    grid: {
      bpm: BPM,
      beats,
      firstDownbeat: 0,
      beatsPerBar: 4,
      confidence: 0.55,
      candidates: [
        { bpm: BPM, strength: 1 },
        { bpm: BPM * 2, strength: 0.6 },
      ],
    },
    chart: {
      spans: [
        span('G', 0, 8),
        span('A', 8, 4),
        span('D', 12, 8),
        span('Bm', 20, 4),
        span('G', 24, 8),
        span('A', 32, 4),
        span('D', 36, 12),
        span('F#m', 48, 4),
        span('G', 52, 8),
        span('D', 60, 4),
      ],
    },
    pitchTrack: {
      frames: [],
      hopSeconds: 1024 / 48000,
      sampleRate: 48000,
      duration: (BEATS * 60) / BPM,
    },
    diagnostics: {
      voicedFrames: 1200,
      totalFrames: 1800,
      keyAlternative: {
        key: { tonic: 'B', mode: 'minor', confidence: 0.79 },
        score: 0.79,
      },
      tempoCandidates: [{ bpm: BPM, strength: 1 }],
    },
  }
}

/**
 * Placeholder lines for previewing the sing-along layout.
 *
 * Deliberately nonsense about nothing: this is here to size the type and check
 * the scrolling, not to stand in for a song. Real lyrics only ever come from
 * the singer pasting their own.
 */
export const PREVIEW_LYRICS = [
  'first line of your own words',
  'the second line follows here',
  'a third, a little longer than the rest',
  'and a fourth to close the phrase',
  'then it begins again',
].join('\n')

/** Which preview screen was requested, if any. */
export function previewScreen(): PreviewScreen | null {
  if (typeof window === 'undefined') return null
  const value = new URLSearchParams(window.location.search).get('preview')
  return SCREENS.includes(value as PreviewScreen)
    ? (value as PreviewScreen)
    : null
}

export type PreviewScreen = 'review' | 'singing' | 'recording' | 'analysing'

const SCREENS: PreviewScreen[] = ['review', 'singing', 'recording', 'analysing']
