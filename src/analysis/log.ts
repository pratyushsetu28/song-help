/**
 * Records what the offline analyser decided, so its output can be judged
 * against what the singer actually sang.
 *
 * The existing `src/audio/log.ts` logs the live engine: pitch frames and
 * strums, frame by frame. That was the right shape for a causal path, and it
 * is the wrong shape here. This flow makes ONE decision per recording - a key,
 * a tempo, a chart - and the useful record is that decision plus enough of the
 * evidence to argue with it.
 *
 * Dev only: the sink is a Vite middleware, so in a production build the fetch
 * simply fails and is swallowed.
 */
import type { AnalysisResult } from './types'

/** What a chord span looked like, flattened for reading in a log. */
interface LoggedSpan {
  symbol: string
  startBeat: number
  lengthBeats: number
  /** Fraction of sung energy in this span that lands on a chord tone. */
  fit: number
}

export interface AnalysisLogEntry {
  at: string
  kind: 'analysis'
  duration: number
  key: string
  keyConfidence: number
  /** The runner-up key, which is usually the relative major or minor. */
  keyAlternative: string | null
  bpm: number
  beatConfidence: number
  voicedPercent: number
  changesPerMinute: number
  /** Mean harmonic fit across the chart, 0-1. Below ~0.45 is suspect. */
  harmonicFit: number
  chart: LoggedSpan[]
  /** Anything the analyser itself considers shaky, in plain words. */
  warnings: string[]
}

/**
 * Chord tones for a symbol, as pitch classes.
 *
 * Deliberately simple: root, third, fifth. Sevenths and extensions are not
 * produced by the segmenter, so parsing for them would be dead code.
 */
function chordTones(symbol: string): number[] | null {
  const NAMES: Record<string, number> = {
    C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
    'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
  }
  const match = /^([A-G][#b]?)(.*)$/.exec(symbol)
  if (!match) return null
  const root = NAMES[match[1]]
  if (root === undefined) return null

  const quality = match[2]
  const third = /^m(?!aj)/.test(quality) || quality.startsWith('dim') ? 3 : 4
  const fifth = quality.startsWith('dim') ? 6 : 7
  return [root, (root + third) % 12, (root + fifth) % 12]
}

/** Build the log entry for a finished analysis. */
export function describeAnalysis(result: AnalysisResult): AnalysisLogEntry {
  const { grid, chart, pitchTrack, diagnostics } = result

  const beatTime = (beat: number) =>
    grid.beats[Math.min(Math.max(0, Math.round(beat)), grid.beats.length - 1)] ?? 0

  let fitGood = 0
  let fitAll = 0
  const spans: LoggedSpan[] = chart.spans.map((span) => {
    const from = beatTime(span.startBeat)
    const to = beatTime(span.startBeat + span.lengthBeats)
    const tones = chordTones(span.symbol)

    let good = 0
    let all = 0
    if (tones) {
      for (const frame of pitchTrack.frames) {
        if (frame.midi === null || frame.time < from || frame.time >= to) continue
        all += frame.rms
        if (tones.includes(Math.round(frame.midi) % 12)) good += frame.rms
      }
    }
    fitGood += good
    fitAll += all

    return {
      symbol: span.symbol,
      startBeat: span.startBeat,
      lengthBeats: span.lengthBeats,
      fit: all > 0 ? Number((good / all).toFixed(3)) : 0,
    }
  })

  let changes = 0
  for (let i = 1; i < chart.spans.length; i++) {
    if (chart.spans[i].symbol !== chart.spans[i - 1].symbol) changes++
  }

  const voiced =
    diagnostics.totalFrames > 0
      ? diagnostics.voicedFrames / diagnostics.totalFrames
      : 0
  const harmonicFit = fitAll > 0 ? fitGood / fitAll : 0
  const changesPerMinute = result.duration > 0 ? changes / (result.duration / 60) : 0

  // Say what looks wrong, in the terms the benchmark established, so a bad
  // take is recognisable in the log without re-deriving the thresholds.
  const warnings: string[] = []
  if (voiced < 0.35) {
    warnings.push(
      `only ${(voiced * 100).toFixed(0)}% voiced - likely background noise or a quiet mic`,
    )
  }
  if (grid.confidence < 0.3) warnings.push('beat grid weak; tempo may be wrong')
  if (harmonicFit < 0.45) {
    warnings.push(`harmonic fit ${harmonicFit.toFixed(2)} - chords may not match the singing`)
  }
  if (changesPerMinute < 3 && result.duration > 20) {
    warnings.push('chart barely moves; chords may be stuck')
  }
  if (result.key.confidence < 0.5) warnings.push('key is a close call')

  return {
    at: new Date().toISOString(),
    kind: 'analysis',
    duration: Number(result.duration.toFixed(1)),
    key: `${result.key.tonic} ${result.key.mode}`,
    keyConfidence: Number(result.key.confidence.toFixed(3)),
    keyAlternative: diagnostics.keyAlternative
      ? `${diagnostics.keyAlternative.key.tonic} ${diagnostics.keyAlternative.key.mode}`
      : null,
    bpm: grid.bpm,
    beatConfidence: Number(grid.confidence.toFixed(3)),
    voicedPercent: Number((voiced * 100).toFixed(1)),
    changesPerMinute: Number(changesPerMinute.toFixed(1)),
    harmonicFit: Number(harmonicFit.toFixed(3)),
    chart: spans,
    warnings,
  }
}

/** Post the analysis to the dev log sink. Never throws, never blocks. */
export function logAnalysis(result: AnalysisResult): void {
  if (!import.meta.env.DEV) return
  try {
    void fetch('/__audio-log', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(describeAnalysis(result)),
    }).catch(() => {})
  } catch {
    // A missing sink must never break a recording.
  }
}
